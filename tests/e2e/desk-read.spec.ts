import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium, type Page } from 'playwright';
import { deskSessionCookie } from '../../src/server/desk-routes.js';
import { deskLoopback } from '../support/desk-loopback.js';
import { verifyLaneMarkers } from '../support/lane-markers.js';

test('renders authorized Home, space and detail on desktop and narrow Chromium; rechecks original cookie', { timeout: 30_000 }, async (t) => {
  const f = await deskLoopback(t);
  const { origin, urls, tokens, values } = f;
  const executablePath = process.env.DESK_READ_BROWSER;
  assert(executablePath, 'set DESK_READ_BROWSER to the approved installed browser');
  const browser = await chromium.launch({ executablePath });
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', locale: 'zh-CN', hasTouch: true,
    });
    const page = await context.newPage();
    await page.clock.install({ time: new Date('2025-01-01T00:00:00Z') });
    await page.clock.pauseAt(new Date('2025-01-01T00:00:01Z'));
    page.setDefaultTimeout(3_000);
    const artifacts = process.env.DESK_READ_ARTIFACTS;
    if (artifacts) await mkdir(artifacts, { recursive: true });
    const screenshot = async (name: string) => {
      if (artifacts) await page.screenshot({ path: join(artifacts, `${name}.png`), fullPage: true });
    };
    const failures: string[] = [];
    const requests: { path: string; navigation: boolean; document: number }[] = [];
    let documentNumber = 0;
    page.on('pageerror', (error) => failures.push(error.message));
    page.on('request', (request) => {
      const navigation = request.isNavigationRequest();
      if (navigation) documentNumber++;
      const url = new URL(request.url());
      assert.equal(url.origin, origin);
      assert.equal(request.method(), 'GET');
      requests.push({ path: url.pathname + url.search, navigation, document: documentNumber });
    });
    const useToken = async (value: string) => {
      await context.addCookies([{
        name: deskSessionCookie, value, domain: '127.0.0.1', path: '/', secure: true, httpOnly: true, sameSite: 'Lax',
      }]);
    };
    const navigate = async (path: string, status = 200) => {
      const response = await page.goto(origin + path);
      assert.equal(response?.status(), status);
    };
    const visible = async (needle: string) => {
      await page.getByText(needle, { exact: true }).first().waitFor({ state: 'visible' });
    };
    await useToken(tokens.reader);
    await navigate('/');
    const laneHeadings = page.getByRole('region', { name: '看板 4' }).getByRole('heading', { level: 3 });
    assert.deepEqual(await laneHeadings.allTextContents(), ['待接单 1', '进行中 1', '等人 1', '已结束 1']);
    const laneTop = await page.locator('.lanes > section').evaluateAll((lanes) => lanes.map((lane) => lane.getBoundingClientRect().top));
    assert.equal(new Set(laneTop).size, 1);
    await visible(values.progressText);
    assert.equal(await page.locator('[download]').count(), 0);
    await visible(values.reason);
    assert.equal(await page.getByRole('link', { name: f.spaces.restricted.title }).count(), 0);
    assert.equal(await page.locator('[data-escape-check]').count(), 0);
    await screenshot('desktop-home');

    const loading = Promise.withResolvers<{ text: string | null; busy: string | null }>();
    await page.exposeFunction('observeDeskLoading', loading.resolve);
    // Sample the old document on the event that sets the announcement. Once navigation is
    // pending, a new Playwright evaluation can wait for the next document.
    await page.evaluate(() => {
      window.addEventListener('click', () => {
        const observe = 'observeDeskLoading' in window ? window.observeDeskLoading : undefined;
        if (typeof observe !== 'function') throw new Error('Missing loading observer');
        observe({
          text: document.querySelector('#loading')?.textContent,
          busy: document.querySelector('#content')?.getAttribute('aria-busy'),
        });
      }, { once: true });
    });
    const barrier = f.pauseRead(f.spaces.shared.id, ({ path, kind }) => path === urls.shared && kind === 'navigation');
    const navigating = page.getByRole('link', { name: f.spaces.shared.title, exact: true }).click({ noWaitAfter: true });
    void navigating.catch(() => {}); // Always joined after release, even if the observation fails first.
    try {
      const [, announcement] = await Promise.race([
        Promise.all([barrier.entered, loading.promise]),
        once(AbortSignal.timeout(3_000), 'abort').then(() => assert.fail('Board barrier and loading announcement not both observed')),
      ]);
      assert.deepEqual(announcement, { text: '正在读取…', busy: 'true' });
    } finally {
      barrier.release();
      await navigating;
    }
    await page.waitForURL(origin + urls.shared);
    await page.getByRole('heading', { name: f.spaces.shared.title, exact: true }).waitFor();
    assert.equal(await page.getByRole('region', { name: '看板 4' }).count(), 1);
    assert.equal(await page.getByRole('region', { name: '等你处理 1' }).count(), 0);
    assert.equal(await page.locator('[download]').count(), 0);
    await screenshot('desktop-space');

    await page.getByRole('link', { name: '检查导出，补充移动端验证' }).click();
    await page.getByRole('heading', { name: '结果', exact: true }).waitFor();
    await visible('已用真实导出文件验证中文正常。');
    const detailColumn = page.locator('.detail-grid > div');
    assert.deepEqual(await detailColumn.getByRole('heading', { level: 2 }).allTextContents(), ['结果', '前置请求', '工作记录']);
    assert.deepEqual(await page.locator('.detail-grid section > .timeline > li > strong').allTextContents(), ['需求', '计划', '回复']);
    const result = await detailColumn.getByRole('heading', { name: '结果', level: 2, exact: true }).locator('..').boundingBox();
    const history = await detailColumn.getByRole('heading', { name: '工作记录', level: 2, exact: true }).locator('..').boundingBox();
    assert(result && history && result.y + result.height <= history.y, 'result must be pinned above the work record');
    const note = page.getByText(values.noteText, { exact: true });
    assert.equal(await note.isVisible(), false);
    await screenshot('desktop-detail');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), '跳到主要内容');
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'main');
    const summary = page.locator('summary');
    await summary.focus();
    await page.keyboard.press('Space');
    await note.waitFor({ state: 'visible' });
    assert.equal(await summary.evaluate((el) => el.matches(':focus-visible')), true);
    assert.equal(await page.getByRole('button', { name: /批准|拒绝|回答|发送/ }).count(), 0);
    const file = page.getByRole('link', { name: values.attachment.name, exact: true });
    const href = (await file.getAttribute('href'))!;
    assert.equal(new URL(href, origin).pathname,
      `${urls.finished}/messages/${values.attachedReply.id}/attachments/${values.attachment.id}`);
    const served = await f.get(href, tokens.reader);
    assert.equal(served.status, 200);
    const stored = await f.sdk.download(values.attachment.id);
    assert.deepEqual(Buffer.from(await served.arrayBuffer()), Buffer.from(await stored.arrayBuffer()));

    await navigate(urls.active);
    await page.getByRole('heading', { name: '修复手机按钮遮挡', exact: true }).waitFor();
    assert.deepEqual(await page.locator('.detail-grid section > .timeline > li').evaluateAll((rows) =>
      rows.map((row) => [row.querySelector('strong')?.textContent, row.querySelector('p')?.textContent])), [
      ['需求', '修复手机按钮遮挡'],
      ['计划', values.activePlanText],
      ['进度', values.progressText],
      ['回复', values.activeReplyText],
    ]);
    await screenshot('desktop-active');

    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await navigate('/');
      await noOverflow(page);
      const lanePositions = await page.locator('.lanes > section').evaluateAll((lanes) => lanes.map((lane) => lane.getBoundingClientRect().left));
      assert.equal(new Set(lanePositions).size, 1);
      await screenshot(`phone-${width}-home`);
      await navigate(urls.blocked);
      await visible(values.reason);
      await noOverflow(page);
      await navigate(urls.finished);
      await noOverflow(page);
      assert.equal(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), true);
      assert.equal(await note.isVisible(), false);
      await summary.tap();
      await note.waitFor({ state: 'visible' });
      await noOverflow(page);
      const selected = await note.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const selection = getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
        return { text: selection?.toString(), userSelect: getComputedStyle(el).userSelect };
      });
      assert.equal(selected.text, values.noteText);
      assert.notEqual(selected.userSelect, 'none');
      await page.evaluate(() => getSelection()?.removeAllRanges());
      await screenshot(`phone-${width}-detail`);
    }

    await navigate(urls.secret, 404);
    const denied = await page.locator('main').innerText();
    await navigate(`${urls.shared}/requests/999999`, 404);
    assert.equal(await page.locator('main').innerText(), denied);
    await useToken(tokens.reviewer);
    await navigate(urls.secret);
    await visible(values.secretBody);
    f.revokeRestricted();
    assert.equal((await page.reload())?.status(), 404);
    assert.equal(await page.locator('main').innerText(), denied);
    assert(!(await page.content()).includes(values.secretTitle));
    await screenshot('phone-revoked');
    await navigate('/');
    assert.equal(await page.getByRole('region', { name: '等你处理 1' }).count(), 1);
    assert.equal(await page.getByRole('link', { name: f.spaces.restricted.title }).count(), 0);

    f.changeFault('stale');
    await navigate(urls.shared, 503);
    assert.match(await page.getByRole('alert').innerText(), /此次未显示请求/);
    assert.equal(await page.getByText('这个空间还没有请求').count(), 0);
    f.changeFault(undefined);
    await page.getByRole('link', { name: '重新读取' }).click();
    await page.getByRole('heading', { name: f.spaces.shared.title, exact: true }).waitFor();
    await useToken(tokens.boardOnly);
    await navigate('/');
    await page.getByRole('region', { name: '等你处理 0' }).getByText('没有等你的事。', { exact: true }).waitFor();
    await page.getByRole('region', { name: '看板 1' }).getByRole('link', { name: values.quietTitle, exact: true }).waitFor();
    assert.equal(await page.getByRole('textbox', { name: '请求草稿（仅在此页）' }).count(), 0);
    await screenshot('phone-empty-inbox');
    await useToken(tokens.empty);
    await navigate('/');
    await page.getByRole('region', { name: '看板 0' }).getByRole('heading', { name: '还没有请求' }).waitFor();
    await page.getByRole('button', { name: '导出 CSV 时中文乱码' }).click();
    const draft = page.getByRole('textbox', { name: '请求草稿（仅在此页）' });
    assert.equal(await draft.inputValue(), '导出 CSV 时中文乱码');
    assert.equal(await draft.evaluate((el) => el === document.activeElement), true);
    assert.equal(await page.locator('form').count(), 0);
    assert.deepEqual(failures, []);
    assert.deepEqual(requests, [
      '/', urls.shared, urls.finished, urls.active,
      '/', urls.blocked, urls.finished, '/', urls.blocked, urls.finished,
      urls.secret, `${urls.shared}/requests/999999`, urls.secret, urls.secret,
      '/', urls.shared, urls.shared, '/', '/',
    ].map((path, index) => ({ path, navigation: true, document: index + 1 })));
    await context.close();
    await verifyLaneMarkers(t, browser, f, artifacts);
  } finally { await browser.close(); }
});

async function noOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflow, false);
}
