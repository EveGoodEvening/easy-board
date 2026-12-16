import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright';
import { deskSessionCookie } from '../../src/server/browser-sign-in.js';
import { deskLoopback, launchDeskEvidenceBrowser, useDeskCookie } from '../support/desk-loopback.js';

const path = '/account/notifications';
const heading = '通知偏好';
const save = '保存通知偏好';
const unsubscribe = '关闭所有通知偏好';

test('W.notifications: native forms keep local preferences private and preserve the original session', { timeout: 35_000 }, async t => {
  const f = await deskLoopback(t, { members: true, entry: true, commands: 'local-compose', rename: true });
  const browser = await launchDeskEvidenceBrowser(t, false);
  const destination = f.origin + path;
  const token = f.tokens.reviewer;
  const trace: string[] = [];
  const unexpected: string[] = [];
  try {
    async function signed(session: string) {
      const context = await browser.newContext({ javaScriptEnabled: false, locale: 'zh-CN', reducedMotion: 'reduce' });
      context.setDefaultTimeout(6000);
      await useDeskCookie(context, session);
      context.on('request', request => {
        const url = new URL(request.url());
        if (url.origin !== f.origin) unexpected.push(url.origin);
        if (request.method() !== 'GET') {
          if (request.method() === 'POST' && request.url() === destination && request.isNavigationRequest()) trace.push(url.pathname);
          else unexpected.push(`${request.method()} ${url.pathname}`);
        }
      });
      return context;
    }
    const current = await signed(token);
    const independent = await signed(f.tokens.reader);
    const absent = await signed(f.entry!.uninvitedToken);
    const page = await current.newPage();
    const stale = await current.newPage();
    const other = await independent.newPage();
    const unrostered = await absent.newPage();
    assert.equal((await unrostered.goto(destination))?.status(), 404);
    assert.equal(await unrostered.locator('form').count(), 0);
    assert.equal((await page.goto(`${f.origin}/members`))?.status(), 200);
    await page.getByRole('link', { name: '我的通知偏好', exact: true }).click();
    assert.equal(page.url(), destination);
    await page.getByRole('heading', { name: heading, exact: true }).waitFor();
    assert.equal((await stale.goto(destination))?.status(), 200);
    assert.equal((await other.goto(destination))?.status(), 200);

    const dm = (tab: Page) => tab.getByRole('checkbox', { name: '私信（DM）' });
    const email = (tab: Page) => tab.getByRole('checkbox', { name: '电子邮件' });
    const digest = (tab: Page) => tab.getByRole('checkbox', { name: '每日摘要' });
    const zone = (tab: Page) => tab.getByRole('textbox', { name: 'IANA 时区' });
    async function off(tab: Page) {
      await tab.getByText(/所有通知均关闭/u).waitFor();
      assert(!await dm(tab).isChecked());
      assert(!await email(tab).isChecked());
      assert(!await digest(tab).isChecked());
      assert.equal(await zone(tab).inputValue(), 'UTC');
      assert.equal(await tab.locator('time').count(), 0);
    }

    async function submit(tab: Page, name: string, code: number, intent: string, expectedFields: string[]) {
      const button = tab.getByRole('button', { name, exact: true });
      const navigation = tab.waitForResponse(response => response.url() === destination && response.request().method() === 'POST');
      const landing = code === 303 ? tab.waitForResponse(response => response.url() === destination &&
        response.request().method() === 'GET' && response.request().redirectedFrom()?.url() === destination) : undefined;
      const [post, landed] = await Promise.all([navigation, landing, button.click()]);
      assert.equal(post.status(), code);
      assert.equal(await post.headerValue('set-cookie'), null);
      assert.equal(await post.headerValue('location'), code === 303 ? path : null);
      const request = post.request();
      assert(request.isNavigationRequest() && request.frame() === tab.mainFrame());
      assert.equal(await request.headerValue('origin'), f.origin);
      assert((await request.headerValue('cookie'))?.includes(`${deskSessionCookie}=${token}`));
      const submitted = new URLSearchParams(request.postData() ?? '');
      assert.deepEqual([...submitted.keys()].sort(), ['csrf', 'version', 'intent', ...expectedFields].sort());
      assert.equal(submitted.get('intent'), intent);
      assert(submitted.get('csrf') && submitted.get('version'));
      if (code === 303) assert.equal(landed?.status(), 200);
      assert.equal(tab.url(), destination);
    }

    await off(page);
    await off(other);
    assert.deepEqual(trace, [], 'GET never submits');
    await dm(page).check();
    await digest(page).check();
    await zone(page).fill('Not/A_Zone');
    await submit(page, save, 400, 'save', ['dm', 'digest', 'timezone']);
    assert.equal(await page.locator('form').count(), 0);
    assert(!await page.getByText('Not/A_Zone', { exact: false }).count());
    await page.getByRole('link', { name: '重新读取通知偏好' }).click();
    await off(page);

    await dm(page).check();
    await email(page).check();
    await digest(page).check();
    await zone(page).fill('Asia/Kathmandu');
    await submit(page, save, 303, 'save', ['dm', 'email', 'digest', 'timezone']);
    await page.getByRole('heading', { name: heading, exact: true }).waitFor();
    assert(await dm(page).isChecked());
    assert(await email(page).isChecked());
    assert(await digest(page).isChecked());
    assert.match(await zone(page).inputValue(), /^Asia\/(?:Kathmandu|Katmandu)$/u);
    assert.match(await page.locator('time').getAttribute('datetime') ?? '', /T03:15:00\.000Z$/u);
    await page.getByText(/不是服务商订阅状态/u).waitFor();
    assert.equal((await other.reload())?.status(), 200);
    await off(other);

    await submit(stale, unsubscribe, 409, 'unsubscribe', []);
    assert.equal(await stale.locator('form').count(), 0);
    assert.equal((await page.reload())?.status(), 200);
    assert(await dm(page).isChecked());
    await submit(page, unsubscribe, 303, 'unsubscribe', []);
    await off(page);
    const cookie = (await current.cookies(f.origin)).find(({ name }) => name === deskSessionCookie);
    assert(cookie?.value === token);
    assert.equal((await page.goto(f.origin + f.urls.shared))?.status(), 200);
    assert.deepEqual(trace, [path, path, path, path]);
    assert.deepEqual(unexpected, []);
    assert.deepEqual(f.writeCalls, []);
  } finally {
    try { await browser.close(); } finally { await Promise.all([f.joinPages(), f.joinCommands()]); }
  }
});
