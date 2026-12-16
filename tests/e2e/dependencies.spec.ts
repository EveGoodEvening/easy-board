import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { Locator, Page } from 'playwright';
import { captureDeskSurface, deskLoopback, launchDeskEvidenceBrowser, useDeskCookie } from '../support/desk-loopback.js';

const panel = (page: Page) => page.getByRole('region', { name: '前置请求', exact: true });

async function tabTo(locator: Locator) {
  await locator.waitFor();
  for (let i = 0; i < 40; i++) {
    if (await locator.evaluate((element) => document.activeElement === element)) return;
    await locator.page().keyboard.press('Tab');
  }
  assert.fail('Tab did not reach the expected native control');
}

async function readPage(page: Page, origin: string, path: string, status = 200) {
  const response = await page.goto(origin + path);
  assert(response);
  assert.equal(response.status(), status, path);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path);
  return response.text();
}

function watchPage(page: Page, origin: string) {
  const failures: string[] = [];
  const navigations: string[] = [];
  page.setDefaultTimeout(4000);
  page.on('pageerror', (error) => failures.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource: the server responded with a status of 404'))
      failures.push(message.text());
  });
  page.on('request', (request) => {
    if (request.isNavigationRequest()) navigations.push(request.url());
    if (request.method() !== 'GET' || new URL(request.url()).origin !== origin)
      failures.push(`${request.method()} ${request.url()}`);
  });
  return { failures, navigations };
}

async function useLink(link: Locator, origin: string, path: string) {
  assert.equal(await link.getAttribute('href'), path);
  await tabTo(link);
  const page = link.page();
  const target = origin + path;
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url() === target && r.request().isNavigationRequest()),
    page.keyboard.press('Enter'),
  ]);
  assert.equal(response.status(), 200);
  await page.waitForURL(target);
}

