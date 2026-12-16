import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectBrowser, connectFixture } from '../support/desk-loopback.js';

test('W.setup: admitted check rows and candidate audience before a non-selecting hint', { timeout: 30_000 }, async (t) => {
  await connectBrowser(t, async ({ fixture: f, page, goto, capture, narrow }) => {
    const { urls } = f;
    await goto(urls.shared);
    await page.getByRole('link', { name: '连接 Slack' }).press('Enter');
    await page.getByRole('heading', { name: '连接 Slack' }).waitFor();
    assert.equal(page.url(), f.origin + urls.setup);
    const rows = page.locator('.checks li');
    assert.deepEqual(await rows.locator('strong').allTextContents(),
      ['Connector 创建', 'Slack 工作区安装', '项目与环境绑定', '应用在频道中']);
    assert.match(await rows.last().innerText(), /观察为缺失/);
    await page.getByRole('alert').getByText('当前观察显示应用不在频道中').waitFor();
    const candidate = page.getByRole('article');
    const warning = candidate.getByText(/Board Desk 的权限设置在 Slack 里不生效/);
    const hint = candidate.getByText('建议频道（未选择）');
    assert.match(await candidate.innerText(), /#candidate-fixture[\s\S]*17 人 · 私有频道 · 共享频道 · 含外部成员[\s\S]*本地观察夹具[\s\S]*Board Desk 的权限设置在 Slack 里不生效[\s\S]*建议频道（未选择）/);
    assert.equal(await candidate.locator('time').getAttribute('datetime'), new Date(connectFixture.now - 1000).toISOString());
    for (const width of [1440, 390, 320]) {
      if (width !== 1440) await narrow(width);
      const before = await warning.boundingBox();
      const after = await hint.boundingBox();
      assert(before && after && before.y + before.height <= after.y);
      await capture(`setup-warning-${width}`);
    }
    assert.equal(await page.locator('select, form, input').count(), 0);
    assert.doesNotMatch(await page.content(), /#mapped-fixture|73 人|\/invite @|同步正常/);
    const snapshot = f.snapshot();
    const observations = snapshot.observations;
    const checks = async () => (await rows.allTextContents()).map(row => row.split('观察来源：')[0]?.trim());
    const a7 = await checks();
    f.publishConnect({ ...snapshot, observations: { ...observations, creation: [{ ...observations.creation[0]!, status: 'absent' }], candidate: [] } });
    await goto(urls.setup);
    await page.getByRole('heading', { name: '尚未配置 Connector' }).waitFor();
    assert.deepEqual((await checks()).slice(1), a7.slice(1));
    await page.getByText('暂无可确认的候选频道。').waitFor();

    f.publishConnect({ ...snapshot, observations: { ...observations, installation: [{ ...observations.installation[0]!, status: 'in-progress' }] } });
    await goto(urls.setup);
    await page.getByRole('heading', { name: '部分检查尚未确认' }).waitFor();
    assert.deepEqual(await checks(), [a7[0], 'Slack 工作区安装 · 检测中', a7[2], a7[3]]);

    f.publishConnect({ ...snapshot, observations: { ...observations, membership: [{ ...observations.membership[0]!, status: 'present' }],
      audience: [{ ...observations.audience[1]!, count: 0 }],
    } });
    await goto(`${urls.setup}?channel=fixture-bound&space=elsewhere`);
    await page.getByRole('heading', { name: '四项检查已观察到' }).waitFor();
    assert.deepEqual((await checks()).slice(0, 3), a7.slice(0, 3));
    assert.match(await rows.last().innerText(), /已观察到/);
    await candidate.getByText('0 人', { exact: true }).waitFor();
    await hint.waitFor();
    for (const expiry of ['expired', 'unknown'] as const) {
      const audience = expiry === 'expired' ? [{ ...observations.audience[1]!, validUntil: connectFixture.now }] : [];
      f.publishConnect({ ...snapshot, observations: { ...observations, audience } });
      const raw = await goto(urls.setup);
      await candidate.getByText(expiry === 'expired' ? '人数已过期' : '人数未知').waitFor();
      await candidate.getByText('待确认受众，不能选频道').waitFor();
      assert.doesNotMatch(raw, /17 人|私有频道|含外部成员|建议频道（未选择）/);
    }
    f.publishConnect();
    const missing = await goto('/absent', 404);
    assert.equal(await goto(urls.setup, 404), missing);
    await page.getByRole('heading', { name: '找不到这个页面' }).waitFor();
  });
});

test('EV18.agent-local W.setup: request-bound own-agent entry is not Slack or hosted setup', { timeout: 30_000 }, async (t) => {
  await connectBrowser(t, async ({ fixture: f, page, goto, capture, useToken }) => {
    const x = f.agents!;
    const { detail, guide } = x.urls;
    await goto(detail);
    const entry = page.getByRole('link', { name: '连接自己的助手' });
    await entry.press('Enter');
    await page.getByRole('heading', { name: '连接自己的助手' }).waitFor();
    assert.equal(page.url(), f.origin + guide);
    assert.match(await page.locator('header').innerText(), new RegExp(`请求 ${x.root.id}\\b`));
    await page.getByText(/使用或转发前，必须独立确认接收者有权读取完整讨论串/).waitFor();
    assert.equal(await page.locator('form, input, a[href*="/setup/"]').count(), 0);
    assert.equal(await page.getByRole('button').count(), 1);
    await capture('ev18-setup-entry');
    await page.getByRole('link', { name: '返回请求' }).press('Enter');
    await entry.waitFor();
    assert.equal(page.url(), f.origin + detail);
    await useToken(f.tokens.reviewer);
    await goto(detail);
    assert.equal(await entry.count(), 0);
    const missing = await goto('/absent', 404);
    assert.equal(await goto(guide, 404), missing);
  }, { agents: true });
});
