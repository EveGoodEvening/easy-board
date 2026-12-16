import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium, type Browser, type Page, type Response } from 'playwright';
import { deskSessionCookie } from '../../src/server/desk-routes.js';
import { deskLoopback } from '../support/desk-loopback.js';

const bugs = 'space=work%2Fbugs';
const missingPath = '/spaces/absent';
const emptyCopy = '没有符合筛选条件的请求';
const forbidden = /禁止出现的|受限盘点空间|受限请求|受限正文|work%2Frestricted-case|fixture-forbidden-claimant|forbidden-assistant|desk-fixture\.invalid/;

function executable() {
  const path = process.env.DESK_READ_BROWSER;
  assert(path && path.startsWith('/'), 'set DESK_READ_BROWSER to the approved absolute executable');
  return path;
}

async function capture(page: Page, label: string) {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${label}: horizontal overflow`);
  const dir = process.env.DESK_READ_ARTIFACTS;
  if (!dir) return;
  await mkdir(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${label}.png`), fullPage: true });
}

async function session(browser: Browser, origin: string, token: string, native = false) {
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce' });
  try {
    await context.addCookies([{
      name: deskSessionCookie, value: token, domain: '127.0.0.1', path: '/', secure: true, httpOnly: true, sameSite: 'Lax',
    }]);
    const page = await context.newPage();
    if (!native) {
      await page.clock.install({ time: new Date('2025-01-01T00:00:00Z') });
      await page.clock.pauseAt(new Date('2025-01-01T00:00:01Z'));
    }
    page.setDefaultTimeout(4_000);
    const requests: string[] = [];
    const failures: string[] = [];
    const kinds: { path: string; kind: string; document: number }[] = [];
    let document = 0;
    context.on('request', (request) => {
      const url = new URL(request.url());
      if (url.origin !== origin || request.method() !== 'GET' || !['/', missingPath].includes(url.pathname)) {
        failures.push(`${request.method()} ${request.url()}`);
      }
      requests.push(url.pathname + url.search);
      if (request.isNavigationRequest()) document++;
      kinds.push({ path: url.pathname + url.search, kind: request.resourceType(), document });
      if (!native && !request.isNavigationRequest()) failures.push(`unexpected background ${request.url()}`);
    });
    page.on('pageerror', (error) => failures.push(error.message));
    return { context, page, requests, failures, kinds };
  } catch (error) {
    await context.close();
    throw error;
  }
}

async function checked(response: Response | null, status = 200) {
  assert(response);
  assert.equal(response.status(), status, response.url());
  const headers = response.headers();
  assert.equal(headers['cache-control'], 'private, no-store');
  assert.equal(headers['referrer-policy'], 'no-referrer');
  assert.match(headers['content-security-policy']!, /form-action 'none'/);
  const html = await response.text();
  assert.doesNotMatch(html, forbidden);
  return html;
}

async function result(page: Page, mode: 'board' | 'list', ids: readonly string[], lanes?: readonly number[]) {
  const name = `${mode === 'board' ? '看板' : '列表'} ${ids.length}`;
  const region = page.getByRole('region', { name, exact: true });
  await region.waitFor();
  const links = await region.getByRole('link').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href')!));
  assert.deepEqual(links.sort(), ids.toSorted(), name);
  assert.equal(await page.locator('form').count(), 0);
  if (mode === 'board' && ids.length) {
    const headings = await region.getByRole('heading', { level: 3 }).allTextContents();
    assert.equal(headings.reduce((sum, title) => sum + Number(title.split(' ').at(-1)), 0), ids.length);
    if (lanes) assert.deepEqual(headings, ['待接单', '进行中', '等人', '已结束'].map((label, i) => `${label} ${lanes[i]}`));
  }
  if (!ids.length) await region.getByRole('heading', { name: emptyCopy }).waitFor();
}

async function view(page: Page, origin: string, query: string, mode: 'board' | 'list', ids: readonly string[]) {
  const url = `${origin}/?${mode === 'list' ? 'view=list&' : ''}${query}`;
  await checked(await page.goto(url));
  assert.equal(page.url(), url);
  await result(page, mode, ids);
}

