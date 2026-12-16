import assert from 'node:assert/strict';
import test from 'node:test';
import type { Page } from 'playwright';
import { deskLoopback, launchDeskEvidenceBrowser, useDeskCookie } from '../support/desk-loopback.js';

const panel = '#desk-my-space-access';
const readOnlyScope = ['读取：已登记', '新增：未登记', '回复：未登记', '审批：未登记'];

async function goto(page: Page, url: string, status = 200) {
  const response = await page.goto(url);
  assert(response);
  assert.equal(response.status(), status, url);
  assert.equal(response.request().method(), 'GET');
  return response;
}

async function keyboardExplanation(page: Page, designated: boolean) {
  const details = page.locator(panel);
  const summary = details.locator('summary');
  const disposition = details.getByText(`Desk 审批人：${designated ? '是' : '否'}`, { exact: true });
  assert.equal(await summary.innerText(), '我的空间访问');
  assert.equal(await details.getAttribute('open'), null);
  assert.equal(await disposition.isVisible(), false);
  for (let i = 0; i < 65 && !await summary.evaluate(el => document.activeElement === el); i++)
    await page.keyboard.press('Tab');
  assert(await summary.evaluate(el => document.activeElement === el), 'Tab reaches the explanation');
  await page.keyboard.press('Enter');
  await disposition.waitFor();
  assert(await details.getByText('Desk 中读取：已通过', { exact: true }).isVisible());
  assert(await details.getByText('在 Desk 执行审批：未启用', { exact: true }).isVisible());
  assert.deepEqual(await details.getByRole('listitem').allInnerTexts(), readOnlyScope);
  assert.equal(await details.getByRole('button').count(), 0);
  const text = await details.innerText();
  await page.keyboard.press('Space');
  await disposition.waitFor({ state: 'hidden' });
  assert.equal(await details.getAttribute('open'), null);
  return text;
}

test('My Space Access: keyboard explanation on ordinary read-only Space GETs', { timeout: 40_000 }, async t => {
  const f = await deskLoopback(t, { members: true, entry: true });
  const roster = f.members!;
  const initial = roster.config();
  assert(initial);
  const id = f.spaces.shared.id;
  const shared = f.origin + f.urls.shared;
  const detail = f.origin + f.urls.active;
  const browser = await launchDeskEvidenceBrowser(t);
  const unexpected: string[] = [];
  try {
    async function signed(token: string) {
      const context = await browser.newContext({ viewport: { width: 1120, height: 900 }, locale: 'zh-CN' });
      context.setDefaultTimeout(5_000);
      await useDeskCookie(context, token);
      context.on('request', request => {
        const url = new URL(request.url());
        if (url.origin !== f.origin) unexpected.push('external request');
        else if (request.method() !== 'GET') unexpected.push(`${request.method()} ${url.pathname}`);
      });
      const page = await context.newPage();
      page.on('pageerror', error => unexpected.push(error.message));
      return page;
    }
    const admin = await signed(f.tokens.reviewer);
    const ordinary = await signed(f.tokens.reader);
    const missing = await (await goto(ordinary, f.origin + '/absent', 404)).text();
    for (const path of [f.urls.restricted, f.urls.noRights])
      assert.equal(await (await goto(ordinary, f.origin + path, 404)).text(), missing);

    const response = await goto(ordinary, shared);
    assert.equal(response.headers()['cache-control'], 'private, no-store');
    assert.equal(await ordinary.title(), '空间看板 · Board Desk');
    const read = f.requests.find(({ method, path }) => method === 'GET' && path === f.urls.shared);
    assert(read?.operations.some(({ kind, channel }) => kind === 'poll' && channel === id));
    const selfText = await keyboardExplanation(ordinary, true);
    const privateValues = new Set(initial.roster.flatMap(({ identity }) => [identity.issuer, identity.subject]).filter(Boolean));
    assert(privateValues.has(roster.namesake.issuer) && privateValues.has(roster.target.subject));
    for (const value of privateValues) assert(!selfText.includes(value));
    await goto(ordinary, detail);
    assert.equal(await ordinary.locator(panel).count(), 0);
    await goto(ordinary, f.origin + '/');
    assert.equal(await ordinary.locator(panel).count(), 0);

    const keep = ({ issuer, subject }: typeof roster.target) => issuer !== roster.target.issuer || subject !== roster.target.subject;
    const changed = { ...initial, spaces: initial.spaces.map(space => space.id === id
      ? { ...space, approvers: space.approvers.filter(keep) } : space) };
    roster.publishOrdinaryPolicy(changed);
    await goto(ordinary, shared);
    await keyboardExplanation(ordinary, false);
    await goto(admin, shared);
    await keyboardExplanation(admin, true);

    roster.publishOrdinaryPolicy({ ...changed, spaces: changed.spaces.map(space => space.id === id
      ? { ...space, audience: space.audience.filter(keep) } : space) });
    for (const url of [shared, detail]) assert.equal(await (await goto(ordinary, url, 404)).text(), missing);
    await goto(admin, shared);
    await keyboardExplanation(admin, true);
    assert.deepEqual(unexpected, []);
    assert.deepEqual(f.writeCalls, []);
  } finally {
    try { await browser.close(); } finally { await f.joinPages(); }
  }
});
