import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { Locator } from 'playwright';
import { captureDeskSurface, deskLoopback, launchDeskEvidenceBrowser, useDeskCookie } from '../support/desk-loopback.js';

const path = '/entry';
const title = 'Desk 入口 · Board Desk';
const denied = '当前无法进入此 Desk';
const diagnostic = '环境自检（本地）';
const label = '重新检查入口';

async function tabTo(target: Locator) {
  await target.waitFor();
  for (let i = 0; i < 25; i++) {
    if (await target.evaluate((element) => document.activeElement === element)) return;
    await target.page().keyboard.press('Tab');
  }
  assert.fail('native Tab did not reach the expected link');
}

async function follow(link: Locator, href: string, status: number) {
  assert.equal(await link.getAttribute('href'), href);
  await tabTo(link);
  const page = link.page();
  const target = new URL(href, page.url()).href;
  const [response] = await Promise.all([
    page.waitForResponse((response) => response.url() === target && response.request().isNavigationRequest()),
    page.waitForEvent('framenavigated', (frame) => frame === page.mainFrame() && frame.url() === target),
    page.keyboard.press('Enter'),
  ]);
  assert.equal(response.status(), status);
  assert.equal(response.request().method(), 'GET');
  await page.waitForLoadState('load');
  return response;
}

async function evidencePage(t: TestContext, origin: string, persisted = false) {
  const browser = await launchDeskEvidenceBrowser(t, persisted);
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', reducedMotion: 'reduce' });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const traffic: [string, string][] = [];
    const errors: string[] = [];
    const expectedHttpErrors = new Set<string>();
    page.on('request', (request) => { traffic.push([request.method(), request.url()]); });
    page.on('pageerror', (error) => { errors.push(error.message); });
    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      const line = message.text();
      if (!expectedHttpErrors.has(message.location().url) || !/^Failed to load resource: the server responded with a status of (403|404)\b/u.test(line))
        errors.push(line);
    });
    return { browser, context, page, traffic, expectedHttpErrors, assertReadOnly() {
      assert(traffic.every(([method, url]) => method === 'GET' && new URL(url).origin === origin), JSON.stringify(traffic));
      assert.deepEqual(errors, []);
    } };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

test('FE W.entry: public help and non-disclosing denial', { timeout: 25_000 }, async (t) => {
  const f = await deskLoopback(t, { entry: true });
  const current = f.origin + path;
  const e = await evidencePage(t, f.origin);
  const { browser, context, page } = e;
  try {
    assert.equal((await page.goto(current))?.status(), 200);
    await page.getByRole('heading', { name: 'Desk 访问帮助' }).waitFor();
    assert.match(await page.locator('main').innerText(), /未提供托管登录[\s\S]*登录只确认身份[\s\S]*不是你的个人签名/u);
    assert.equal(await page.title(), title);
    const publicOnly = async () => {
      assert.equal(await page.locator('nav, form, button, #protected-surface, [data-csrf]').count(), 0);
      assert.deepEqual(await page.locator('a').evaluateAll((anchors) => anchors.map((a) => a.getAttribute('href'))), ['#main', path]);
      assert.doesNotMatch(await page.locator('main').innerText(), /受限盘点空间|产品请求|board:client|entry-uninvited/u);
    };
    await publicOnly();
    await captureDeskSurface(page, 'fe-entry-help-1440');
    await captureDeskSurface(page, 'fe-entry-help-390', 390);
    e.expectedHttpErrors.add(current);
    await useDeskCookie(context, f.entry!.uninvitedToken);
    await follow(page.getByRole('link', { name: label }), path, 403);
    await page.getByRole('heading', { name: denied }).waitFor();
    assert.match(await page.locator('main').innerText(), /请通过已有团队渠道联系 Desk 管理员，确认团队资格、邀请和空间范围。/u);
    await publicOnly();
    await captureDeskSurface(page, 'fe-entry-denied-390', 390);
    await captureDeskSurface(page, 'fe-entry-denied-1440');
    await follow(page.getByRole('link', { name: label }), path, 403);
    assert.deepEqual(f.calls, []);
    e.assertReadOnly();
  } finally {
    try { await context.close(); } finally { await browser.close(); }
  }
});

