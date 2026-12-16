import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { Locator, Page } from 'playwright';
import type { SubjectId } from '../../src/server/config.js';
import { deskSessionCookie } from '../../src/server/desk-routes.js';
import { captureDeskSurface, deskLoopback, launchDeskEvidenceBrowser, useDeskCookie } from '../support/desk-loopback.js';

const members = '/members';
const removePath = '/members/remove';
const rolePath = '/members/set-role';
const reloadLabel = '重新读取成员名单';
const saved = '已移除。请重新读取成员名单。';
const roleSaved = '已更改 Desk 角色。请重新读取成员名单。';
const conflict = '成员名单已变化，请重新读取后确认。';
const unknown = '尚不能确认结果，请重新读取成员名单；不要重复提交。';
const profile = { members: true, entry: true, commands: 'local-compose', rename: true } as const;
type Fixture = Awaited<ReturnType<typeof deskLoopback>>;

type SignedPage = (token: string, ...allowedPosts: string[]) => Promise<Page>;
async function journey(t: TestContext, persisted: boolean, run: (f: Fixture, signed: SignedPage) => Promise<void>) {
  const f = await deskLoopback(t, profile);
  const browser = await launchDeskEvidenceBrowser(t, persisted);
  let unexpected = 0;
  try {
    await run(f, async (token, ...allowedPosts) => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', reducedMotion: 'reduce' });
      context.setDefaultTimeout(6000);
      context.on('request', request => {
        const url = new URL(request.url());
        if (url.origin !== f.origin || (request.method() !== 'GET' &&
            !(request.method() === 'POST' && allowedPosts.includes(url.pathname + url.search)))) unexpected++;
      });
      context.on('page', page => page.on('pageerror', () => { unexpected++; }));
      await useDeskCookie(context, token);
      return context.newPage();
    });
    assert.equal(unexpected, 0, 'only admitted local page traffic and no page errors');
  } finally {
    try { await browser.close(); } finally { await Promise.all([f.joinPages(), f.joinCommands()]); }
  }
}

async function identity(f: Fixture, token: string) {
  const current = await f.auth.authenticate(token);
  assert(current, 'seeded opaque session is current');
  return current.identity;
}

function row(page: Page, person: SubjectId) {
  const includes = (value: string) => page.getByText(JSON.stringify(value), { exact: true });
  return page.locator('#desk-members > li').filter({ has: includes(person.issuer) }).filter({ has: includes(person.subject) });
}

async function tabTo(target: Locator) {
  await target.waitFor();
  const page = target.page();
  for (let i = 0; i < 55; i++) {
    if (await target.evaluate(element => element === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  assert.fail('Tab did not reach the visible control');
}

async function go(page: Page, f: Fixture, path: string, status = 200) {
  const response = await page.goto(f.origin + path);
  assert(response);
  assert.equal(response.status(), status, path);
  assert.equal(page.url(), f.origin + path);
  return response;
}

async function followRoster(page: Page, f: Fixture, name: string) {
  const link = page.getByRole('link', { name, exact: true });
  assert.equal(await link.getAttribute('href'), members);
  await tabTo(link);
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url() === f.origin + members && r.request().isNavigationRequest()),
    page.waitForEvent('domcontentloaded'), page.keyboard.press('Enter'),
  ]);
  assert.equal(response.status(), 200);
  assert.equal(response.request().method(), 'GET');
  await page.getByRole('heading', { name: '成员与角色', level: 1, exact: true }).waitFor();
  return response;
}

async function readback(page: Page, f: Fixture, absent: SubjectId, present: SubjectId) {
  const response = await followRoster(page, f, reloadLabel);
  // Parse that navigation's bytes in an inert document, not the post-script live DOM.
  const counts = await page.evaluate(({ html, absent, present }) => {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const rows = [...doc.querySelectorAll('main li')].map(li => [...li.querySelectorAll('code')].map(el => el.textContent));
    return [absent, present].map(person => rows.filter(cells =>
      cells.includes(JSON.stringify(person.issuer)) && cells.includes(JSON.stringify(person.subject))).length);
  }, { html: await response.text(), absent, present });
  assert.deepEqual(counts, [0, 1], 'the fresh server-rendered roster, not a client deletion, contains the exact surviving tuple');
}

