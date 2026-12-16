import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { BoardError } from '@vercel/board';
import type { Page } from 'playwright';
import { captureDeskSurface, deskLoopback, fillCreate, launchDeskEvidenceBrowser, openPausedDeskPage, useDeskCookie } from '../support/desk-loopback.js';

async function bounded<T>(label: string, promise: Promise<T>) {
  return Promise.race([promise, once(AbortSignal.timeout(5000), 'abort').then(() => assert.fail(label))]);
}

async function applied(page: Page, previous?: string) {
  const except = previous ? `:not([data-observed-at="${previous}"])` : '';
  const last = page.locator(`#home-surface[data-state=ready]:has(#content:not([aria-busy])) #home-last[data-observed-at]${except}`);
  await last.waitFor();
  return (await last.getAttribute('data-observed-at'))!;
}

async function scheduled(page: Page, delay: number, status = 200) {
  const url = page.url();
  const response = page.waitForResponse((r) => r.url() === url && r.request().method() === 'GET' && r.request().resourceType() === 'fetch');
  await page.clock.runFor(delay);
  const received = await response;
  assert.equal(received.status(), status);
  assert.equal(await received.finished(), null);
  return received;
}

type Card = readonly [href: string, title: string, label?: string];

async function projection(page: Page, expected: readonly Card[], inbox: readonly Card[] = []) {
  for (const [region, cards] of [['board', expected], ['inbox', inbox]] as const) {
    const links = await page.locator(`[aria-labelledby=${region}-title] .card`).evaluateAll((nodes) => nodes.map((node) => {
      const link = node.querySelector('a')!;
      return [link.getAttribute('href'), link.textContent, node.querySelector('.chip')?.textContent];
    }));
    assert.deepEqual(links.sort(), cards.map(([href, title, label = '待接单']) => [href, title, label]).sort());
    assert.equal(await page.locator(`#${region}-title .count`).innerText(), String(cards.length));
  }
  assert.equal(await page.locator('.lane.queue .count').innerText(), String(expected.length - inbox.length));
  assert.equal(await page.locator('.lane.blocked .count').innerText(), String(inbox.length));
  assert.equal(await page.locator('[download], .file-link').count(), 0);
}

const retryable = (page: Page, state: string) => page.locator(`#home-surface[data-state=${state}]:has(#content:not([aria-busy]))`);

