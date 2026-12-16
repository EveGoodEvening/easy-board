import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Locator, Page } from 'playwright';
import { deskLoopback, launchDeskEvidenceBrowser, useDeskCookie } from '../support/desk-loopback.js';

const manager = '/members/invitations';
const inbox = '/invitations';

async function follow(page: Page, control: Locator, destination: string) {
  await Promise.all([page.waitForURL(destination, { waitUntil: 'load' }), control.click()]);
}

test('W.invitations: native create, revoke, accept, entry and roster across separately signed-in people', { timeout: 35_000 }, async t => {
  const f = await deskLoopback(t, { members: true, entry: true, commands: 'local-compose', rename: true });
  const browser = await launchDeskEvidenceBrowser(t, false);
  const token = f.entry!.uninvitedToken;
  const invitee = await f.auth.authenticate(token);
  assert(invitee);
  const { issuer, subject } = invitee.identity;
  const go = (path: string) => f.origin + path;
  const localPosts = new Set([`${manager}/issue`, `${manager}/revoke`, `${inbox}/accept`]);
  const unexpected: string[] = [];

  async function signed(session: string) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', reducedMotion: 'reduce' });
    context.setDefaultTimeout(6000);
    context.on('request', req => {
      const url = new URL(req.url());
      if (url.origin !== f.origin || (req.method() !== 'GET' &&
          !(req.method() === 'POST' && req.isNavigationRequest() && localPosts.has(url.pathname + url.search)))) {
        unexpected.push(`${req.method()} ${url.pathname}`);
      }
    });
    const page = await context.newPage();
    page.on('pageerror', () => { unexpected.push('page error'); });
    await useDeskCookie(context, session);
    return page;
  }

  try {
    const admin = await signed(f.tokens.reviewer);
    const guest = await signed(token);
    const wrongPerson = await signed(f.members!.survivorToken);
    assert.equal((await admin.goto(go('/members')))?.status(), 200);
    await follow(admin, admin.locator(`a[href="${manager}"]`), go(manager));
    await admin.getByRole('heading', { name: '管理 Desk 邀请' }).waitFor();
    await admin.getByText(issuer, { exact: true }).waitFor();
    assert.equal((await guest.goto(go(manager)))?.status(), 404);
    await guest.goto(go('/entry'));
    await follow(guest, guest.locator(`a[href="${inbox}"]`), go(inbox));
    await guest.getByText('没有可接受的邀请。').waitFor();

    const create = async () => {
      await admin.getByRole('textbox', { name: '身份标识' }).fill(subject);
      assert.equal(await admin.getByRole('combobox', { name: 'Desk 角色' }).inputValue(), 'member');
      // The POST redirects to the same URL, which waitForURL could otherwise satisfy before clicking.
      await Promise.all([admin.waitForResponse(r => r.url() === go(`${manager}/issue`) && r.status() === 303),
        admin.getByRole('button', { name: '创建邀请' }).click()]);
      await admin.getByRole('button', { name: `撤销邀请：${subject}` }).waitFor();
    };
    await create();
    assert.equal((await wrongPerson.goto(go(inbox)))?.status(), 200);
    await wrongPerson.getByText('没有可接受的邀请。').waitFor();
    assert.equal(await wrongPerson.getByRole('button', { name: '接受邀请' }).count(), 0);
    assert(!await wrongPerson.getByText(subject, { exact: true }).count());

    await Promise.all([admin.waitForResponse(r => r.url() === go(`${manager}/revoke`) && r.status() === 303),
      admin.getByRole('button', { name: `撤销邀请：${subject}` }).click()]);
    await admin.getByText('没有待接受的邀请。').waitFor();
    await guest.reload();
    await guest.getByText('没有可接受的邀请。').waitFor();
    await create();

    await guest.reload();
    await guest.getByText(/此邀请仅适用于你当前登录的身份。Desk 角色：成员/u).waitFor();
    await follow(guest, guest.getByRole('button', { name: '接受邀请' }), go('/entry'));
    await guest.getByRole('heading', { name: '当前没有可访问的空间' }).waitFor();
    assert.equal((await guest.goto(go(f.urls.shared)))?.status(), 404);
    assert.equal((await admin.goto(go('/members')))?.status(), 200);
    const row = admin.locator('li').filter({ has: admin.getByText(JSON.stringify(subject), { exact: true }) });
    await row.getByText('Desk 角色：成员', { exact: true }).waitFor();
    assert.deepEqual(f.requests.filter(({ method }) => method === 'POST').map(({ path, kind }) => [path, kind]), [
      [`${manager}/issue`, 'navigation'], [`${manager}/revoke`, 'navigation'], [`${manager}/issue`, 'navigation'],
      [`${inbox}/accept`, 'navigation'],
    ]);
    assert.deepEqual(f.writeCalls, []);
    assert.deepEqual(unexpected, []);
  } finally {
    try { await browser.close(); } finally { await Promise.all([f.joinPages(), f.joinCommands()]); }
  }
});