async function openRemoval(page: Page, person: SubjectId) {
  const opener = row(page, person).getByRole('button', { name: '移除', exact: true });
  await tabTo(opener);
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: '移除 Desk 成员', exact: true });
  await dialog.waitFor();
  assert(await dialog.evaluate(el => el instanceof HTMLDialogElement && el.matches(':modal') && el.contains(document.activeElement)));
  const text = await dialog.innerText();
  assert(text.includes(JSON.stringify(person.issuer)) && text.includes(JSON.stringify(person.subject)), 'confirm the exact person');
  assert(text.includes('不更改 Vercel 团队成员或 Board 权限'), 'explain which access is being removed');
  return { dialog, opener };
}

type Role = 'admin' | 'member';
const roleName = { admin: '管理员', member: '成员' } satisfies Record<Role, string>;

async function openRole(page: Page, person: SubjectId, role: Role) {
  const opener = row(page, person).getByRole('button', { name: `设为${roleName[role]}`, exact: true });
  await tabTo(opener);
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: '更改 Desk 角色', exact: true });
  await dialog.waitFor();
  assert(await dialog.evaluate(el => el instanceof HTMLDialogElement && el.matches(':modal') && el.contains(document.activeElement)));
  const text = await dialog.innerText();
  assert(text.includes(JSON.stringify(person.issuer)) && text.includes(JSON.stringify(person.subject)), 'confirm the exact person');
  assert(text.replaceAll('Vercel 团队成员', '').includes(roleName[role]), 'confirm the requested Desk role');
  assert(text.includes('Vercel 团队') && text.includes('Board 权限'), 'distinguish Desk role from team membership and Board permissions');
  assert(text.includes('重命名') && text.includes('不改变可进入的空间'), 'explain the settings capability without promising new space access');
  return { dialog, opener };
}

async function expectRosterRoles(page: Page, target: SubjectId, expected: Role, namesake: SubjectId) {
  assert(await page.getByText('Desk 没有独立的当前数据来源来确认 Vercel 团队角色或最近活动。', { exact: true }).isVisible());
  for (const [person, role] of [[target, expected], [namesake, 'member']] as const) {
    const member = row(page, person);
    assert.equal(await member.count(), 1, 'one admitted row per exact issuer and subject');
    const roleFields = member.locator('p').filter({ hasText: /^(?:Desk 角色|Vercel 团队角色|最近活动)：/u });
    assert.deepEqual(await roleFields.allInnerTexts(),
      [`Desk 角色：${roleName[role]}`, 'Vercel 团队角色：未确认', '最近活动：未确认']);
    for (const field of await roleFields.all()) assert(await field.isVisible(), 'each role and activity field is visible');
  }
}

async function roleReadback(page: Page, f: Fixture, target: SubjectId, expected: Role, namesake: SubjectId) {
  const response = await followRoster(page, f, reloadLabel);
  await expectRosterRoles(page, target, expected, namesake);
  return response;
}

async function confirm(dialog: Locator, name = '确认移除') {
  await tabTo(dialog.getByRole('button', { name, exact: true }));
  await dialog.page().keyboard.press('Enter');
}

async function settled(page: Page, message: string) {
  const notice = page.getByRole('status').filter({ hasText: message });
  await notice.waitFor();
  assert.equal(await notice.innerText(), message);
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(await page.locator('main button:enabled:visible').count(), 0, 'stale roster controls cannot submit again');
}

function posts(f: Fixture) { return f.requests.filter(r => r.method === 'POST' && r.path === removePath); }