test('W.realtime: serial signed Home read recovery', { timeout: 95_000 }, async (t) => {
  const browser = await launchDeskEvidenceBrowser(t);
  try {
    await t.test('[EV06.replay] R1 / R2 W.realtime: two signed views converge; genuine offline and online recovery without a reload', async (t) => {
      const f = await deskLoopback(t, { replay: true });
      const { first, removed, secret, create } = f.replay!;
      const waiting = await create('shared', '重读：需要回答的范围');
      const reason = '确认本轮交付范围';
      await f.sdk.tasks.block(waiting.id, reason, { kind: 'needs_input' });
      const inbox = [[waiting.href, waiting.title, '等你回答']] as const;
      const left = await openPausedDeskPage(browser, f.origin, f.tokens.reader);
      const right = await openPausedDeskPage(browser, f.origin, f.tokens.otherIssuer);
      try {
        for (const { page } of [left, right]) {
          assert.equal((await page.goto(f.origin))?.status(), 200);
          await applied(page);
          await projection(page, [[first.href, first.title], [removed.href, removed.title, '排队中'], ...inbox], inbox);
          assert.equal(await page.locator('.inbox .card .copy').innerText(), reason);
          assert.match(await page.locator('#content').innerText(), /排在「重读：移动端标题」之后/u);
          assert(!(await page.locator('#content').innerText()).includes(secret.title));
        }
        await f.sdk.edit(first.id, '移动端已修订');
        await f.sdk.reply(first.id, '这条是真实新增历史。');
        await f.sdk.delete(removed.id);
        const added = await create('shared', '重读：并发新增');
        const fixtureWrites = f.writeCalls.slice();
        for (const { page, requests } of [left, right]) {
          const previous = await applied(page);
          await page.clock.runFor(1999);
          assert.equal(requests.length, 1);
          await scheduled(page, 1);
          await applied(page, previous);
          await projection(page, [[first.href, '移动端已修订'], [added.href, added.title], ...inbox], inbox);
          assert.equal(await page.locator('.inbox .card .copy').innerText(), reason);
          assert.doesNotMatch(await page.locator('#content').innerText(), /待删除标题|不公开哨兵|排在「/u);
        }
        const { page, context, requests } = left;
        const previous = await applied(page);
        const online = Promise.withResolvers<boolean>();
        await page.exposeFunction('reportDeskOnline', online.resolve);
        await page.evaluate(() => addEventListener('online', (event) => {
          const report = Reflect.get(window, 'reportDeskOnline') as (trusted: boolean) => void;
          report(event.isTrusted);
        }, { once: true }));
        await context.setOffline(true);
        const failed = page.waitForEvent('requestfailed', (r) => r.resourceType() === 'fetch');
        await page.clock.runFor(2000);
        assert.match((await failed).failure()?.errorText ?? '', /ERR_INTERNET_DISCONNECTED/u);
        await retryable(page, 'unavailable').waitFor();
        assert.equal(await page.locator('#home-last').getAttribute('data-observed-at'), previous);
        assert.equal(await page.locator('#home-nav nav, #content .card, #home-filters').count(), 0);
        await captureDeskSurface(page, 'i3f-r2-offline');
        assert.deepEqual(f.writeCalls, fixtureWrites);
        await f.sdk.edit(first.id, '断网期间真实修改');
        const offlineFixtureWrites = f.writeCalls.slice();
        const expected = [[first.href, '断网期间真实修改'], [added.href, added.title], ...inbox] as const;
        const otherLast = await applied(right.page);
        await scheduled(right.page, 2000);
        await applied(right.page, otherLast);
        await projection(right.page, expected, inbox);
        await context.setOffline(false);
        assert.equal(await bounded('trusted online was not delivered', online.promise), true);
        await page.clock.runFor(999);
        assert.equal(requests.length, 3);
        await scheduled(page, 1);
        await applied(page, previous);
        await projection(page, expected, inbox);
        assert.deepEqual(requests.map(({ kind, document }) => [kind, document]), [
          ['document', 1], ['fetch', 1], ['fetch', 1], ['fetch', 1],
        ]);
        assert.deepEqual(left.errors.concat(right.errors), []);
        assert.equal(f.byteCalls.length, 0);
        assert.deepEqual(f.writeCalls, offlineFixtureWrites);
        t.diagnostic(`offline ERR_INTERNET_DISCONNECTED → trusted online → exact retry; ${JSON.stringify(requests)}`);
      } finally {
        await Promise.all([left.context.close(), right.context.close()]);
        await f.joinPages();
      }
    });

    await t.test('[EV06.replay] R3 / R4 W.realtime: closing-scan veto, real duplicates and same-Board cold rebuild', async (t) => {
      const f = await deskLoopback(t, { replay: true });
      const { first, removed, create } = f.replay!;
      const channel = f.spaces.shared.id;
      const h = await openPausedDeskPage(browser, f.origin, f.tokens.otherIssuer);
      const { page } = h;
      const gate = f.pauseAfterDetail(({ kind }) => kind === 'fetch', first.id);
      try {
        assert.equal((await page.goto(f.origin))?.status(), 200);
        const previous = await applied(page);
        const oldContext = await page.locator('#home-surface').getAttribute('data-context');
        const oldSummary = await f.sdk.threads({ channel });
        const crossing = page.waitForResponse((r) => r.request().resourceType() === 'fetch');
        void crossing.catch(() => {});
        await page.clock.runFor(2000);
        const request = await bounded('missing post-real-detail hold', gate.entered);
        assert.equal(request.polls.length, 1);
        const start = request.polls[0]?.query?.after;
        assert(start && start !== '0');
        await f.sdk.edit(first.id, '关闭扫描后的标题');
        await f.sdk.delete(removed.id);
        await f.sdk.reply(first.id, '关闭扫描后的历史');
        let duplicates = 0;
        f.setPollRewrite((page, trace) => {
          if (trace !== request || page.events.length < 2) return page;
          duplicates += 1;
          return { ...page, events: [...page.events].reverse().concat(page.events[0]!) };
        });
        gate.release();
        assert.equal((await crossing).status(), 503);
        await retryable(page, 'stale').waitFor();
        assert.equal(duplicates, 1);
        assert.equal(await page.locator('#home-last').getAttribute('data-observed-at'), previous);
        assert.equal(await page.locator('#content .card').count(), 0);
        assert(Number(request.polls[1]?.cursor) > Number(start));
        assert(request.polls.length <= 3);
        for (const { query } of request.polls) assert.deepEqual(query, { channel, after: query?.after, all: true, wait: 0 });
        f.setPollRewrite();
        await scheduled(page, 1000);
        const rebuiltFrom = await applied(page, previous);
        await projection(page, [[first.href, '关闭扫描后的标题']]);
        assert.notEqual(f.requests.at(-1)?.polls[0]?.query?.after, '0');
        const added = await create('shared', '冷读取时的新任务');
        await f.joinPages();
        f.rebuildReader();
        f.setSummaryReader(() => Promise.resolve(oldSummary));
        await scheduled(page, 2000, 503);
        await retryable(page, 'stale').waitFor();
        assert.equal(await page.locator('#home-last').innerText(), '尚未完成读取');
        assert.notEqual(await page.locator('#home-surface').getAttribute('data-context'), oldContext);
        const cold = f.requests.at(-1)!;
        assert.equal(cold.polls[0]?.query?.after, '0');
        assert(!cold.operations.some(({ kind }) => kind === 'tasks'));
        f.setSummaryReader((query) => f.sdk.threads(query));
        await scheduled(page, 1000);
        await applied(page, rebuiltFrom);
        await projection(page, [[first.href, '关闭扫描后的标题'], [added.href, added.title]]);
        const restored = f.requests.at(-1)!.operations.map(({ kind }) => kind);
        assert(restored.indexOf('summaries') >= 0 && restored.indexOf('summaries') < restored.indexOf('tasks'));
        assert.equal((await page.goto(f.origin + first.href))?.status(), 200);
        assert.deepEqual(await page.locator('.timeline li p').allTextContents(), [
          '关闭扫描后的标题', '重读：原有历史', '关闭扫描后的历史',
        ]);
        assert.deepEqual(h.errors, []);
        t.diagnostic(`warm after=${start}; crossed to ${request.polls[1]?.cursor}; cold after=0, no selection under lag`);
      } finally {
        gate.release();
        await h.context.close();
        await f.joinPages();
      }
    });

    await t.test('[EV06.replay] R5 W.realtime: accept native filter/mode navigation and cancel only the departing document', async (t) => {
      const f = await deskLoopback(t, { replay: true });
      const h = await openPausedDeskPage(browser, f.origin, f.tokens.reader);
      const { page, context } = h;
      const body = f.holdPage(({ kind, path }) => kind === 'fetch' && path === '/', 'body');
      const aborted = Promise.withResolvers<{ hidden: boolean; inert: boolean }>();
      await page.exposeFunction('reportNavigationAbort', aborted.resolve);
      await context.addInitScript(() => {
        const original = AbortController.prototype.abort;
        AbortController.prototype.abort = function (...args: Parameters<AbortController['abort']>) {
          const shell = document.querySelector<HTMLElement>('#home-surface');
          const report = Reflect.get(window, 'reportNavigationAbort') as (fact: { hidden: boolean; inert: boolean }) => void;
          if (shell) report({ hidden: shell.hidden, inert: shell.inert });
          return Reflect.apply(original, this, args);
        };
      });
      try {
        await page.goto(f.origin);
        await applied(page);
        const before = await page.evaluate(() => history.length);
        const first = f.replay!.first;
        const historyLink = page.getByRole('link', { name: '列表', exact: true });
        const headers = page.waitForResponse((r) => r.request().resourceType() === 'fetch');
        await page.clock.runFor(2000);
        await bounded('held old Home body', body.entered);
        assert.equal((await headers).status(), 200);
        const canceled = page.waitForEvent('requestfailed', (r) => r.resourceType() === 'fetch');
        await historyLink.click();
        assert.deepEqual(await bounded('cloak sample taken at abort', aborted.promise), { hidden: true, inert: true });
        assert.match((await canceled).failure()?.errorText ?? '', /ERR_ABORTED/u);
        await page.waitForURL(f.origin + '/?view=list');
        const last = await applied(page);
        assert.equal(await page.evaluate(() => history.length), before + 1);
        assert.equal(await page.getByRole('navigation').count(), 1);
        assert.equal(await page.locator('.inbox .count').innerText(), '0');
        assert.equal(await page.locator('a[aria-current=page]', { hasText: '列表' }).count(), 1);
        assert.deepEqual((await page.locator('[aria-labelledby=board-title] .card > a').evaluateAll((links) =>
          links.map((link) => link.getAttribute('href')))).sort(), [first.href, f.replay!.removed.href].sort());
        body.release();
        await f.joinPages();
        const space = page.getByRole('combobox', { name: '空间' });
        const oldSpace = await space.elementHandle();
        const stableState = await page.getByRole('combobox', { name: '状态' }).elementHandle();
        assert(oldSpace && stableState);
        assert.equal(await space.getByRole('option', { name: f.spaces.empty.title }).count(), 1);
        await space.focus();
        f.setOperationFault(({ kind, channel, cursor }) => {
          if (kind === 'summaries' && channel === f.spaces.empty.id && cursor === undefined)
            throw new BoardError('denied', 'fixture omitted initial unselected space', 403);
        });
        await page.clock.runFor(1999);
        assert.equal(h.requests.filter(({ kind }) => kind === 'fetch').length, 1);
        await scheduled(page, 1);
        await applied(page, last);
        assert.deepEqual(h.requests.map(({ path, kind, document }) => [path, kind, document]), [
          ['/', 'document', 1], ['/', 'fetch', 1], ['/?view=list', 'document', 2], ['/?view=list', 'fetch', 2],
        ]);
        assert.equal(await oldSpace.evaluate((node) => node.isConnected), false);
        assert.equal(await stableState.evaluate((node) => node.isConnected), true);
        assert.equal(await space.evaluate((node) => node === document.activeElement), true);
        assert.equal(await space.getByRole('option', { name: f.spaces.empty.title }).count(), 0);
        await space.selectOption(f.spaces.shared.id);
        await page.waitForURL(f.origin + '/?view=list&space=work');
        await applied(page);
        await page.goBack();
        await applied(page);
        assert.equal(await space.inputValue(), '');
        await page.goForward();
        await applied(page);
        assert.equal(await space.inputValue(), f.spaces.shared.id);
        assert.equal(await page.locator(`[aria-labelledby=board-title] a[href="${first.href}"]`).count(), 1);
        assert.equal(h.requests.filter(({ kind }) => kind === 'fetch').length, 2);
        const path = page.url();
        const newTab = context.waitForEvent('page');
        await page.getByRole('link', { name: '看板', exact: true }).click({ modifiers: ['Control'] });
        const other = await newTab;
        try { await other.waitForURL(f.origin + '/?space=work'); } finally { await other.close(); }
        assert.equal(page.url(), path);
        assert.equal(await space.isVisible(), true);
        assert.deepEqual(h.errors, []);
        t.diagnostic(`body held across native mode navigation; ${JSON.stringify(h.requests)}`);
      } finally {
        body.release();
        await h.context.close();
        await f.joinPages();
      }
    });
  } finally { await browser.close(); }
});