test('C-8.a W.dependencies: desktop read-only prerequisite detail', { timeout: 55_000 }, async (t) => {
  const browser = await launchDeskEvidenceBrowser(t, true);
  const options = { viewport: { width: 1440, height: 900 }, locale: 'zh-CN', reducedMotion: 'reduce' as const };
  try {
    await t.test('desktop ordered links and current destinations', async (s) => {
      const f = await deskLoopback(s, { dependencies: true, commands: 'local-compose' });
      const d = f.dependencies!;
      const member = await browser.newContext(options);
      const reviewer = await browser.newContext(options);
      try {
        await useDeskCookie(member, f.tokens.reader);
        await useDeskCookie(reviewer, f.tokens.reviewer);
        const page = await member.newPage();
        const review = await reviewer.newPage();
        const watch = watchPage(page, f.origin);
        const reviewWatch = watchPage(review, f.origin);
        const roots = [d.sameB, d.crossA, d.sameC];
        const before = await f.sdk.thread(d.ordered.id, { after: d.ordered.id });
        const observed = await Promise.all(roots.map(({ id }) => f.sdk.thread(id, { after: id })));
        assert.deepEqual(before.message.task?.needs, roots.map(({ id }) => id));
        const html = await readPage(page, f.origin, d.ordered.path);
        const section = panel(page);
        const links = section.getByRole('link');
        assert.deepEqual(await links.allTextContents(), observed.map(({ message }) => message.text));
        assert.deepEqual(await links.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href'))), roots.map(({ path }) => path));
        assert.deepEqual(await section.locator('summary').allTextContents(), ['已完成', '待接单', '待接单']);
        assert.equal(await section.getByText(/^Board 状态：/u).count(), 3);
        assert.equal(await section.getByText(/^Board 状态：/u).filter({ visible: true }).count(), 0);
        assert(!html.includes(d.crossA.title));
        assert.equal(await section.locator('b').count(), 0);
        const cross = links.nth(1);
        // Select the real title without modifying the document or app state.
        assert.equal(await cross.evaluate((link) => {
          const selection = getSelection()!;
          selection.selectAllChildren(link);
          const value = selection.toString();
          selection.removeAllRanges();
          return getComputedStyle(link).userSelect !== 'none' && value;
        }), d.crossA.title);
        await captureDeskSurface(page, 'c8a-dependency-target');
        for (const [i, disclosure] of (await section.locator('summary').all()).entries()) {
          await disclosure.press('Enter');
          const raw = disclosure.locator('..').locator('p');
          await raw.waitFor({ state: 'visible' });
          assert.equal(await raw.textContent(), `Board 状态：${observed[i]!.message.task!.state}`);
          await disclosure.press('Enter');
          await raw.waitFor({ state: 'hidden' });
        }
        const reply = page.getByRole('textbox', { name: '补充说明' });
        await tabTo(reply);
        await page.keyboard.insertText('只编辑草稿，不发送');
        assert.equal(await reply.inputValue(), '只编辑草稿，不发送');
        assert(await page.getByRole('checkbox', { name: '不同步这条补充说明' }).isChecked());
        assert(await page.getByRole('button', { name: '提交补充说明' }).isEnabled());
        for (const [index, label] of [[1, '待接单'], [0, '已完成']] as const) {
          if (index === 0) await readPage(page, f.origin, d.ordered.path);
          const root = roots[index]!;
          await useLink(links.nth(index), f.origin, root.path);
          await page.getByRole('heading', { name: root.title, level: 1, exact: true }).waitFor();
          assert.equal(await page.locator('header .chip').textContent(), label);
          assert.equal(await page.locator('.timeline .copy').first().textContent(), observed[index]!.message.text);
          await captureDeskSurface(page, `c8a-dependency-destination-${index === 1 ? 'cross' : 'local'}`);
        }
        f.setOperationFault(({ channel, kind, cursor }) => {
          if (channel === d.crossA.channel && kind === 'tasks' && cursor !== undefined) throw new Error('private optional failure');
        });
        await readPage(page, f.origin, d.ordered.path);
        assert.deepEqual(await panel(page).getByRole('link').allTextContents(), [d.sameB.title, d.sameC.title]);
        await tabTo(reply);
        await page.keyboard.insertText('前置读取失败后仍可编辑');
        assert.equal(await reply.inputValue(), '前置读取失败后仍可编辑');
        assert(await page.getByRole('button', { name: '提交补充说明' }).isEnabled());
        f.setOperationFault();

        const concealed = await readPage(page, f.origin, d.concealed.path);
        assert.deepEqual(await panel(page).getByRole('link').allTextContents(), [d.sameB.title, d.sameC.title]);
        for (const forbidden of [d.secret.path, d.secret.title, '不得泄露的受限需求正文']) assert(!concealed.includes(forbidden));
        await readPage(review, f.origin, d.concealed.path);
        const secret = panel(review).getByRole('link', { name: d.secret.title });
        const issued = await secret.getAttribute('href');
        assert.equal(issued, d.secret.path);
        await useLink(secret, f.origin, issued!);
        await review.getByRole('heading', { name: d.secret.title, level: 1, exact: true }).waitFor();
        const generic = await readPage(review, f.origin, '/absent', 404);
        f.revokeRestricted();
        assert.equal(await readPage(review, f.origin, issued!, 404), generic);
        await captureDeskSurface(review, 'c8a-dependency-destination-denied');
        assert.deepEqual(await f.sdk.thread(d.ordered.id, { after: d.ordered.id }), before);
        assert.deepEqual(f.writeCalls, []);
        assert.deepEqual([...watch.failures, ...reviewWatch.failures], []);
      } finally { await Promise.all([member.close(), reviewer.close()]); }
    });

    await t.test('desktop native history reauthorizes dependencies', async (s) => {
      const f = await deskLoopback(s, { dependencies: true });
      const d = f.dependencies!;
      const path = d.concealed.path;
      const current = f.origin + path;
      const context = await browser.newContext(options);
      try {
        await useDeskCookie(context, f.tokens.reviewer);
        const page = await context.newPage();
        const { failures, navigations } = watchPage(page, f.origin);
        // A pending document navigation can defer commands to the page's DevTools
        // target. Read the browser-process AX tree from Chrome's own inspector instead.
        const inspector = await context.newPage();
        inspector.setDefaultTimeout(2000);
        await inspector.goto('chrome://accessibility/');
        assert.equal(await inspector.locator('#apiType').inputValue(), 'blink');
        const web = inspector.locator('#web');
        if (!await web.isChecked()) await web.check();
        await page.bringToFront();
        const prefix = 'Desk dependency native restore ';
        type Sample = { phase: string; origin: number; title: string; persistedHide: boolean; visible: boolean; cloaked: boolean; focusable: boolean };
        const samples: Sample[] = [];
        page.on('console', (message) => {
          if (message.text().startsWith(prefix)) samples.push(JSON.parse(message.text().slice(prefix.length)) as Sample);
        });
        await context.addInitScript(({ path, prefix }) => {
          if (location.pathname !== path) return;
          let persistedHide = false;
          addEventListener('pagehide', (event) => { if (event.isTrusted) persistedHide = event.persisted; });
          let sample: ((phase: string) => void) | undefined;
          addEventListener('pageshow', (event) => {
            if (!event.isTrusted || !event.persisted) return;
            const shell = document.querySelector<HTMLElement>('#protected-surface')!;
            const links = [...shell.querySelectorAll<HTMLElement>('.dependencies a, .dependencies summary')];
            const section = shell.querySelector<HTMLElement>('section[aria-labelledby="dependency-heading"]')!;
            sample = (phase) => {
              const contained = shell.contains(document.activeElement);
              const focusable = links.some((link) => { link.focus(); return document.activeElement === link; });
              console.debug(prefix + JSON.stringify({ phase, origin: performance.timeOrigin, title: document.title, persistedHide,
                visible: document.visibilityState === 'visible',
                cloaked: links.length > 0 && shell.hidden && shell.inert && getComputedStyle(shell).display === 'none' &&
                  !section.checkVisibility() && section.closest('[inert]') === shell &&
                  links.every((link) => link.closest('[inert]') === shell && link.getClientRects().length === 0),
                focusable: contained || focusable }));
            };
            sample('entry');
            const timer = setInterval(() => sample?.('held'), 50);
            const observer = new MutationObserver(() => sample?.('cloak-changed'));
            observer.observe(shell, { attributes: true, attributeFilter: ['hidden', 'inert'] });
            addEventListener('pagehide', () => { clearInterval(timer); observer.disconnect(); }, { once: true });
          }, { capture: true });
          addEventListener('DOMContentLoaded', () => {
            addEventListener('pageshow', (event) => { if (event.isTrusted && event.persisted) sample?.('exit'); });
          }, { once: true });
        }, { path, prefix });
        async function axView(linkName: string) {
          // A new inspector document cannot satisfy this request with a prior dump.
          await inspector.reload({ waitUntil: 'domcontentloaded' });
          const row = inspector.locator('#pages .row').filter({ has: inspector.getByText(current, { exact: true }) });
          const host = await row.getAttribute('id');
          assert(host && /^page_\d+_\d+$/u.test(host));
          const tree = row.locator('pre');
          assert.equal(await tree.count(), 0);
          await row.locator('[id$="-showOrRefreshTree"]').press('Enter');
          await tree.waitFor();
          const lines = await tree.locator(':scope > div').allTextContents();
          const root = lines[0] ?? '';
          const document = /^id#=(\d+) rootWebArea\b/u.exec(root)?.[1];
          if (!document) return undefined; // Accessibility is not populated yet; never evidence of absence.
          assert(root.includes(" name='请求详情 · Board Desk'") && root.includes(` url='${current}'`));
          const named = (line: string) => line.includes(` name='${linkName}'`);
          return { host, document,
            region: lines.some((line) => /\bregion /u.test(line) && line.includes(" name='前置请求'")),
            link: lines.some((line) => /\blink /u.test(line) && named(line)), named: lines.some(named) };
        }
        async function cacheable(title: string) {
          await panel(page).getByRole('link', { name: title, exact: true }).waitFor();
          assert.equal(await page.title(), '请求详情 · Board Desk');
          assert.equal(await page.locator('#desk-reply, .agent-tech, a[download]').count(), 0);
          const deadline = performance.now() + 2500;
          let ax = await axView(title);
          while ((!ax?.region || !ax.link) && performance.now() < deadline) {
            await delay(40);
            ax = await axView(title);
          }
          assert(ax?.region && ax.link, 'the authorized dependency region and link must be in Chrome’s AX tree');
          return { origin: await page.evaluate(() => performance.timeOrigin), title, ax };
        }
        const generic = await readPage(page, f.origin, '/absent', 404);
        const changed = '历史更新后才可显示的前置';
        async function restore(direction: 'Back' | 'Forward', original: Awaited<ReturnType<typeof cacheable>>) {
          samples.length = 0;
          const offset = navigations.length;
          const requestOffset = f.requests.length;
          const hold = f.pauseRead(f.spaces.shared.id, (request) => request.path === path);
          const fresh = page.waitForResponse((r) => r.url() === current && r.request().isNavigationRequest(), { timeout: 7000 });
          const options = { waitUntil: 'commit' as const, timeout: 7000 };
          const history = direction === 'Back' ? page.goBack(options) : page.goForward(options);
          void history.catch(() => {});
          void fresh.catch(() => {});
          const heldCount = () => samples.filter(({ phase }) => phase === 'held').length;
          async function waitSamples(count: number) {
            const goal = heldCount() + count;
            for (let i = 0; i < 75 && heldCount() < goal; i++) await delay(40);
            assert(heldCount() >= goal, `${direction}: native persisted restore not observed: ${JSON.stringify(samples)}`);
            assert.deepEqual(samples.slice(0, 2).map(({ phase }) => phase), ['entry', 'exit']);
            for (const { phase, visible, ...observed } of samples) {
              assert(['entry', 'exit', 'held'].includes(phase), phase);
              if (phase === 'held') assert(visible, 'the inspector must not background the restored application');
              assert.deepEqual(observed, { origin: original.origin, title: '请求详情 · Board Desk', persistedHide: true,
                cloaked: true, focusable: false }, phase);
            }
          }
          let heldAX: ReturnType<typeof axView> | undefined;
          try {
            await Promise.race([hold.entered, fresh.then(() => assert.fail('replacement GET escaped the hold')),
              delay(6500, undefined, { ref: false }).then(() => assert.fail('replacement GET never entered handler'))]);
            await waitSamples(3);
            assert.deepEqual(navigations.slice(offset), [current]);
            assert.deepEqual(f.requests.slice(requestOffset).map(({ method, path }) => [method, path]), [['GET', path]]);
            if (direction === 'Forward') f.revokeSourceRead(f.spaces.shared.id);
            heldAX = axView(original.title);
            const observedAX = await Promise.race([heldAX, delay(3000, undefined, { ref: false })
              .then(() => assert.fail(`${direction}: no original-document AX response during the hold`))]);
            assert.deepEqual(observedAX, { ...original.ax, region: false, link: false, named: false },
              `${direction}: the exact restored document must exclude the region and link before the fresh GET settles`);
            await waitSamples(1);
          } finally {
            hold.release();
            await Promise.allSettled([history, fresh, heldAX]);
          }
          const response = await fresh;
          s.diagnostic(`Trusted persisted ${direction}; ${samples.map(({ phase }) => phase).join(', ')}; ` +
            `held original AX ${original.ax.host} document ${original.ax.document}: no dependency region, link or link name; one replacement GET`);
          return response;
        }
        await readPage(page, f.origin, path);
        const backDocument = await cacheable(d.secret.title);
        await readPage(page, f.origin, '/absent', 404);
        await f.sdk.edit(d.secret.id, changed);
        const back = await restore('Back', backDocument);
        assert.equal(back.status(), 200);
        assert(!(await back.text()).includes(d.secret.title));
        assert.notEqual((await cacheable(changed)).origin, backDocument.origin);
        await captureDeskSurface(page, 'c8a-dependency-history-back-fresh');
        // Set up a newly loaded target with a real prior document for native Forward.
        await readPage(page, f.origin, f.urls.shared);
        await useLink(page.getByRole('link', { name: d.concealed.title, exact: true }), f.origin, path);
        const forwardDocument = await cacheable(changed);
        assert.notEqual(forwardDocument.origin, backDocument.origin);
        await tabTo(panel(page).getByRole('link', { name: changed, exact: true }));
        const prior = page.waitForResponse((r) => r.url() === f.origin + f.urls.shared && r.request().isNavigationRequest());
        const [, space] = await Promise.all([page.goBack(), prior]);
        assert.equal(space.status(), 200);
        await page.getByRole('heading', { name: f.spaces.shared.title, level: 1 }).waitFor();
        await page.waitForLoadState('load');
        const forward = await restore('Forward', forwardDocument);
        assert.equal(forward.status(), 404);
        assert.equal(await forward.text(), generic);
        await page.getByRole('heading', { name: '找不到这个页面' }).waitFor();
        await captureDeskSurface(page, 'c8a-dependency-history-forward-denied');
        assert.deepEqual(f.writeCalls, ['edit']);
        assert.deepEqual(failures, []);
      } finally { await context.close(); }
    });
  } finally { await browser.close(); }
});
