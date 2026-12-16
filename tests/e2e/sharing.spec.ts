import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectBrowser, connectFixture } from '../support/desk-loopback.js';

test('W.share: native modal and reauthorized close, focus, and refresh', { timeout: 30_000 }, async (t) => {
  await connectBrowser(t, async ({ fixture: f, page, goto, capture, narrow }) => {
    const { urls } = f;
    const missing = await goto('/absent', 404);
    await goto(urls.shared);
    const opener = page.getByRole('link', { name: '分享与同步范围' });
    const modal = page.getByRole('dialog', { name: '分享与同步范围' });
    async function open() {
      await opener.press('Enter');
      await modal.waitFor();
      assert.equal(page.url(), f.origin + urls.sharing);
      await modal.locator('button:focus').waitFor();
      assert.equal(await modal.evaluate(el => el.matches(':modal')), true);
    }
    await open();
    assert.match(await modal.innerText(), /#mapped-fixture[\s\S]*73 人 · 公开频道 · 非共享频道 · 未观察到外部成员[\s\S]*本地观察夹具[\s\S]*Board Desk 的权限设置在 Slack 里不生效/);
    assert.equal(await modal.locator('time').getAttribute('datetime'), new Date(connectFixture.now - 1000).toISOString());
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement === document.body ||
      document.activeElement?.closest('dialog') !== null), true);
    for (const width of [1440, 390, 320]) {
      if (width !== 1440) await narrow(width);
      assert.equal(await modal.evaluate(el => el.scrollWidth <= el.clientWidth), true);
      await capture(`sharing-warning-${width}`);
    }
    const closed = async (action: () => Promise<void>, status = 200) => {
      const [response] = await Promise.all([
        page.waitForResponse(response => response.url() === f.origin + urls.shared && response.request().isNavigationRequest()),
        action(),
      ]);
      assert.equal(response.status(), status);
      assert.equal(await response.finished(), null);
      await page.waitForURL(f.origin + urls.shared + '#desk-sharing-return');
      return response;
    };
    await closed(() => modal.getByRole('button', { name: '关闭' }).press('Enter'));
    await page.locator('#sharing-opener:focus').waitFor();
    await open();
    await closed(() => page.keyboard.press('Escape'));
    await page.locator('#sharing-opener:focus').waitFor();

    const snapshot = f.snapshot();
    const observations = snapshot.observations;
    for (const expired of [true, false]) {
      const audience = expired ? [{ ...observations.audience[0]!, validUntil: connectFixture.now }] : [];
      f.publishConnect({ ...snapshot, observations: { ...observations, audience } });
      const raw = await goto(urls.sharing);
      await modal.getByText(expired ? '人数已过期' : '人数未知').waitFor();
      assert.doesNotMatch(raw, /73 人|公开频道|候选频道|工作区安装|\/invite @/);
      assert.equal(await modal.locator('form, input, select').count(), 0);
    }
    f.publishConnect();
    const board = await closed(() => page.keyboard.press('Escape'));
    assert.doesNotMatch(await board.text(), /#mapped-fixture|href="\/spaces\/work\/sharing"/);
    await page.getByRole('heading', { name: f.spaces.shared.title }).and(page.locator(':focus')).waitFor();
    f.publishConnect(snapshot);
    await goto(urls.sharing);
    f.publishConnect();
    const revoked = await page.reload();
    assert.equal(revoked?.status(), 404);
    assert.equal(await revoked?.text(), missing);
    await page.getByRole('heading', { name: '找不到这个页面' }).waitFor();
    assert.equal(await modal.count(), 0);

    f.publishConnect(snapshot);
    await goto(urls.sharing);
    f.removeReader();
    const denied = await closed(() => modal.getByRole('button', { name: '关闭' }).click(), 404);
    assert.equal(await denied.text(), missing);
    await page.getByRole('heading', { name: '找不到这个页面' }).and(page.locator(':focus')).waitFor();
  });
});