test('RM W.members: administrator removes while existing member stays signed in', { timeout: 55_000 }, async t => {
  await journey(t, false, async (f, signed) => {
    const root = f.commands!.root;
    const admin = await signed(f.tokens.reviewer, removePath);
    const target = await signed(f.tokens.reader);
    const sibling = await signed(f.members!.survivorToken, root.path + '/replies');
    const actor = await identity(f, f.tokens.reviewer);
    const removed = await identity(f, f.tokens.reader);
    const survivor = await identity(f, f.members!.survivorToken);
    const generic = await (await f.get('/absent')).text();

    async function memberNavigation(path: string, status = 200) {
      const index = f.requests.length;
      const response = await go(target, f, path, status);
      const traces = f.requests.slice(index).filter(r => r.path === path && r.method === 'GET' && r.kind === 'navigation');
      const auth = traces[0]?.auth;
      assert(traces.length === 1 && auth?.length && auth.every(lookup => lookup.token === f.tokens.reader),
        'the route checked the same original member cookie');
      return response;
    }
    await memberNavigation('/');
    assert.equal(await target.getByRole('link', { name: '成员与角色' }).count(), 0);
    await memberNavigation(f.urls.shared);
    await target.getByRole('heading', { name: f.spaces.shared.title, exact: true, level: 1 }).waitFor();
    await memberNavigation(root.path);
    await target.getByRole('textbox', { name: '补充说明' }).waitFor();
    await go(sibling, f, root.path);
    const original = await sibling.evaluate(() => performance.timeOrigin);
    const text = '这条已发送的说明在另一位成员移除后核对，不要重发。';
    await sibling.getByRole('textbox', { name: '补充说明' }).fill(text);
    f.changeCommandFault(op => { if (op.kind === 'reply') throw new Error('reply acknowledgement not delivered'); });
    try {
      await sibling.getByRole('button', { name: '提交补充说明' }).press('Enter');
      await sibling.getByText('结果未确认。请检查原提交，不要重新发送。', { exact: true }).waitFor();
    } finally { f.changeCommandFault(); }
    const sends = f.requests.filter(r => r.command?.phase === 'send');
    const id = sends[0]?.command?.submissionId;
    assert(sends.length === 1 && id);
    const posted = await f.sdk.posted(id);
    assert.deepEqual([posted.re, posted.text], [root.id, text]);

    await admin.bringToFront();
    await go(admin, f, '/');
    const entry = admin.getByRole('link', { name: '成员与角色', exact: true });
    await entry.waitFor();
    const homeOrigin = await admin.evaluate(() => performance.timeOrigin);
    const stamp = await admin.locator('#home-last').getAttribute('data-observed-at');
    assert(stamp);
    const refresh = await admin.waitForResponse(r => r.url() === f.origin + '/' && r.request().resourceType() === 'fetch');
    assert.equal(refresh.status(), 200);
    await admin.waitForFunction(prior => {
      const next = document.getElementById('home-last')?.dataset.observedAt;
      return !!next && next !== prior;
    }, stamp);
    assert.equal(await admin.evaluate(() => performance.timeOrigin), homeOrigin, 'applied a fresh Home in the same document');
    await followRoster(admin, f, '成员与角色');
    await admin.getByText('本地验证：名单更改仅在当前运行期间有效，重启不保留。', { exact: true }).waitFor();
    assert.equal(await row(admin, actor).count(), 1);
    assert.equal(await row(admin, actor).getByRole('button').count(), 0);
    await captureDeskSurface(admin, 'rm-members-list');
    for (const action of ['escape', 'cancel'] as const) {
      const { dialog, opener } = await openRemoval(admin, removed);
      if (action === 'escape') await admin.keyboard.press('Escape');
      else {
        await tabTo(dialog.getByRole('button', { name: '取消', exact: true }));
        await admin.keyboard.press('Enter');
      }
      await dialog.waitFor({ state: 'hidden' });
      assert(await opener.evaluate(el => el === document.activeElement));
      assert.equal(posts(f).length, 0);
    }
    const { dialog } = await openRemoval(admin, removed);
    await captureDeskSurface(admin, 'rm-members-confirm');
    await confirm(dialog);
    await settled(admin, saved);
    assert.deepEqual(posts(f).map(r => r.status), [200]);
    await captureDeskSurface(admin, 'rm-members-removed');
    await readback(admin, f, removed, survivor);
    assert.equal(await row(admin, removed).count(), 0);
    assert.equal(await row(admin, survivor).count(), 1);

    await memberNavigation('/entry', 403);
    await target.getByRole('heading', { name: '当前无法进入此 Desk' }).waitFor();
    for (const path of [f.urls.shared, root.path])
      assert((await (await memberNavigation(path, 404)).text()) === generic, 'old space and detail links have only the generic denial');
    assert((await target.context().cookies(f.origin)).some(c => c.name === deskSessionCookie && c.value === f.tokens.reader),
      'original Desk cookie was not logged out');
    assert.deepEqual(await identity(f, f.tokens.reader), removed);
    await captureDeskSurface(target, 'rm-members-denied');

    await sibling.getByText('结果未确认。请检查原提交，不要重新发送。', { exact: true }).waitFor();
    assert.deepEqual(f.requests.flatMap(r => r.command ? [r.command.phase] : []), ['prepare', 'send']);
    const checkpoint = f.requests.length;
    const replyPath = root.path + '/replies';
    const [checked] = await Promise.all([
      sibling.waitForResponse(r => r.url() === f.origin + replyPath && r.request().method() === 'POST'),
      sibling.getByRole('button', { name: '检查原提交', exact: true }).press('Enter'),
    ]);
    assert.equal(checked.status(), 200);
    const checks = f.requests.slice(checkpoint).filter(r => r.path === replyPath && r.method === 'POST');
    const lookup = checks[0];
    assert(checks.length === 1 && lookup?.command?.phase === 'reconcile' && lookup.command.submissionId === id &&
      lookup.auth.length && lookup.auth.every(a => a.token === f.members!.survivorToken), 'the click checked the original cookie and ID');
    await sibling.getByText('已确认补充说明。', { exact: true }).waitFor();
    assert.equal(await sibling.evaluate(() => performance.timeOrigin), original);
    assert.deepEqual(f.requests.flatMap(r => r.command ? [[r.command.phase, r.command.submissionId]] : []),
      [['prepare', undefined], ['send', id], ['reconcile', id]]);
    await sibling.getByRole('link', { name: '重新读取工作记录' }).press('Enter');
    await sibling.locator('.timeline').getByText(text, { exact: true }).waitFor();
    assert.equal(await sibling.locator('.timeline').getByText(text, { exact: true }).count(), 1);
    assert.deepEqual(f.writeCalls, ['post'], 'only the original sibling reply wrote to Board');
  });
});