test('LC6a W.realtime: independent live Home and create owners', { timeout: 55_000 }, async (t) => {
  const browser = await launchDeskEvidenceBrowser(t);
  try {
    await t.test('read-only Home keeps projecting after create is restored', async (t) => {
      const f = await deskLoopback(t, { commands: 'local-compose', create: true });
      f.revokeCreate();
      const h = await openPausedDeskPage(browser, f.origin, f.tokens.reader, f.commands!.paths);
      const { page } = h;
      try {
        const initial = await page.goto(f.origin);
        assert.equal(initial?.status(), 200);
        const csp = initial!.headers()['content-security-policy'];
        assert(csp);
        const authority = page.locator('form,[data-csrf],#create-options,[data-desk-command]');
        assert.equal(await authority.count(), 0);
        assert(await page.locator(`#content a[href="${f.commands!.other.path}"]`).isVisible());
        let previous = await applied(page);
        f.restoreCreate();
        for (const title of ['创建权限恢复后仍可读取', '只读文档继续按时读取']) {
          const added = await f.commands!.seed('shared', title);
          const seededWrites = f.writeCalls.length;
          const successor = await scheduled(page, 2000);
          const rendered = await successor.text();
          assert.notEqual(successor.headers()['content-security-policy'], csp);
          assert.match(rendered, /<form id="desk-create"[^>]*data-csrf=/u);
          assert.match(rendered, /<script data-desk-command="v1">/u);
          previous = await applied(page, previous);
          assert(await page.locator(`#content a[href="${added.path}"]`).isVisible());
          assert.equal(await authority.count(), 0);
          assert.deepEqual(f.writeCalls.slice(seededWrites), []);
        }
        const nav = page.locator('#home-nav a[href="/"]');
        await nav.focus();
        assert(await nav.evaluate((link) => document.activeElement === link && !link.closest('[inert]')));
        assert.deepEqual(h.requests.map(({ method, path, kind, document }) => [method, path, kind, document]), [
          ['GET', '/', 'document', 1], ['GET', '/', 'fetch', 1], ['GET', '/', 'fetch', 1],
        ]);
        assert.deepEqual(h.errors, []);
      } finally { await h.context.close(); await f.joinPages(); await f.joinCommands(); }
    });
    for (const outcome of ['unchanged', 'prepare POST first', 'selected need lost', 'depart'] as const) await t.test(outcome, async (t) => {
      const f = await deskLoopback(t, { commands: 'local-compose', create: true });
      const { root, other, restricted, denied, createPaths } = f.commands!;
      const path = createPaths!.shared;
      const h = await openPausedDeskPage(browser, f.origin, f.tokens.reviewer, f.commands!.paths);
      const { page } = h;
      const needs = [root.id, restricted.id, other.id];
      const value = '  原始意图🙂\n不会被后台列表替换  ';
      const home = f.holdPage((r) => r.method === 'GET' && r.path === '/' && r.kind === 'fetch', 'headers');
      const command = f.holdPage((r) => r.method === 'POST' && r.path === path && r.command?.phase === 'prepare', 'headers');
      try {
        assert.equal((await page.goto(f.origin))?.status(), 200);
        const previous = await applied(page);
        const form = await fillCreate(page, f.spaces.shared.id, value, needs);
        const context = await page.locator('#home-surface').getAttribute('data-context');
        const originalGrant = await form.locator('[name="target"] option:checked').getAttribute('data-context');
        const draft = form.locator('#draft');
        const draftNode = (await draft.elementHandle())!;
        await form.locator('[name="noSync"]').uncheck();
        const submit = form.getByRole('button', { name: '创建请求' });
        await draft.press('Control+Home');
        await draft.press('Shift+ArrowRight');
        await submit.press('Enter');
        await draft.focus();
        assert.deepEqual(await draftNode.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd]), [0, 1]);
        const old = await bounded('create prepare not emitted', command.entered);
        assert.equal(old.wire.status, 200);
        const prepared = JSON.parse(old.wire.bytes.toString());
        assert.deepEqual([prepared.phase, prepared.flight, prepared.result.kind], ['prepare', old.request.command!.flight, 'prepared']);
        assert.equal(await submit.isEnabled(), false);
        assert.deepEqual(f.writeCalls, []);
        if (outcome === 'selected need lost') await f.sdk.tasks.cancel(restricted.id, '真实取消前置请求');
        const option = await f.commands!.seed('shared', '独立新增选项和卡片');
        const phaseWrites = f.writeCalls.length;
        await page.clock.runFor(2000);
        const next = await bounded('Home GET not emitted independently', home.entered);
        assert.notEqual(next.request.id, old.request.id);
        assert.equal(next.wire.status, 200);
        assert.equal(old.request.forwarding, 'started');
        assert.equal(next.request.forwarding, 'started');
        assert.deepEqual(h.requests.filter(({ kind }) => kind === 'fetch').map(({ method, path, document }) =>
          [method, path, document]), [['POST', path, 1], ['GET', '/', 1]]);
        if (outcome === 'depart') {
          // Actual read navigation disposes both owners while both responses are still held.
          const href = f.urls.shared;
          const leaving = page.waitForResponse((r) => r.url() === f.origin + href && r.request().isNavigationRequest());
          await page.locator(`#home-nav a[href="${href}"]`).press('Enter');
          assert.equal((await leaving).status(), 200);
          command.release();
          home.release();
          await f.joinPages();
          await page.clock.runFor(30_000);
          assert.deepEqual(h.requests.slice(1).map(({ method, path, document }) =>
            [method, path, document]), [['POST', path, 1], ['GET', '/', 1], ['GET', href, 2]]);
          assert.equal(await page.locator('#desk-create').count(), 0);
          assert.deepEqual(f.writeCalls.slice(phaseWrites), []);
        } else {
          const postFirst = outcome === 'prepare POST first';
          if (postFirst) {
            command.release();
            await form.getByText('已确认创建请求。').waitFor();
            assert.equal(next.request.forwarding, 'started', 'POST delivery did not settle the held GET');
            assert.equal(await page.locator(`#content a[href="${option.path}"]`).count(), 0);
            assert.deepEqual(h.requests.flatMap(({ command }) => command ? [[command.phase, command.submissionId]] : []),
              [['prepare', undefined], ['send', prepared.submissionId]]);
          }
          home.release();
          await applied(page, previous);
          if (!postFirst) assert.equal(old.request.forwarding, 'started', 'GET delivery did not settle the POST');
          await page.locator(`#content a[href="${option.path}"]`).waitFor();
          assert.deepEqual(await draftNode.evaluate((el: HTMLTextAreaElement) => [
            el === document.getElementById('draft'), el.value, document.activeElement === el, el.selectionStart, el.selectionEnd,
          ]), [true, value, true, 0, 1]);
          assert.equal(await form.locator('[name="noSync"]').isChecked(), false);
          assert.equal(await form.locator('[name="target"]').inputValue(), f.spaces.shared.id);
          assert.equal(await form.locator('[name="target"] option:checked').getAttribute('data-context'), originalGrant);
          assert.equal(await page.locator('#home-surface').getAttribute('data-context'), context);
          assert.equal(await form.locator(`[name="need"] option[value="${option.id}"]`).count(), 1);
          assert.equal(await form.locator(`[name="need"] option[value="${denied.id}"]`).count(), 0);
          const order = form.locator('[name="order"] option');
          assert.deepEqual(await order.evaluateAll((nodes) => nodes.map((node) => (node as HTMLOptionElement).value)), needs);
          if (outcome !== 'selected need lost') {
            if (!postFirst) {
              command.release();
              await form.getByText('已确认创建请求。').waitFor();
            }
            const send = h.requests.find(({ command }) => command?.phase === 'send')!;
            assert.equal(send.command?.submissionId, prepared.submissionId);
            const record = await f.sdk.posted(prepared.submissionId);
            assert.deepEqual([record.channel, record.text, record.noSync, record.task?.needs], [f.spaces.shared.id, value, false, needs]);
            assert.deepEqual(f.writeCalls.slice(phaseWrites), ['createTask']);
            if (postFirst) {
              await scheduled(page, 2000);
              assert.deepEqual(h.requests.flatMap(({ command }) => command ? [[command.phase, command.submissionId]] : []),
                [['prepare', undefined], ['send', prepared.submissionId]]);
              assert.deepEqual(f.writeCalls.slice(phaseWrites), ['createTask']);
            }
          } else {
            assert.equal(await form.locator(`[name="need"] option[value="${restricted.id}"]`).count(), 0);
            assert.equal(await order.nth(1).textContent(), `不可用 · #${restricted.id}`);
            command.release();
            await f.joinPages();
            await scheduled(page, 2000);
            assert.equal(await submit.isEnabled(), false);
            assert.deepEqual(h.requests.flatMap(({ command }) => command ? [command.phase] : []), ['prepare']);
            assert.deepEqual(f.writeCalls.slice(phaseWrites), []);
            await captureDeskSurface(page, 'lc6a-selected-need-withdrawn', 390);
            await form.locator('[name="order"]').selectOption(restricted.id);
            await form.getByRole('button', { name: '移除前置请求' }).press('Enter');
            assert(await submit.isEnabled(), 'explicit correction, not silent removal or retargeting');
            await captureDeskSurface(page, 'lc6a-need-explicit-correction', 390);
          }
        }
        assert.deepEqual(h.errors, []);
        t.diagnostic(JSON.stringify({ browser: h.requests, phases: f.requests.filter(({ command }) => command).map(
          ({ path, command, commandOps }) => ({ path, command, commandOps })) }));
      } finally { home.release(); command.release(); await h.context.close(); await f.joinPages(); await f.joinCommands(); }
    });

    const rotations = [
      ['send', 'GET then POST'], ['send', 'POST then GET'],
      ['reconcile', 'GET then POST'], ['reconcile', 'POST then GET'],
    ] as const;
    for (const [phase, order] of rotations) await t.test(`same-subject rotation/${phase}/${order}`, async (t) => {
      const f = await deskLoopback(t, { commands: 'local-compose', create: true });
      const path = f.commands!.createPaths!.shared;
      const h = await openPausedDeskPage(browser, f.origin, f.tokens.reader, f.commands!.paths);
      const { page } = h;
      const get = f.holdPage((r) => r.method === 'GET' && r.path === '/' && r.kind === 'fetch', 'headers');
      const post = f.holdPage((r) => r.method === 'POST' && r.path === path && r.command?.phase === phase, 'headers');
      try {
        await page.goto(f.origin);
        const before = await applied(page);
        const oldContext = await page.locator('#home-surface').getAttribute('data-context');
        if (phase === 'reconcile')
          f.changeCommandFault(({ kind }) => { if (kind === 'create') throw new Error('one real effect with lost ACK'); });
        const form = await fillCreate(page, f.spaces.shared.id, '旧同一主体的草稿', [f.commands!.other.id]);
        const oldGrant = await form.locator('[name="target"] option:checked').getAttribute('data-context');
        await form.locator('[name="noSync"]').uncheck();
        await form.getByRole('button', { name: '创建请求' }).press('Enter');
        const check = form.getByRole('button', { name: '检查原提交' });
        if (phase === 'reconcile') {
          await form.getByText(/结果未确认/u).waitFor();
          await check.press('Enter');
        }
        const old = await bounded('old cookie command not emitted', post.entered);
        assert.equal(JSON.parse(old.wire.bytes.toString()).result.kind, 'confirmed');
        const originalId = h.requests.find(({ command }) => command?.phase === 'send')?.command?.submissionId;
        assert(originalId);
        assert.equal(old.request.command?.submissionId, originalId);
        const publication = f.currentPublication();
        const next = await f.auth.rotateSession(f.tokens.reader);
        assert(next);
        assert.equal(f.currentPublication(), publication);
        await useDeskCookie(h.context, next.token);
        await page.clock.runFor(2000);
        const replacement = await bounded('replacement cookie GET not emitted', get.entered);
        assert.notEqual(replacement.request.id, old.request.id);
        assert.equal(replacement.request.auth[0]?.token, next.token);
        if (order === 'POST then GET') {
          post.release();
          await form.getByText('已确认创建请求。').waitFor();
          assert.equal(replacement.request.forwarding, 'started');
        }
        get.release();
        await applied(page, before);
        const surface = page.locator('#home-surface');
        assert(await surface.isVisible());
        assert.equal(await surface.getAttribute('inert'), null);
        assert.notEqual(await surface.getAttribute('data-context'), oldContext);
        const target = form.locator('[name="target"]');
        assert.notEqual(await target.locator(`option[value="${f.spaces.shared.id}"]`).getAttribute('data-context'), oldGrant);
        assert.equal(await target.inputValue(), '');
        assert.equal(await form.locator('#draft').inputValue(), '');
        assert.equal(await form.locator('[name="order"] option').count(), 0);
        assert(await form.locator('[name="noSync"]').isChecked());
        assert.equal(await check.isEnabled(), false);
        const nav = page.locator('#home-nav a[href="/"]');
        await nav.focus();
        assert(await nav.evaluate((el) => el === document.activeElement));
        post.release();
        await f.joinPages();
        await scheduled(page, 2000);
        assert.equal(await form.getByText('已确认创建请求。').count(), 0);
        assert.deepEqual(h.requests.filter(({ method }) => method === 'GET').map(({ path, kind, document }) =>
          [path, kind, document]), [['/', 'document', 1], ['/', 'fetch', 1], ['/', 'fetch', 1]]);
        assert.deepEqual(h.requests.flatMap(({ command }) => command ? [command.phase] : []),
          phase === 'send' ? ['prepare', 'send'] : ['prepare', 'send', 'reconcile']);
        assert.deepEqual(f.writeCalls, ['createTask']);
        assert.deepEqual(h.errors, []);
        await captureDeskSurface(page, `lc6a-same-subject-${phase}-${order === 'GET then POST' ? 'get-first' : 'post-first'}`, 390);
        t.diagnostic(JSON.stringify(h.requests));
      } finally { get.release(); post.release(); await h.context.close(); await f.joinPages(); await f.joinCommands(); }
    });
  } finally { await browser.close(); }
});
