import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { compileAccess } from '@vercel/board/access';
import type { Locator } from 'playwright';
import { captureDeskSurface, deskLoopback, launchDeskEvidenceBrowser, useDeskCookie } from '../support/desk-loopback.js';

const environment = '环境自检（本地）';

async function tabTo(target: Locator) {
  await target.waitFor();
  for (let i = 0; i < 30; i++) {
    if (await target.evaluate((el) => document.activeElement === el)) return;
    await target.page().keyboard.press('Tab');
  }
  assert.fail('Tab did not reach the native control');
}

test('W.environment: keyboard entry, exact SDK handoff and trusted held history with fresh rename and retirement',
  { timeout: 35_000 }, async (t) => {
    const f = await deskLoopback(t, { environment: 'exact-override', rename: true });
    const { shared, restricted } = f.spaces;
    const path = `${f.urls.shared}/environment`;
    const current = f.origin + path;
    const title = `${environment} · Board Desk`;
    const permissions = ['read', 'post', 'label', 'manage'] as const;
    const { writer } = f.environment!;
    const [me, explanation] = await Promise.all([writer.me(), writer.explain(shared.id)]);
    assert.equal(explanation.channel, shared.id);
    const expected = permissions.map((key) => explanation.can.includes(key));
    assert.deepEqual(expected, [true, false, false, false]);
    const compiled = compileAccess(me.can);
    assert.deepEqual(permissions.map((key) => compiled.can(key, shared.id)), expected);
    const generic = await (await f.get('/absent', f.tokens.reviewer)).text();
    const browser = await launchDeskEvidenceBrowser(t, true);
    try {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', reducedMotion: 'reduce' });
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(4000);
        const prefix = 'Desk environment native restore ';
        type Sample = { phase: string; origin: number; title: string; persistedHide: boolean; foreground: boolean; concealed: boolean; focusable: boolean };
        const samples: Sample[] = [];
        const traffic: [string, string][] = [];
        const errors: string[] = [];
        const denialLogs: string[] = [];
        page.on('request', (request) => { traffic.push([request.method(), request.url()]); });
        page.on('pageerror', (error) => { errors.push(error.message); });
        page.on('console', (message) => {
          const line = message.text();
          if (line.startsWith(prefix)) samples.push(JSON.parse(line.slice(prefix.length)) as Sample);
          if (message.type() !== 'error') return;
          if (/^Failed to load resource: the server responded with a status of 404\b/u.test(line) && message.location().url === current)
            denialLogs.push(line);
          else errors.push(line);
        });
        await context.addInitScript(({ path, prefix }) => {
          if (location.pathname !== path) return;
          let persistedHide = false;
          let sample: ((phase: string) => void) | undefined;
          addEventListener('pagehide', (event) => { if (event.isTrusted) persistedHide = event.persisted; });
          addEventListener('pageshow', (event) => {
            if (!event.isTrusted || !event.persisted) return;
            const shell = document.querySelector<HTMLElement>('#protected-surface')!;
            const privateRows = [...shell.querySelectorAll<HTMLElement>('main header, main section')];
            const controls = [...shell.querySelectorAll<HTMLElement>('a, summary, [tabindex]')];
            sample = (phase) => {
              const contained = shell.contains(document.activeElement);
              const focusable = controls.some((el) => { el.focus(); return document.activeElement === el; });
              console.debug(prefix + JSON.stringify({ phase, origin: performance.timeOrigin, title: document.title, persistedHide,
                foreground: document.visibilityState === 'visible', concealed: shell.hidden && shell.inert &&
                  getComputedStyle(shell).display === 'none' && privateRows.length === 5 && controls.length > 0 &&
                  privateRows.every((el) => !el.checkVisibility() && el.closest('[inert]') === shell) &&
                  controls.every((el) => el.getClientRects().length === 0 && el.closest('[inert]') === shell),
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

        async function follow(link: Locator, target: string) {
          assert.equal(await link.getAttribute('href'), target);
          await tabTo(link);
          const [response] = await Promise.all([
            page.waitForResponse((r) => r.url() === f.origin + target && r.request().isNavigationRequest()),
            page.waitForEvent('framenavigated', (frame) => frame === page.mainFrame() && frame.url() === f.origin + target),
            page.keyboard.press('Enter'),
          ]);
          assert.equal(response.status(), 200);
          assert.equal(response.request().method(), 'GET');
          await page.waitForLoadState('load');
          return response;
        }
        const entry = page.getByRole('link', { name: environment, exact: true });
        await useDeskCookie(context, f.tokens.reader);
        assert.equal((await page.goto(f.origin + f.urls.shared))?.status(), 200);
        assert.equal(await entry.count(), 0);
        const memberFailure = await page.goto(current);
        assert.equal(memberFailure?.status(), 404);
        assert.equal(await memberFailure?.text(), generic);
        await page.getByRole('heading', { name: '找不到这个页面' }).waitFor();

        await useDeskCookie(context, f.tokens.reviewer);
        assert.equal((await page.goto(f.origin + f.urls.shared))?.status(), 200);
        assert.equal(await page.title(), '空间看板 · Board Desk');
        assert.equal(await entry.locator('xpath=ancestor::*[@id="protected-surface"]').count(), 1);
        await follow(entry, path);
        assert.equal(await page.title(), title);
        await page.getByRole('heading', { name: environment }).waitFor();
        assert.deepEqual(await page.locator('[data-permission] dd').allTextContents(),
          expected.map((can) => can ? '本次报告允许' : '本次报告不允许'));
        const read = page.getByRole('region', { name: '读取观察' });
        assert.match(await read.innerText(), /已完成此空间的 Board 读取[\s\S]*Desk 管理员/u);
        const technical = page.getByText('技术详情', { exact: true });
        await tabTo(technical);
        await page.keyboard.press('Enter');
        const facts = await page.locator('details[open]').innerText();
        for (const value of [me.actor, me.principal, me.profile ?? '未设置']) assert(facts.includes(value));
        const handoff = page.getByRole('region', { name: '交给部署维护者' });
        assert.match(await handoff.innerText(), /此页不会修改权限[\s\S]*仅为空间 work 保留现有读取并补上 post、label/u);
        assert.equal(await handoff.locator('.invite-command').evaluate((p) => getComputedStyle(p).userSelect), 'text');
        assert(!((await page.locator('main').innerText()).includes(restricted.title)));
        assert.equal(await page.locator('form, button, [data-csrf]').count(), 0);
        await captureDeskSurface(page, 'a3-environment-desktop');
        await captureDeskSurface(page, 'a3-environment-390', 390);

        const retry = page.getByRole('link', { name: '重新读取', exact: true });
        const readbacks = f.requests.filter((r) => r.path === path && r.environmentMe === 1).length;
        const reread = await follow(retry, path);
        await page.setViewportSize({ width: 1440, height: 900 });
        assert.equal(reread.request().url(), current);
        assert.equal(f.requests.filter((r) => r.path === path && r.environmentMe === 1).length, readbacks + 1);
        const original = await page.evaluate(() => performance.timeOrigin);
        await tabTo(retry);
        await follow(page.getByRole('link', { name: '返回此空间' }), f.urls.shared);

        async function restore(direction: 'Back' | 'Forward', timeOrigin: number, retire = false) {
          samples.length = 0;
          const offset = f.requests.length;
          const start = traffic.length;
          const hold = f.pauseRead(shared.id, (r) => r.path === path);
          const fresh = page.waitForResponse((r) => r.url() === current && r.request().isNavigationRequest(), { timeout: 6500 });
          const navigation = { waitUntil: 'commit' as const, timeout: 6500 };
          const history = direction === 'Back' ? page.goBack(navigation) : page.goForward(navigation);
          void history.catch(() => {});
          void fresh.catch(() => {});
          async function sampleWhileHeld(required: number) {
            for (let i = 0; i < 70 && samples.filter((s) => s.phase === 'held').length < required; i++) await delay(40);
            assert(samples.filter((s) => s.phase === 'held').length >= required, JSON.stringify(samples));
            assert.deepEqual(samples.slice(0, 2).map(({ phase }) => phase), ['entry', 'exit']);
            for (const { phase, ...sample } of samples) {
              assert(['entry', 'exit', 'held'].includes(phase));
              assert.deepEqual(sample, { origin: timeOrigin, title, persistedHide: true, foreground: true, concealed: true, focusable: false }, phase);
            }
          }
          try {
            await Promise.race([hold.entered, fresh.then(() => assert.fail('replacement GET escaped the hold')),
              delay(5800, undefined, { ref: false }).then(() => assert.fail('no replacement GET reached the held Board read'))]);
            await sampleWhileHeld(3);
            assert.deepEqual(traffic.slice(start), [['GET', current]]);
            const held = f.requests.slice(offset);
            assert.deepEqual(held.map(({ method, path, kind }) => [method, path, kind]), [['GET', path, 'navigation']]);
            assert.equal(held[0]?.status, undefined);
            if (retire) f.withdrawDelivery();
            else {
              const row = await f.settings!.read(shared.id, f.tokens.reviewer);
              assert(row.kind === 'present');
              assert.equal((await f.settings!.edit(shared.id, row.value, {
                schemaVersion: 1, template: row.value.template, displayName: '自检历史：最新授权名称',
              })).kind, 'edited');
            }
            const more = samples.filter((s) => s.phase === 'held').length + 1;
            await sampleWhileHeld(more);
          } finally {
            hold.release();
            await Promise.allSettled([history, fresh]);
          }
          const response = await fresh;
          t.diagnostic(`trusted persisted ${direction}, one held navigation GET; ${samples.map(({ phase }) => phase).join(', ')}; old document hidden, inert and unfocusable; replacement ${response.status()}`);
          return response;
        }

        const refreshed = await restore('Back', original);
        assert.equal(refreshed.status(), 200);
        assert(!(await refreshed.text()).includes(shared.title));
        await page.getByText('自检历史：最新授权名称', { exact: true }).waitFor();
        assert.notEqual(await page.evaluate(() => performance.timeOrigin), original);
        await captureDeskSurface(page, 'a3-environment-history-back-fresh');

        assert.equal((await page.goto(f.origin + f.urls.shared))?.status(), 200);
        await follow(entry, path);
        const forwardOrigin = await page.evaluate(() => performance.timeOrigin);
        await tabTo(retry);
        const prior = page.waitForResponse((r) => r.url() === f.origin + f.urls.shared && r.request().isNavigationRequest());
        const [, backToSpace] = await Promise.all([page.goBack(), prior]);
        assert.equal(backToSpace.status(), 200);
        await entry.waitFor();
        await page.waitForLoadState('load');
        const denied = await restore('Forward', forwardOrigin, true);
        assert.equal(denied.status(), 404);
        assert.equal(await denied.text(), generic);
        await page.getByRole('heading', { name: '找不到这个页面' }).waitFor();
        assert.equal(await page.locator('#protected-surface, [data-permission]').count(), 0);
        await captureDeskSurface(page, 'a3-environment-history-forward-denied');
        assert(traffic.every(([method, url]) => method === 'GET' && new URL(url).origin === f.origin));
        assert.deepEqual(errors, []);
        assert(denialLogs.length <= 2);
        assert.deepEqual(f.writeCalls, []);
        assert.deepEqual(f.byteCalls, []);
        t.diagnostic(`member denial and retired registration both generic 404; ${denialLogs.length} expected Chromium HTTP 404 console messages, no other errors or external requests`);
      } finally { await context.close(); }
    } finally { await browser.close(); }
  });