test('RM W.members: stale form and uncertain response require a fresh read', { timeout: 40_000 }, async t => {
  await journey(t, false, async (f, signed) => {
    const old = await signed(f.tokens.reviewer, removePath);
    const first = await old.context().newPage();
    const target = await identity(f, f.tokens.reader);
    const other = await identity(f, f.tokens.boardOnly);
    await go(old, f, members);
    const stale = await openRemoval(old, other);
    await go(first, f, members);
    await confirm((await openRemoval(first, target)).dialog);
    await settled(first, saved);
    await confirm(stale.dialog);
    await settled(old, conflict);
    assert.deepEqual(posts(f).map(r => r.status), [200, 409]);
    await captureDeskSurface(old, 'rm-members-stale');
    await readback(old, f, target, other);
    assert.equal(await row(old, target).count(), 0);
    assert.equal(await row(old, other).count(), 1, 'stale submission did not remove the other member');

    // Only suppress delivery of the real, already emitted receipt. Never substitute another outcome.
    const emitted = f.rewriteNextPage(r => r.path === removePath && r.method === 'POST', wire => ({
      ...wire, headers: { ...wire.headers, 'content-length': '0' }, bytes: Buffer.alloc(0),
    }));
    await confirm((await openRemoval(old, other)).dialog);
    const wire = await emitted;
    assert.equal(wire.status, 200);
    const receipt: unknown = JSON.parse(wire.bytes.toString('utf8'));
    assert(receipt && typeof receipt === 'object' && 'kind' in receipt && receipt.kind === 'removed');
    await settled(old, unknown);
    assert.equal(await old.getByText(saved, { exact: true }).count(), 0);
    await captureDeskSurface(old, 'rm-members-unknown');
    await readback(old, f, other, await identity(f, f.members!.survivorToken));
    assert.equal(await row(old, other).count(), 0, 'new GET observes the committed removal despite lost delivery');
    assert.deepEqual(posts(f).map(r => r.status), [200, 409, 200], 'no automatic repeat');
    assert.deepEqual(f.writeCalls, []);
  });
});