test('FE W.entry: admitted member and admin journey', { timeout: 30_000 }, async (t) => {
  const f = await deskLoopback(t, { entry: true, environment: 'exact-override' });
  const c = f.entry!;
  const { shared, restricted } = f.spaces;
  const env = `${f.urls.shared}/environment`;
  const e = await evidencePage(t, f.origin);
  const { browser, context, page } = e;
  try {
    async function goViaEntry(target: string) {
      const response = await page.goto(f.origin + path);
      assert.equal(response?.status(), 200);
      assert.equal(page.url(), f.origin + target);
      const redirect = await response?.request().redirectedFrom()?.response();
      assert.equal(redirect?.status(), 303);
      assert.equal(redirect?.headers().location, target);
    }
    c.selectSpaces([shared.id]);
    await useDeskCookie(context, f.tokens.reader);
    await goViaEntry(f.urls.shared);
    await page.getByRole('heading', { name: shared.title, exact: true }).waitFor();
    assert.equal(await page.getByRole('link', { name: diagnostic }).count(), 0);
    await captureDeskSurface(page, 'fe-member-space-1440');
    await captureDeskSurface(page, 'fe-member-space-390', 390);

    await useDeskCookie(context, f.tokens.reviewer);
    await goViaEntry(env);
    const check = async () => {
      await page.getByRole('heading', { name: diagnostic }).waitFor();
      assert.deepEqual(await page.locator('[data-permission] dd').allTextContents(), [
        '本次报告允许', '本次报告不允许', '本次报告不允许', '本次报告不允许',
      ]);
      const details = page.getByText('技术详情', { exact: true });
      await tabTo(details);
      await page.keyboard.press('Enter');
      const { actor, principal } = await f.environment!.writer.me();
      const report = await page.locator('details[open]').innerText();
      assert(report.includes(actor) && report.includes(principal));
      assert.equal(await page.locator('form, [data-csrf], button').count(), 0);
    };
    await check();
    await captureDeskSurface(page, 'fe-admin-environment-390', 390);
    await captureDeskSurface(page, 'fe-admin-environment-1440');

    c.selectSpaces([shared.id, restricted.id]);
    await useDeskCookie(context, f.tokens.reader);
    assert.equal((await page.goto(f.origin + path))?.status(), 200);
    await page.getByRole('heading', { name: '选择空间' }).waitFor();
    assert.equal(await page.title(), title);
    assert.equal(await page.getByRole('link', { name: '首页', exact: true }).getAttribute('href'), '/');
    assert.equal(await page.getByRole('link', { name: restricted.title, exact: true }).getAttribute('href'), f.urls.restricted);
    assert.equal(await page.getByText(f.values.secretTitle, { exact: true }).count(), 0);
    await captureDeskSurface(page, 'fe-member-chooser-1440');
    await captureDeskSurface(page, 'fe-member-chooser-390', 390);
    await follow(page.getByRole('link', { name: restricted.title, exact: true }), f.urls.restricted, 200);
    await page.getByText(f.values.secretTitle, { exact: true }).waitFor();

    await useDeskCookie(context, f.tokens.reviewer);
    assert.equal((await page.goto(f.origin + path))?.status(), 200);
    assert.equal(await page.getByRole('link', { name: restricted.title, exact: true }).getAttribute('href'), `${f.urls.restricted}/environment`);
    await captureDeskSurface(page, 'fe-admin-chooser-390', 390);
    await captureDeskSurface(page, 'fe-admin-chooser-1440');
    await follow(page.getByRole('link', { name: shared.title, exact: true }), env, 200);
    await check();
    assert.deepEqual(f.writeCalls, []);
    assert.deepEqual(f.entry!.lifecycleWrites, []);
    assert.deepEqual(f.byteCalls, []);
    e.assertReadOnly();
  } finally {
    try { await context.close(); } finally { await browser.close(); }
  }
});

