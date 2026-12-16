import assert from 'node:assert/strict';
import test from 'node:test';
import type { Locator, Page } from 'playwright';
import type { SubjectId } from '../../src/server/config.js';
import { deskLoopback, launchDeskEvidenceBrowser, useDeskCookie } from '../support/desk-loopback.js';

const profile = { members: true, entry: true, commands: 'local-compose', rename: true } as const;
const index = '/members/space-access';
const escaped = (value: string) => JSON.stringify(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
  c => Array.from({ length: c.length }, (_, i) => `\\u${c.charCodeAt(i).toString(16).padStart(4, '0')}`).join(''));

function row(page: Page, person: SubjectId) {
  const code = (value: string) => page.locator('code').and(page.getByText(escaped(value), { exact: true }));
  return page.locator('#desk-space-members > li').filter({ has: code(person.issuer) }).filter({ has: code(person.subject) });
}

async function tabTo(control: Locator) {
  await control.waitFor();
  for (let i = 0; i < 65; i++) {
    if (await control.evaluate(el => el === document.activeElement)) return;
    await control.page().keyboard.press('Tab');
  }
  assert.fail(`Tab did not reach ${await control.innerText()}`);
}

async function goto(page: Page, url: string, status = 200) {
  const response = await page.goto(url);
  assert(response);
  assert.equal(response.status(), status, url);
}

async function follow(link: Locator, href: string) {
  const page = link.page();
  assert.equal(await link.getAttribute('href'), href);
  const url = new URL(href, page.url()).href;
  await tabTo(link);
  const [res] = await Promise.all([
    page.waitForResponse(response => response.url() === url && response.request().isNavigationRequest()),
    page.waitForEvent('domcontentloaded'), page.keyboard.press('Enter'),
  ]);
  assert.equal(res.status(), 200);
  assert.equal(res.request().method(), 'GET');
}

async function change(page: Page, person: SubjectId, space: string, label: string, beforeConfirm: () => void) {
  const item = row(page, person);
  const summary = item.locator('summary').and(item.getByText(label, { exact: true }));
  const confirm = item.getByRole('button', { name: `确认${label}`, exact: true });
  assert.equal(await item.count(), 1);
  assert.equal(await confirm.count(), 0, 'explicit confirmation is initially hidden');
  await tabTo(summary);
  await page.keyboard.press('Enter');
  const form = confirm.locator('xpath=ancestor::form');
  const text = await form.innerText();
  for (const expected of [space, escaped(person.issuer), escaped(person.subject)]) assert(text.includes(expected));
  await tabTo(confirm);
  beforeConfirm();
  const url = page.url();
  const [posted, read] = await Promise.all([
    page.waitForResponse(response => response.url() === url && response.request().method() === 'POST'),
    page.waitForResponse(response => response.url() === url && response.request().method() === 'GET'),
    page.waitForEvent('domcontentloaded'), page.keyboard.press('Enter'),
  ]);
  assert.equal(posted.status(), 303);
  assert.equal(posted.headers()['location'], new URL(url).pathname);
  assert.equal(await posted.request().headerValue('origin'), new URL(url).origin);
  const body = new URLSearchParams(posted.request().postData() ?? '');
  assert.equal(body.get('issuer'), JSON.stringify(person.issuer));
  assert.equal(body.get('subject'), JSON.stringify(person.subject));
  assert.equal(body.get('confirm'), '1');
  assert.equal(read.status(), 200);
  assert.equal(read.request().redirectedFrom(), posted.request(), 'readback is a fresh GET after the POST');
  assert.doesNotMatch(await read.text(), /已更改|已保存/u);
}

test('K.space-membership: keyboard confirmation, independent readback and original member cookie', { timeout: 40_000 }, async t => {
  const f = await deskLoopback(t, profile);
  const rm = f.members!;
  const browser = await launchDeskEvidenceBrowser(t);
  const restricted = f.spaces.restricted;
  const path = `${index}/${encodeURIComponent(restricted.id)}`;
  const detail = f.commands!.restricted;
  const unexpected: string[] = [];
  let posts = 0;
  try {
    async function signed(token: string, mayEdit = false) {
      const context = await browser.newContext({ viewport: { width: 1120, height: 900 }, locale: 'zh-CN' });
      context.setDefaultTimeout(5_000);
      await useDeskCookie(context, token);
      const page = await context.newPage();
      page.on('pageerror', error => { unexpected.push(error.message); });
      context.on('request', request => {
        const url = new URL(request.url());
        if (url.origin !== f.origin) { unexpected.push('external request'); return; }
        if (request.method() === 'GET') return;
        if (mayEdit && request.method() === 'POST' && url.pathname === path && !url.search) posts++;
        else unexpected.push(`${request.method()} ${url.pathname}`);
      });
      return page;
    }
    const admin = await signed(f.tokens.reviewer, true);
    const target = await signed(f.tokens.reader);
    await goto(admin, f.origin + '/members');
    await follow(admin.locator(`a[href="${index}"]`), index);
    await follow(admin.getByRole('link', { name: restricted.id, exact: true }), path);
    const current = (person: SubjectId, audience: boolean, approver: boolean) => row(admin, person).getByText(
      `Desk 受众：${audience ? '是' : '否'} · Desk 可批准：${approver ? '是' : '否'}`, { exact: true }).waitFor();
    await current(rm.target, false, false);
    await goto(target, f.origin + detail.path, 404);
    await goto(target, f.origin + path, 404);
    const publication = f.currentPublication();
    await change(admin, rm.target, restricted.id, '加入受众', () => {
      assert.equal(posts, 0);
      assert.equal(f.currentPublication(), publication);
    });
    await current(rm.target, true, false);
    await current(rm.namesake, false, false);
    await goto(target, f.origin + '/entry');
    await target.locator(`a[href="${f.urls.restricted}"]`).waitFor();
    await goto(target, f.origin + f.urls.restricted);
    await goto(target, f.origin + detail.path);

    await change(admin, rm.target, restricted.id, '指定可批准', () => assert.equal(posts, 1));
    await current(rm.target, true, true);
    await change(admin, rm.target, restricted.id, '取消可批准', () => assert.equal(posts, 2));
    await current(rm.target, true, false);
    await change(admin, rm.target, restricted.id, '移出受众', () => assert.equal(posts, 3));
    await current(rm.target, false, false);
    await goto(target, f.origin + detail.path, 404);
    await goto(target, f.origin + f.urls.restricted, 404);

    // Opaque tuple includes a line break, markup and a directional control. Native submission is lossless.
    await change(admin, rm.literal, restricted.id, '加入受众', () => assert.equal(posts, 4));
    await current(rm.literal, true, false);
    await current(rm.namesake, false, false);
    assert.equal(posts, 5);
    assert.deepEqual(unexpected, []);
    assert.deepEqual(f.writeCalls, []);
  } finally {
    try { await browser.close(); } finally { await Promise.all([f.joinPages(), f.joinCommands()]); }
  }
});