function assertReceipt(status: number, wire: string, kind: 'role-changed' | 'removed') {
  assert.equal(status, 200);
  assert(wire.endsWith('\n') && !wire.endsWith('\n\n'), 'the receipt ends with one newline');
  assert.deepEqual(JSON.parse(wire) as unknown, { kind, complete: 'desk-members:v1' });
}

test('RM.role W.members: keyboard promotion and demotion change only the selected Desk role', { timeout: 40_000 }, async t => {
  await journey(t, false, async (f, signed) => {
    const admin = await signed(f.tokens.reviewer, rolePath);
    const target = await signed(f.tokens.reader);
    const person = await identity(f, f.tokens.reader);
    const namesake = f.members!.namesake;
    assert.equal(namesake.subject, person.subject);
    assert.notEqual(namesake.issuer, person.issuer);
    const generic = await (await f.get('/absent')).text();
    async function targetRoster(status: 200 | 404) {
      const index = f.requests.length;
      const lookup = f.members!.pauseLookup(f.tokens.reader, 1, 'before');
      const navigation = go(target, f, members, status);
      try {
        await Promise.race([lookup.entered, navigation.then(() => assert.fail('roster response bypassed the original session lookup'))]);
      } finally { lookup.release(); }
      const response = await navigation;
      const traces = f.requests.slice(index).filter(r => r.path === members && r.method === 'GET' && r.kind === 'navigation');
      assert.equal(traces.length, 1, 'one roster navigation checked the original session in the store');
      if (status === 200) await target.getByRole('heading', { name: '成员与角色', exact: true }).waitFor();
      else assert.equal(await response.text(), generic);
    }
    await targetRoster(404);
    await go(target, f, f.urls.shared);
    await target.getByRole('heading', { name: f.spaces.shared.title, level: 1, exact: true }).waitFor();
    // Save each roster navigation's original body before leaving its document.
    let rosterHtml = await (await go(admin, f, members)).text();
    await expectRosterRoles(admin, person, 'member', namesake);
    for (const [i, role] of (['admin', 'member'] as const).entries()) {
      await admin.bringToFront();
      const { dialog, opener } = await openRole(admin, person, role);
      await tabTo(dialog.getByRole('button', { name: '取消', exact: true }));
      await admin.keyboard.press('Enter');
      await dialog.waitFor({ state: 'hidden' });
      assert(await opener.evaluate(el => el === document.activeElement), 'cancel returns focus to the selected role button');
      assert.equal(f.requests.filter(r => r.method === 'POST').length, i, 'cancel never submits');

      await openRole(admin, person, role);
      // The live page takes the grants out of its DOM. Read the selected row from this navigation's original bytes.
      const { encoded, roleCsrf, removalCsrf } = await admin.evaluate(({ html, who }) => {
        const list = new DOMParser().parseFromString(html, 'text/html').getElementById('desk-members');
        const rows = [...list!.querySelectorAll('li')].filter(li => {
          const [issuer, subject] = li.querySelectorAll('code');
          return issuer?.textContent === JSON.stringify(who.issuer) && subject?.textContent === JSON.stringify(who.subject);
        });
        return { encoded: rows.length === 1 ? rows[0]!.querySelector('button[data-member-role]')?.getAttribute('data-member-role') : null,
          roleCsrf: list?.dataset.roleCsrf, removalCsrf: list?.dataset.csrf };
      }, { html: rosterHtml, who: person });
      assert(encoded && roleCsrf && removalCsrf && roleCsrf !== removalCsrf, 'row and independent action grants exist');
      const grant = JSON.parse(decodeURIComponent(encoded)) as { context?: string };
      assert(typeof grant.context === 'string' && grant.context.length > 0, 'role grant has a context');
      if (role === 'admin') await captureDeskSurface(admin, 'rm-role-confirm');
      const [response] = await Promise.all([
        admin.waitForResponse(r => r.url() === f.origin + rolePath && r.request().method() === 'POST'),
        confirm(dialog, '确认更改'),
      ]);
      const sent = response.request().postDataJSON() as { target: SubjectId; context: string; role: Role };
      assert.deepEqual(Object.keys(sent).sort(), ['context', 'role', 'target']);
      assert.deepEqual(sent.target, person);
      assert.equal(sent.role, role);
      assert(sent.context === grant.context && await response.request().headerValue('x-desk-csrf') === roleCsrf,
        'the browser sent the selected row’s role context and action token');
      assertReceipt(response.status(), await response.text(), 'role-changed');
      await settled(admin, roleSaved);
      rosterHtml = await (await roleReadback(admin, f, person, role, namesake)).text();
      assert.deepEqual(f.requests.filter(r => r.method === 'POST').map(r => [r.path, r.status]),
        Array.from({ length: i + 1 }, () => [rolePath, 200]));
      await targetRoster(role === 'admin' ? 200 : 404);
      await go(target, f, f.urls.shared);
      await target.getByRole('heading', { name: f.spaces.shared.title, level: 1, exact: true }).waitFor();
    }
    assert((await target.context().cookies(f.origin)).some(c => c.name === deskSessionCookie && c.value === f.tokens.reader));
    assert.deepEqual(f.writeCalls, [], 'Desk role edits do not write to Board');
  });
});