test('FE W.entry: protected chooser history reauthorizes', { timeout: 35_000 }, async (t) => {
  const f = await deskLoopback(t, { entry: true, rename: true });
  const c = f.entry!;
  const { shared, restricted } = f.spaces;
  c.selectSpaces([shared.id, restricted.id]);
  const current = f.origin + path;
  const publicPage = `${current}?not-entry=1`;
  const e = await evidencePage(t, f.origin, true);
  const { browser, context, page, traffic } = e;
  try {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Page.enable');
    const restoreMisses: string[] = [];
    cdp.on('Page.backForwardCacheNotUsed', ({ notRestoredExplanations }) => {
      restoreMisses.push(...notRestoredExplanations.map(({ reason }) => reason));
    });
    e.expectedHttpErrors.add(publicPage);
    e.expectedHttpErrors.add(current);
    const prefix = 'Desk entry native restore ';
    type Sample = { phase: string; origin: number; title: string; privateText: string; persistedHide: boolean;
      foreground: boolean; concealed: boolean; focusable: boolean };
    const samples: Sample[] = [];
    page.on('console', (message) => {
      const line = message.text();
      if (line.startsWith(prefix)) samples.push(JSON.parse(line.slice(prefix.length)) as Sample);
    });
    await context.addInitScript(({ path, prefix }) => {
      if (location.pathname !== path || location.search) return;
      let persistedHide = false;
      let sample: ((phase: string) => void) | undefined;
      addEventListener('pagehide', (event) => { if (event.isTrusted) persistedHide = event.persisted; });
      addEventListener('pageshow', (event) => {
        if (!event.isTrusted || !event.persisted) return;
        const shell = document.querySelector<HTMLElement>('#protected-surface');
        if (!shell) return;
        const rows = [...shell.querySelectorAll<HTMLElement>('main li')];
        const controls = [...shell.querySelectorAll<HTMLElement>('a, [tabindex]')];
        sample = (phase) => {
          const contained = shell.contains(document.activeElement);
          const focusable = controls.some((el) => { el.focus(); return document.activeElement === el; });
          console.debug(prefix + JSON.stringify({ phase, origin: performance.timeOrigin, title: document.title, persistedHide,
            privateText: rows.map((el) => el.textContent).join('|'), foreground: document.visibilityState === 'visible',
            concealed: shell.hidden && shell.inert && getComputedStyle(shell).display === 'none' && rows.length === 2 &&
              rows.every((el) => !el.checkVisibility() && el.closest('[inert]') === shell) &&
              controls.length > 0 && controls.every((el) => el.getClientRects().length === 0 && el.closest('[inert]') === shell),
            focusable: contained || focusable }));
        };
        sample('entry');
        const timer = setInterval(() => sample?.('held'), 50);
        const changes = new MutationObserver(() => sample?.('cloak-changed'));
        changes.observe(shell, { attributes: true, attributeFilter: ['hidden', 'inert'] });
        addEventListener('pagehide', () => { clearInterval(timer); changes.disconnect(); }, { once: true });
      }, { capture: true });
      addEventListener('DOMContentLoaded', () => {
        addEventListener('pageshow', (event) => { if (event.isTrusted && event.persisted) sample?.('exit'); });
      }, { once: true });
    }, { path, prefix });

    async function restore(direction: 'Back' | 'Forward', original: number, firstName: string, change: () => void | Promise<void>) {
      restoreMisses.length = 0;
      samples.length = 0;
      const offset = f.requests.length;
      const start = traffic.length;
      const hold = f.pauseRead(shared.id, (r) => r.path === path && r.kind === 'navigation');
      const options = { waitUntil: 'commit' as const, timeout: 6500 };
      const fresh = page.waitForResponse((r) => r.url() === current && r.request().isNavigationRequest(), { timeout: 6500 });
      const history = direction === 'Back' ? page.goBack(options) : page.goForward(options);
      void history.catch(() => {});
      void fresh.catch(() => {});
      const heldCount = () => samples.filter(({ phase }) => phase === 'held').length;
      async function sampleWhileHeld(required: number) {
        for (let i = 0; i < 70 && heldCount() < required; i++) await delay(40);
        assert(heldCount() >= required, JSON.stringify({ direction, samples, restoreMisses }));
        assert.deepEqual(samples.slice(0, 2).map(({ phase }) => phase), ['entry', 'exit']);
        for (const { phase, ...sample } of samples) {
          assert(['entry', 'exit', 'held'].includes(phase));
          assert.deepEqual(sample, { origin: original, title, privateText: `${firstName}|${restricted.title}`,
            persistedHide: true, foreground: true, concealed: true, focusable: false }, phase);
        }
        assert.deepEqual(traffic.slice(start), [['GET', current]]);
        const held = f.requests.slice(offset);
        assert.deepEqual(held.map(({ method, path, kind, status }) => [method, path, kind, status]), [['GET', path, 'navigation', undefined]]);
        assert.equal(held[0]?.environmentSettings, undefined, 'hold is before name acquisition');
      }
      try {
        await Promise.race([hold.entered, fresh.then(() => assert.fail('replacement navigation escaped the hold')),
          delay(5800, undefined, { ref: false }).then(() => assert.fail('native restore did not issue a replacement GET'))]);
        await sampleWhileHeld(3);
        await change();
        await sampleWhileHeld(heldCount() + 1);
      } finally {
        hold.release();
        await Promise.allSettled([history, fresh]);
      }
      const response = await fresh;
      await page.waitForLoadState('load');
      assert.notEqual(await page.evaluate(() => performance.timeOrigin), original);
      t.diagnostic(`trusted native ${direction}: one held replacement GET, ${samples.map(({ phase }) => phase).join(', ')} samples, ${response.status()} in a new document`);
      return response;
    }

    await useDeskCookie(context, f.tokens.reader);
    assert.equal((await page.goto(current))?.status(), 200);
    await tabTo(page.getByRole('link', { name: shared.title, exact: true }));
    const original = await page.evaluate(() => performance.timeOrigin);
    assert.equal((await page.goto(publicPage))?.status(), 404);
    const newName = '首次入口历史：最新授权名称';
    const back = await restore('Back', original, shared.title, async () => {
      const settings = f.settings!;
      const row = await settings.read(shared.id, f.tokens.reader);
      assert(row.kind === 'present');
      assert.equal((await settings.edit(shared.id, row.value, {
        schemaVersion: 1, template: row.value.template, displayName: newName,
      })).kind, 'edited');
    });
    assert.equal(back.status(), 200);
    assert(!(await back.text()).includes(shared.title));
    await page.getByRole('link', { name: newName, exact: true }).waitFor();
    await captureDeskSurface(page, 'fe-entry-history-back-fresh');

    // A successful same-origin document precedes the chooser in this history pair.
    const spaceUrl = f.origin + f.urls.restricted;
    await follow(page.getByRole('link', { name: restricted.title, exact: true }), f.urls.restricted, 200);
    assert.equal((await page.goto(current))?.status(), 200);
    await page.getByRole('heading', { name: '选择空间' }).click();
    await tabTo(page.getByRole('link', { name: newName, exact: true }));
    const forwardOrigin = await page.evaluate(() => performance.timeOrigin);
    const spaceResponse = page.waitForResponse((r) => r.url() === spaceUrl && r.request().isNavigationRequest());
    const [, prior] = await Promise.all([page.goBack(), spaceResponse]);
    assert.equal(prior.status(), 200);
    await page.waitForLoadState('load');
    const forward = await restore('Forward', forwardOrigin, newName, () => c.eligibilityTime(20));
    assert.equal(forward.status(), 403);
    const blocked = await f.get(path, f.entry!.uninvitedToken);
    assert.equal(await forward.text(), await blocked.text());
    await page.getByRole('heading', { name: denied }).waitFor();
    assert.equal(await page.locator('#protected-surface, nav').count(), 0);
    await captureDeskSurface(page, 'fe-entry-history-forward-denied');
    assert(await f.auth.authenticate(f.tokens.reader));
    e.assertReadOnly();
  } finally {
    try { await context.close(); } finally { await browser.close(); }
  }
});
