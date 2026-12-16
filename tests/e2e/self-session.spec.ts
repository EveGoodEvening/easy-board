import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deskSessionCookie } from '../../src/server/browser-sign-in.js';
import { deskLoopback, launchDeskEvidenceBrowser, useDeskCookie } from '../support/desk-loopback.js';

const account = '/account/session';

test('W.self-session: native confirmation rotates and signs out only this Desk session', { timeout: 30_000 }, async (t) => {
  const f = await deskLoopback(t, { entry: true, selfSession: true });
  assert(f.entry);
  const original = f.tokens.reader;
  const sibling = await f.entry.newReaderSession();
  assert(original && sibling && original !== sibling);
  const protectedPath = f.urls.shared;
  const browser = await launchDeskEvidenceBrowser(t);
  try {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const independent = await browser.newContext({ javaScriptEnabled: false });
    await useDeskCookie(context, original);
    await useDeskCookie(independent, sibling);
    const page = await context.newPage();
    const siblingPage = await independent.newPage();
    const posts: string[] = [];
    context.on('request', (request) => { if (request.method() === 'POST') posts.push(request.url()); });
    async function checkProtected(token: string, status: number) {
      const response = await f.get(protectedPath, token);
      assert.equal(response.status, status);
      await response.body?.cancel();
    }
    assert.equal((await page.goto(f.origin + protectedPath))?.status(), 200);
    assert.equal((await siblingPage.goto(f.origin + protectedPath))?.status(), 200);
    await checkProtected(original, 200);
    await checkProtected(sibling, 200);
    assert.equal((await page.goto(f.origin + '/entry'))?.status(), 200);
    await page.getByRole('link', { name: '会话管理', exact: true }).click();
    assert.equal(page.url(), f.origin + account);
    await page.getByRole('heading', { name: '会话管理', exact: true }).waitFor();
    assert.equal(await page.getByRole('link', { name: '返回 Desk 入口' }).getAttribute('href'), '/entry');

    async function submit(path: string, confirmation: string, submitName: string, destination: string, token: string) {
      const button = page.getByRole('button', { name: submitName, exact: true });
      const checkbox = page.getByRole('checkbox', { name: confirmation, exact: true });
      const before = posts.length;
      assert(!await checkbox.isChecked());
      await button.press('Enter');
      assert.equal(await page.locator(`form[action="${path}"] input:invalid`).count(), 1);
      assert.equal(page.url(), f.origin + account);
      assert.equal(posts.length, before);
      await checkbox.check();
      const target = f.origin + path;
      const [post, landed] = await Promise.all([
        page.waitForResponse((response) => response.url() === target && response.request().method() === 'POST'),
        page.waitForResponse((response) => response.url() === f.origin + destination &&
          response.request().redirectedFrom()?.url() === target && response.request().isNavigationRequest()),
        button.press('Enter'),
      ]);
      assert.equal(post.status(), 303);
      assert.equal(landed.status(), 200);
      const request = post.request();
      assert(request.isNavigationRequest() && request.frame() === page.mainFrame());
      assert.equal(await request.headerValue('origin'), f.origin);
      const submitted = new URLSearchParams(request.postData() ?? '');
      assert(submitted.size === 2 && submitted.get('confirm') === 'yes' && /^[\w-]{43}$/u.test(submitted.get('csrf') ?? ''));
      assert.equal(context.pages().length, 1);
      assert((await request.headerValue('cookie'))?.includes(`${deskSessionCookie}=${token}`));
    }

    await submit(`${account}/rotate`, '确认轮换当前 Desk 会话', '轮换当前会话', account, original);
    const replacement = (await context.cookies(f.origin)).find(({ name }) => name === deskSessionCookie);
    assert(replacement?.secure && replacement.httpOnly && replacement.sameSite === 'Lax' && replacement.path === '/');
    assert(replacement.value !== original && replacement.value !== sibling);
    assert.equal((await page.goto(f.origin + protectedPath))?.status(), 200);
    await checkProtected(original, 404);
    await checkProtected(replacement.value, 200);
    assert.equal((await siblingPage.reload())?.status(), 200);

    assert.equal((await page.goto(f.origin + account))?.status(), 200);
    await submit(`${account}/sign-out`, '确认退出当前 Desk 会话', '退出当前会话', '/entry', replacement.value);
    await page.getByRole('heading', { name: 'Desk 访问帮助', exact: true }).waitFor();
    assert(!(await context.cookies(f.origin)).some(({ name }) => name === deskSessionCookie));
    assert.equal((await page.goto(f.origin + protectedPath))?.status(), 404);
    await checkProtected(original, 404);
    await checkProtected(replacement.value, 404);
    await checkProtected(sibling, 200);
    assert.equal((await siblingPage.reload())?.status(), 200);
    assert.deepEqual(posts, [f.origin + account + '/rotate', f.origin + account + '/sign-out']);
  } finally { await browser.close(); }
});