test('RM.role W.members: torn and wrong-action receipts require a fresh roster read without retry', { timeout: 40_000 }, async t => {
  await journey(t, false, async (f, signed) => {
    const admin = await signed(f.tokens.reviewer, rolePath, removePath);
    const target = await identity(f, f.tokens.reader);
    const namesake = f.members!.namesake;
    await go(admin, f, members);
    const paths: string[] = [];
    for (const mode of ['torn', 'role-receives-removal', 'removal-receives-role'] as const) {
      const removal = mode === 'removal-receives-role';
      const path = removal ? removePath : rolePath;
      const role = mode === 'torn' ? 'admin' : 'member';
      const emitted = f.rewriteNextPage(r => r.path === path && r.method === 'POST', wire => {
        const bytes = mode === 'torn' ? wire.bytes.subarray(0, -1) :
          Buffer.from(JSON.stringify({ kind: removal ? 'role-changed' : 'removed', complete: 'desk-members:v1' }) + '\n');
        return { ...wire, headers: { ...wire.headers, 'content-length': String(bytes.length) }, bytes };
      });
      const { dialog } = removal ? await openRemoval(admin, target) : await openRole(admin, target, role);
      await confirm(dialog, removal ? '确认移除' : '确认更改');
      const wire = await emitted;
      assertReceipt(wire.status, wire.bytes.toString('utf8'), removal ? 'removed' : 'role-changed');
      await settled(admin, unknown);
      assert.equal(await admin.getByText(roleSaved, { exact: true }).count(), 0);
      assert.equal(await admin.getByText(saved, { exact: true }).count(), 0);
      if (mode === 'torn') await captureDeskSurface(admin, 'rm-role-unknown');
      if (removal) await readback(admin, f, target, namesake);
      else await roleReadback(admin, f, target, role, namesake);
      paths.push(path);
      assert.deepEqual(f.requests.filter(r => r.method === 'POST').map(r => [r.path, r.status]),
        paths.map(expected => [expected, 200]), 'each committed action submitted once even when delivery could not confirm it');
    }
    assert.deepEqual(f.writeCalls, []);
  });
});