async function change(page: Page, origin: string, path: string, action: () => Promise<unknown>, status = 200) {
  const response = page.waitForResponse((r) => r.url() === origin + path && r.request().isNavigationRequest());
  await action();
  await checked(await response, status);
  await page.waitForURL(origin + path);
}

test('EV02.local W.filters: real intersections, independent state, board/list parity, mutations and sticky history', { timeout: 40_000 }, async (t) => {
  const f = await deskLoopback(t, { filters: true });
  const x = f.filters!;
  const { origin } = f;
  const { hrefs, actors, ids } = x;
  const browser = await chromium.launch({ executablePath: executable() });
  try {
    const { page, context, requests, failures } = await session(browser, origin, f.tokens.reader);
    try {
      const space = page.getByRole('combobox', { name: '空间' });
      const assistant = page.getByRole('combobox', { name: '助手' });
      const state = page.getByRole('combobox', { name: '状态' });
      const mine = page.getByRole('checkbox', { name: '我提的' });
      const switchMode = (mode: 'board' | 'list') => page.getByRole('link', { name: mode === 'board' ? '看板' : '列表', exact: true });
      const a = `assistant=${encodeURIComponent(ids.alpha)}`;
      const later = `assistant=${encodeURIComponent(ids.later)}`;
      const allFour = `${bugs}&${a}&state=claimed&mine=1`;
      async function independent() {
        const inbox = page.getByRole('region', { name: '等你处理 2', exact: true });
        await inbox.waitFor();
        assert.deepEqual(await inbox.getByRole('link').evaluateAll((nodes) =>
          nodes.map((n) => n.getAttribute('href'))), [f.urls.blocked, hrefs.inbox]);
        const nav = page.getByRole('navigation', { name: '主导航', exact: true });
        await nav.getByRole('link', { name: '功能请求', exact: true }).waitFor();
        assert.deepEqual(await nav.getByRole('link').evaluateAll((nodes) =>
          nodes.map((n) => [n.textContent, n.getAttribute('href'), n.getAttribute('aria-current')])), [
          ['首页', '/', 'page'],
          ...[f.spaces.shared, f.spaces.empty, x.spaces.bugs, x.spaces.features, x.spaces.long]
            .map(({ id, title }) => [title, `/spaces/${encodeURIComponent(id)}`, null]),
        ]);
      }
      async function selected(path: string, mode: 'board' | 'list', assistantId: string, stateId: string, expected: string[],
        lanes?: readonly number[]) {
        await result(page, mode, expected, lanes);
        assert.equal(page.url(), origin + path);
        assert.equal(await space.inputValue(), x.spaces.bugs.id);
        assert.equal(await assistant.inputValue(), assistantId);
        assert.equal(await state.inputValue(), stateId);
        assert(await mine.isChecked());
        assert.equal(await switchMode(mode).getAttribute('aria-current'), 'page');
        assert.equal(await switchMode(mode === 'board' ? 'list' : 'board').getAttribute('aria-current'), null);
        await independent();
      }
      await checked(await page.goto(`${origin}/?${bugs}&${a}&state=claimed`));
      await mine.focus();
      await change(page, origin, `/?${allFour}`, () => mine.press('Space'));
      await selected(`/?${allFour}`, 'board', ids.alpha, 'claimed', [hrefs.match], [0, 1, 0, 0]);
      await capture(page, 'filters-board');
      const listPath = `/?view=list&${allFour}`;
      await switchMode('list').focus();
      await change(page, origin, listPath, () => switchMode('list').press('Enter'));
      await selected(listPath, 'list', ids.alpha, 'claimed', [hrefs.match]);
      await checked(await page.reload());
      await selected(listPath, 'list', ids.alpha, 'claimed', [hrefs.match]);
      await change(page, origin, `/?${allFour}`, () => page.goBack());
      await selected(`/?${allFour}`, 'board', ids.alpha, 'claimed', [hrefs.match]);
      await change(page, origin, listPath, () => page.goForward());
      await selected(listPath, 'list', ids.alpha, 'claimed', [hrefs.match]);
      await change(page, origin, `/?view=list&${a}&state=claimed&mine=1`, () => space.selectOption(''));
      await result(page, 'list', [hrefs.match, hrefs.otherSpace]);
      await change(page, origin, listPath, () => space.selectOption(x.spaces.bugs.id));
      await change(page, origin, `/?view=list&${bugs}&${a}&state=claimed`, () => mine.press('Space'));
      assert.equal(await mine.isChecked(), false);
      await result(page, 'list', [hrefs.match, hrefs.otherCreator]);
      await change(page, origin, listPath, () => mine.press('Space'));
      await selected(listPath, 'list', ids.alpha, 'claimed', [hrefs.match]);

      const claimedPath = `/?${bugs}&state=claimed&mine=1`;
      const allStatesPath = `/?${bugs}&mine=1`;
      const claimed = [hrefs.match, hrefs.otherAssistant];
      const allStates = [...claimed, hrefs.ready];
      await change(page, origin, `/?view=list&${bugs}&state=claimed&mine=1`, () => assistant.selectOption(''));
      await selected(`/?view=list&${bugs}&state=claimed&mine=1`, 'list', '', 'claimed', claimed);
      await change(page, origin, claimedPath, () => switchMode('board').click());
      await selected(claimedPath, 'board', '', 'claimed', claimed, [0, 2, 0, 0]);
      await change(page, origin, allStatesPath, () => state.selectOption(''));
      await selected(allStatesPath, 'board', '', '', allStates, [1, 2, 0, 0]);
      await change(page, origin, claimedPath, () => page.goBack());
      await selected(claimedPath, 'board', '', 'claimed', claimed, [0, 2, 0, 0]);
      await change(page, origin, allStatesPath, () => page.goForward());
      await selected(allStatesPath, 'board', '', '', allStates, [1, 2, 0, 0]);
      await change(page, origin, `/?view=list&${bugs}&mine=1`, () => switchMode('list').click());
      await selected(`/?view=list&${bugs}&mine=1`, 'list', '', '', allStates);
      await page.setViewportSize({ width: 390, height: 844 });
      await capture(page, 'filters-list-narrow');

      const before = await x.current('ready');
      for (const mode of ['board', 'list'] as const) await view(page, origin, `${bugs}&state=ready`, mode, [hrefs.ready]);
      await f.sdk.tasks.block(x.roots.ready.id, '等待验证', { kind: 'needs_input' });
      const after = await x.current('ready');
      assert.equal(after.task?.state, 'blocked');
      assert(after.version > before.version);
      assert.equal(after.revision, before.revision);
      for (const mode of ['board', 'list'] as const) {
        await view(page, origin, `${bugs}&state=ready`, mode, []);
        await view(page, origin, `${bugs}&state=blocked`, mode, [hrefs.ready]);
        await view(page, origin, `${bugs}&mine=1`, mode, [hrefs.match, hrefs.otherAssistant]);
        await view(page, origin, bugs, mode, [hrefs.match, hrefs.otherAssistant, hrefs.otherCreator, hrefs.ready, hrefs.unmapped]);
        await view(page, origin, `${bugs}&${a}`, mode, [hrefs.match, hrefs.otherCreator]);
      }

      const canonical = `/?${bugs}&assistant=~none`;
      const explicit = await checked(await page.goto(origin + canonical));
      await checked(await page.goto(origin + missingPath), 404);
      const historyLength = await page.evaluate(() => history.length);
      const offset = requests.length;
      const rawPath = `/?${later}&view=board&${bugs}`;
      const raw = await checked(await page.goto(origin + rawPath));
      assert.equal(raw, explicit);
      assert(!raw.includes(ids.later));
      assert.equal(page.url(), origin + canonical);
      assert.deepEqual(requests.slice(offset), [rawPath]);
      assert.equal(await page.evaluate(() => history.length), historyLength + 1);
      await result(page, 'board', []);
      assert.equal(await assistant.inputValue(), '~none');
      assert.equal(await page.locator('#draft').count(), 0);
      await capture(page, 'filters-no-match');

      await x.changeClaimant();
      assert.equal((await x.current('match')).task?.claim?.actor, actors.later);
      await checked(await page.reload());
      assert.equal(requests.at(-1), canonical);
      await result(page, 'board', []);
      assert.equal(await assistant.inputValue(), '~none');
      assert.equal(await assistant.locator('option', { hasText: '后加入的助手' }).getAttribute('value'), ids.later);
      await checked(await page.goBack(), 404);
      await checked(await page.goForward());
      assert.equal(requests.at(-1), canonical);
      await result(page, 'board', []);
      await change(page, origin, `/?view=list&${bugs}&assistant=~none`, () => switchMode('list').click());
      await result(page, 'list', []);
      await change(page, origin, `/?view=list&${bugs}&assistant=~none&state=claimed`, () => state.selectOption('claimed'));
      await result(page, 'list', []);
      await change(page, origin, `/?view=list&${bugs}&assistant=~none`, () => state.selectOption(''));
      await change(page, origin, `/?view=list&${bugs}&${later}`, () => assistant.selectOption(ids.later));
      await result(page, 'list', [hrefs.match]);
      for (const mode of ['board', 'list'] as const) {
        await view(page, origin, `${bugs}&${a}`, mode, [hrefs.otherCreator]);
        await view(page, origin, `${bugs}&${later}`, mode, [hrefs.match]);
      }
      assert.deepEqual(failures, []);
    } finally { await context.close(); }
  } finally { await browser.close(); }
});