const samplePrefix = 'RM native roster sample ';
type Sample = { phase: string; origin: number; persistedHide: boolean; foreground: boolean; hidden: boolean; focus: boolean; closed: boolean };
async function watchRestore(page: Page) {
  const samples: Sample[] = [];
  page.on('console', msg => {
    if (msg.text().startsWith(samplePrefix)) samples.push(JSON.parse(msg.text().slice(samplePrefix.length)) as Sample);
  });
  await page.context().addInitScript(({ members, samplePrefix }) => {
    if (location.pathname !== members || location.search) return;
    let persistedHide = false;
    let start: (() => void) | undefined;
    let exit: (() => void) | undefined;
    addEventListener('pagehide', event => { if (event.isTrusted) persistedHide = event.persisted; }, { capture: true });
    addEventListener('pageshow', event => {
      if (event.isTrusted && event.persisted) start?.();
    }, { capture: true });
    addEventListener('DOMContentLoaded', () => {
      const shell = document.getElementById('protected-surface');
      const dialogs = [...(shell?.querySelectorAll('dialog') ?? [])];
      if (!shell || !dialogs.length) return;
      const rows = [...shell.querySelectorAll('main li')];
      const controls = [...shell.querySelectorAll<HTMLElement>('button, a, [tabindex]')];
      const privateNodes = [...rows, ...controls];
      start = () => {
        const hidden = () => shell.hidden && shell.inert && getComputedStyle(shell).display === 'none' &&
          rows.length > 0 && controls.length > 0 && privateNodes.every(el => !el.getClientRects().length);
        const closed = () => dialogs.every(dialog => !dialog.open) && !document.querySelector('dialog:modal');
        const emit = (phase: string, focus: boolean) => console.debug(samplePrefix + JSON.stringify({
          phase, origin: performance.timeOrigin, persistedHide, foreground: document.visibilityState === 'visible',
          hidden: hidden(), focus, closed: closed(),
        }));
        const sample = (phase: string) => {
          const contained = shell.contains(document.activeElement);
          const reachable = controls.some(el => { el.focus({ preventScroll: true }); return el === document.activeElement; });
          emit(phase, contained || reachable);
        };
        const check = (phase: string) => {
          const focused = shell.contains(document.activeElement);
          if (focused || !hidden() || !closed()) emit(phase, focused);
        };
        const focus = () => emit('focus entered protected content', true);
        const changed = (records: MutationRecord[]) => {
          // Comparing old values to the final value catches a remove/restore in one turn,
          // without treating an idempotent write of the same attribute as exposure.
          if (records.some(({ target, attributeName: attr, oldValue }) => target instanceof Element && attr &&
              ((target === shell && (attr === 'hidden' || attr === 'inert')) ||
               (target instanceof HTMLDialogElement && attr === 'open')) && oldValue !== target.getAttribute(attr)))
            emit('concealment changed', shell.contains(document.activeElement));
          check('mutation exposure');
        };
        shell.addEventListener('focusin', focus, true);
        const mutations = new MutationObserver(changed);
        mutations.observe(document.documentElement, { attributes: true, attributeOldValue: true, subtree: true, childList: true });
        sample('entry');
        exit = () => sample('exit');
        let frame: number;
        const nextFrame = () => { check('visible frame'); frame = requestAnimationFrame(nextFrame); };
        frame = requestAnimationFrame(nextFrame);
        const timer = setInterval(() => sample('held'), 55);
        addEventListener('pagehide', () => {
          changed(mutations.takeRecords());
          mutations.disconnect();
          shell.removeEventListener('focusin', focus, true);
          cancelAnimationFrame(frame);
          clearInterval(timer);
        }, { once: true });
      };
      addEventListener('pageshow', event => { if (event.isTrusted && event.persisted) exit?.(); });
    }, { once: true });
  }, { members, samplePrefix });
  return samples;
}

test('RM W.members: native history never revives the protected roster', { timeout: 50_000 }, async t => {
  await journey(t, true, async (f, signed) => {
    const admin = await signed(f.tokens.reviewer);
    const peer = await signed(f.members!.secondAdminToken, removePath);
    const target = await identity(f, f.tokens.reader);
    const viewer = await identity(f, f.tokens.reviewer);
    const remaining = await identity(f, f.members!.survivorToken);
    const samples = await watchRestore(admin);
    const generic = await (await f.get('/absent')).text();
    async function removeFromOtherPage(person: SubjectId) {
      await go(peer, f, members);
      await confirm((await openRemoval(peer, person)).dialog);
      await settled(peer, saved);
      await admin.bringToFront();
    }
    async function restore(direction: 'Back' | 'Forward', original: number, status: number) {
      const index = f.requests.length;
      samples.length = 0;
      const hold = f.holdPage(r => r.path === members && r.kind === 'navigation' && r.method === 'GET', 'headers');
      const fresh = admin.waitForResponse(r => r.url() === f.origin + members && r.request().isNavigationRequest(), { timeout: 8500 });
      const nav = { waitUntil: 'commit', timeout: 8500 } as const;
      const travel = direction === 'Back' ? admin.goBack(nav) : admin.goForward(nav);
      void travel.catch(() => {}); void fresh.catch(() => {});
      const assertConcealed = (duringHold: boolean) => {
        for (const { phase, foreground, ...sample } of samples) {
          assert(['entry', 'exit', 'held'].includes(phase), `${direction}: ${phase}`);
          if (duringHold) assert(foreground, `${direction}: restored document was not in front`);
          assert.deepEqual(sample, { origin: original, persistedHide: true, hidden: true, focus: false, closed: true }, `${direction}: ${phase}`);
        }
      };
      try {
        const { wire } = await Promise.race([hold.entered, fresh.then(() => assert.fail('GET escaped the response hold')),
          delay(6500, undefined, { ref: false }).then(() => assert.fail('missing native history replacement GET'))]);
        assert.equal(wire.status, status);
        const offset = samples.length;
        for (let i = 0; i < 2; i++) await admin.waitForEvent('console', {
          predicate: msg => msg.text().startsWith(samplePrefix) && JSON.parse(msg.text().slice(samplePrefix.length)).phase === 'held', timeout: 2000,
        });
        assert.deepEqual(samples.slice(0, 2).map(s => s.phase), ['entry', 'exit']);
        assert(samples.slice(offset).filter(s => s.phase === 'held').length >= 2);
        assertConcealed(true);
        assert.deepEqual(f.requests.slice(index).map(r => [r.method, r.path, r.kind, r.status]), [['GET', members, 'navigation', undefined]]);
      } finally { hold.release(); await Promise.allSettled([travel, fresh]); }
      const response = await fresh;
      await admin.waitForLoadState('load');
      assertConcealed(false); // Include observations queued at the end of the original document's lifetime.
      assert.notEqual(await admin.evaluate(() => performance.timeOrigin), original);
      assert.equal(response.status(), status);
      assert.deepEqual(f.requests.slice(index).map(r => [r.method, r.path, r.kind, r.status]), [['GET', members, 'navigation', status]]);
      t.diagnostic(`native ${direction}: original roster and modal concealed during one held replacement GET; fresh ${status}`);
      return response;
    }

    await go(admin, f, members);
    await openRole(admin, target, 'admin');
    const original = await admin.evaluate(() => performance.timeOrigin);
    await go(admin, f, f.urls.shared);
    await removeFromOtherPage(target);
    await restore('Back', original, 200);
    assert.equal(await row(admin, target).count(), 0);
    assert.equal(await row(admin, remaining).count(), 1);
    await captureDeskSurface(admin, 'rm-members-history-back');

    await go(admin, f, f.urls.shared);
    await go(admin, f, members);
    await openRemoval(admin, remaining);
    const forward = await admin.evaluate(() => performance.timeOrigin);
    await admin.goBack({ waitUntil: 'commit' });
    await admin.getByRole('heading', { name: f.spaces.shared.title, level: 1, exact: true }).waitFor();
    await removeFromOtherPage(viewer);
    const denied = await restore('Forward', forward, 404);
    assert((await denied.text()) === generic, 'response after loss is exactly the ordinary missing page');
    await admin.getByRole('heading', { name: '找不到这个页面' }).waitFor();
    assert.equal(await admin.locator('#protected-surface, dialog').count(), 0);
    assert.deepEqual(await identity(f, f.tokens.reviewer), viewer);
    assert.equal(posts(f).length, 2);
    assert.deepEqual(f.writeCalls, []);
    await captureDeskSurface(admin, 'rm-members-history-forward');
  });
});