async function observed<T>(label: string, pending: Promise<T>): Promise<T> {
  const finished = new AbortController();
  try {
    return await Promise.race([
      pending,
      once(AbortSignal.timeout(5_000), 'abort', { signal: finished.signal })
        .then(() => assert.fail(`Timed out observing ${label}`)),
    ]);
  } finally { finished.abort(); }
}

test('EV02.local W.filters: native persisted Home is cloaked through fresh held reauthorization in both modes', { timeout: 40_000 }, async (t) => {
  const disable = '--disable-back-forward-cache';
  const browser = await chromium.launch({ executablePath: executable(), ignoreDefaultArgs: [disable] });
  try {
    const control = await observed('browser CDP session', browser.newBrowserCDPSession());
    try {
      const { processInfo } = await observed('the Chromium process', control.send('SystemInfo.getProcessInfo'));
      const process = processInfo.find(({ type }) => type === 'browser');
      assert(process, 'identify the owned Chromium browser process through CDP');
      // Chromium on Linux can rewrite cmdline as a space-delimited process title.
      const args = (await readFile(`/proc/${process.id}/cmdline`, 'utf8')).replaceAll('\0', ' ').split(/\s+/u);
      assert(args.includes('--remote-debugging-pipe'));
      assert(args.some((arg) => arg.startsWith('--user-data-dir=')));
      assert(!args.includes(disable), 'effective browser arguments must permit the BFCache attempt');
      t.diagnostic(`${browser.version()}: effective Chromium arguments omit ${disable}`);
    } finally { await observed('browser CDP detach', control.detach()); }
    for (const mode of ['board', 'list'] as const) {
      const f = await deskLoopback(t, { filters: true });
      const x = f.filters!;
      const { origin } = f;
      const path = `/?${mode === 'list' ? 'view=list&' : ''}${bugs}&mine=1`;
      const { context, page, requests, failures, kinds } = await observed(`${mode} signed-cookie context`,
        session(browser, origin, f.tokens.reader, true));
      try {
        const samplePrefix = 'Desk native restore: ';
        type Sample = { phase: string; pagehide: boolean; pageshow: boolean; invisible: boolean;
          unfocusable: boolean; excluded: boolean; containsFocus: boolean };
        let report: ((sample: Sample) => void) | undefined;
        page.on('console', (message) => {
          const line = message.text();
          if (line.startsWith('Desk native pageshow: ')) t.diagnostic(`${mode}: ${line}`);
          if (line.startsWith(samplePrefix)) report?.(JSON.parse(line.slice(samplePrefix.length)) as Sample);
        });
        // Observe the native lifecycle without driving it or intercepting requests.
        await observed('native lifecycle instrumentation', context.addInitScript((prefix) => {
          addEventListener('pagehide', (event) => {
            if (location.pathname === '/' && event.isTrusted)
              sessionStorage.setItem('home-pagehide', String(event.persisted));
          });
          let probe: ((phase: string) => void) | undefined;
          addEventListener('pageshow', (event) => {
            const home = document.getElementById('home-surface');
            if (!event.isTrusted || !home) return;
            console.debug('Desk native pageshow: ' + String(event.persisted));
            if (!event.persisted) return;
            const pagehide = sessionStorage.getItem('home-pagehide') === 'true';
            const controls = [...home.querySelectorAll<HTMLElement>('a, select, input, button, textarea, [tabindex]')];
            const parts = ['nav', '#home-filters', '.inbox', '[aria-labelledby=board-title]']
              .map((selector) => document.querySelector(selector));
            const emit = (phase: string, invisible: boolean, unfocusable: boolean, excluded: boolean, containsFocus: boolean) =>
              console.debug(prefix + JSON.stringify({ phase, pagehide, pageshow: event.persisted,
                invisible, unfocusable, excluded, containsFocus }));
            const excluded = () => getComputedStyle(home).display === 'none' &&
              parts.every((part) => part?.closest('[inert]') === home);
            probe = (phase) => {
              const invisible = [home, ...controls].every((el) => el.getClientRects().length === 0);
              const containsFocus = home.contains(document.activeElement);
              const unfocusable = controls.every((el) => { el.focus(); return document.activeElement !== el; });
              // A non-rendered inert ancestor excludes each protected subtree from the native AX tree.
              emit(phase, invisible, unfocusable, excluded(), containsFocus);
            };
            // Run before app listeners, not on a later tick or only after the GET enters Board.
            probe('pageshow:entry');
            const focus = () => emit('focusin', false, false, false, true);
            home.addEventListener('focusin', focus);
            const checkExposure = (phase: string) => {
              if (!excluded() || home.contains(document.activeElement)) probe?.(phase);
            };
            const mutations = new MutationObserver((records) => {
              // Detect concealment removed and restored within one turn as well.
              if (records.some(({ target, attributeName }) =>
                target === home && (attributeName === 'hidden' || attributeName === 'inert')))
                emit('concealment changed', false, false, false, false);
              checkExposure('mutation');
            });
            mutations.observe(document.documentElement, { subtree: true, attributes: true, childList: true, characterData: true });
            let frameId: number;
            const frame = () => {
              checkExposure('animation frame');
              frameId = requestAnimationFrame(frame);
            };
            frameId = requestAnimationFrame(frame);
            // Read from the restored renderer: a Playwright eval may wait for the replacement document.
            const timer = setInterval(() => probe?.('held'), 50);
            addEventListener('pagehide', () => {
              clearInterval(timer);
              cancelAnimationFrame(frameId);
              home.removeEventListener('focusin', focus);
              mutations.disconnect();
            }, { once: true });
          }, { capture: true });
          addEventListener('DOMContentLoaded', () => {
            addEventListener('pageshow', (event) => {
              if (event.isTrusted && event.persisted) probe?.('pageshow:exit');
            });
          }, { once: true });
        }, samplePrefix));
        const direct = (target: string, status = 200) => observed(`${mode} GET ${target}`,
          page.goto(origin + target).then((response) => checked(response, status)));
        const leaveHome = async () => {
          const control = page.getByRole('combobox', { name: '状态' });
          await control.focus();
          assert(await control.evaluate((el) => document.activeElement === el));
          return direct(missingPath, 404);
        };
        await direct(path);
        await result(page, mode, [x.hrefs.match, x.hrefs.otherAssistant, x.hrefs.ready]);
        const generic = await leaveHome();
        for (const revoke of [false, true]) {
          const samples: Sample[] = [];
          let next = Promise.withResolvers<void>();
          report = (sample) => {
            samples.push(sample);
            next.resolve();
            next = Promise.withResolvers<void>();
          };
          const assertCloaked = () => {
            for (const { phase, ...evidence } of samples) {
              assert.deepEqual(evidence, {
                pagehide: true, pageshow: true, invisible: true, unfocusable: true, excluded: true, containsFocus: false,
              }, `${mode}/${revoke ? 'revoked' : 'authorized'}: ${phase}`);
            }
          };
          const holdForSamples = async (count: number) => {
            const target = samples.filter(({ phase }) => phase === 'held').length + count;
            while (samples.filter(({ phase }) => phase === 'held').length < target) {
              assertCloaked();
              await next.promise;
            }
            assertCloaked();
          };
          const barrier = f.pauseRead(x.spaces.bugs.id, (request) => request.kind === 'navigation' && request.path === path);
          const offset = requests.length;
          const fresh = page.waitForResponse((r) => r.url() === origin + path && r.request().isNavigationRequest(), { timeout: 7_000 });
          const back = observed('real Back traversal', page.goBack({ waitUntil: 'commit' }));
          // Both promises are joined after releasing the held read, including on failure.
          void fresh.catch(() => {});
          void back.catch(() => {});
          try {
            await observed('fresh Home GET entered the Board barrier',
              Promise.race([barrier.entered, fresh.then(() => assert.fail('Home GET completed before the barrier'))]));
            await observed('multiple restored-renderer samples after the Board barrier', holdForSamples(3));
            assert.deepEqual(samples.slice(0, 2).map(({ phase }) => phase), ['pageshow:entry', 'pageshow:exit']);
            assert.deepEqual(requests.slice(offset), [path], 'native restore initiated exactly one fresh authorized Home GET');
            assert.deepEqual(kinds.slice(offset).map(({ kind }) => kind), ['document']);
            if (revoke) f.revokeReaderAudience(x.spaces.bugs.id);
            await observed('last restored-renderer sample before release', holdForSamples(1));
            t.diagnostic(`${mode}/${revoke ? 'revoked' : 'authorized'} held ${path}: ${samples.map(({ phase }) => phase).join(', ')}`);
          } catch (error) {
            t.diagnostic(`${String(error)}; restored-renderer samples: ${JSON.stringify(samples)}`);
            throw error;
          } finally {
            barrier.release();
            await Promise.allSettled([back, fresh]);
          }
          const html = await observed('fresh Home response body', fresh.then((response) => checked(response, revoke ? 404 : 200)));
          assertCloaked();
          report = undefined;
          if (revoke) {
            assert.equal(html, generic);
            await capture(page, `filters-restored-${mode}-revoked`);
            assert.deepEqual(kinds.slice(offset).map(({ kind }) => kind), ['document']);
          } else {
            await result(page, mode, [x.hrefs.match, x.hrefs.otherAssistant, x.hrefs.ready]);
            await capture(page, `filters-restored-${mode}-authorized`);
            const previous = await page.locator('#home-last').getAttribute('data-observed-at');
            assert(previous);
            const scheduled = page.waitForResponse((r) => r.url() === origin + path && r.request().resourceType() === 'fetch',
              { timeout: 5_000 });
            const background = await checked(await scheduled);
            assert.equal(background, html);
            await page.locator(`#home-last[data-observed-at]:not([data-observed-at="${previous}"])`).waitFor();
            assert.deepEqual(kinds.slice(offset), [
              { path, kind: 'document', document: kinds[offset]!.document },
              { path, kind: 'fetch', document: kinds[offset]!.document },
            ]);
            // Test revocation from an independently navigated, quiescent native history entry.
            // The authorized replacement above already exercised its own scheduled fetch.
            assert.equal(await observed('fresh reload before the revoked restored traversal',
              page.reload().then((response) => checked(response))), html);
            assert.deepEqual(kinds.slice(offset).map(({ kind }) => kind), ['document', 'fetch', 'document']);
            await leaveHome();
          }
        }
        assert.equal(await observed('revoked reload', page.reload().then((response) => checked(response, 404))), generic);
        const alternate = `/?${mode === 'board' ? 'view=list&' : ''}${bugs}&mine=1`;
        assert.equal(await direct(alternate, 404), generic);
        const current = await direct('/?view=list&mine=1');
        assert.doesNotMatch(current, /work%2Fbugs|work\/bugs|缺陷请求|验证移动端按钮|验证深色主题|验证键盘导航|界面助手乙/);
        await result(page, 'list', [x.hrefs.otherSpace]);
        await page.getByRole('navigation').getByRole('link', { name: '功能请求' }).waitFor();
        assert.deepEqual(failures, []);
      } finally { await observed(`${mode} context close`, context.close()); }
    }
  } finally { await observed('persisted-attempt browser close', browser.close()); }
});
