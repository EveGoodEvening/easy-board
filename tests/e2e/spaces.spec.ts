import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Locator } from 'playwright';
import { captureDeskSurface, connectBrowser, connectFixture, deskLoopback, launchDeskEvidenceBrowser,
  useDeskCookie } from '../support/desk-loopback.js';

test('W.spaces: mapped audience and disclosure rotation leave the authorized Board unchanged', { timeout: 30_000 }, async (t) => {
  await connectBrowser(t, async ({ fixture: f, page, goto, useToken, capture, narrow }) => {
    const { urls, tokens } = f;
    await goto(urls.shared);
    const audience = page.getByRole('region', { name: '连接', exact: true });
    const board = page.getByRole('region', { name: '看板 4' });
    const originalBoard = await board.innerHTML();
    assert.match(await audience.innerText(), /#mapped-fixture[\s\S]*73 人[\s\S]*Board Desk 的权限设置在 Slack 里不生效/);
    assert.deepEqual(await board.getByRole('heading', { level: 3 }).allTextContents(), ['待接单 1', '进行中 1', '等人 1', '已结束 1']);
    const d1 = await audience.locator('p').allTextContents();
    await page.getByRole('link', { name: '分享与同步范围' }).click();
    const modal = page.getByRole('dialog', { name: '分享与同步范围' });
    await modal.waitFor();
    assert.deepEqual(await modal.locator('p').allTextContents(), d1);
    await goto(urls.shared);
    for (const width of [1440, 390, 320]) {
      if (width !== 1440) await narrow(width);
      await capture(`spaces-audience-${width}`);
    }
    const snapshot = f.snapshot();
    for (const expired of [true, false]) {
      f.publishConnect({ ...snapshot, observations: { ...snapshot.observations, audience: expired
        ? [{ ...snapshot.observations.audience[0]!, validUntil: connectFixture.now }] : [],
      } });
      const raw = await goto(urls.shared);
      await audience.getByText(expired ? '人数已过期' : '人数未知').waitFor();
      assert.doesNotMatch(raw, /73 人|公开频道|共享频道|#candidate-fixture|17 人|双向|送达|\/invite @/);
      assert.equal(await board.innerHTML(), originalBoard);
    }
    f.publishConnect();
    const revoked = await page.reload();
    assert.equal(revoked?.status(), 200);
    assert.doesNotMatch(await revoked!.text(), /#mapped-fixture|#candidate-fixture|href="\/spaces\/work\/(sharing|connections|setup)/);
    assert.equal(await board.innerHTML(), originalBoard);
    assert.equal(await audience.count(), 0);
    f.publishConnect(snapshot);
    const integration = /#mapped-fixture|#candidate-fixture|73 人|空间连接|Board Desk 的权限设置在 Slack 里不生效|href="[^" ]+\/(?:sharing|connections\/slack|setup\/slack)"/;
    // Keep the granted reader while changing only the selected space.
    const empty = await goto(urls.empty);
    assert.match(empty, /这个空间还没有请求/);
    assert.doesNotMatch(empty, integration);
    const missing = await goto('/absent', 404);
    assert.equal(await goto(`${urls.empty}/sharing`, 404), missing);
    await useToken(tokens.reviewer);
    for (const path of [urls.shared, urls.restricted]) {
      const raw = await goto(path);
      assert.doesNotMatch(raw, integration);
      assert.equal(await audience.count(), 0);
    }
    assert.equal(await goto(urls.sharing, 404), missing);
  });
});

test('D-3.a W.spaces: desktop keyboard save, warm independent reader and original-form failure settlement',
  { timeout: 45_000 }, async (t) => {
    const f = await deskLoopback(t, { rename: true });
    const s = f.settings!;
    const { shared, restricted } = f.spaces;
    const path = `${f.urls.shared}/settings`;
    const target = f.origin + path;
    const before = await s.read(shared.id);
    const sibling = await s.read(restricted.id, f.tokens.reviewer);
    assert(before.kind === 'present' && before.value.template && sibling.kind === 'present');
    const readBoard = async () => {
      const channels = await f.sdk.channels();
      const threads = await Promise.all([s.root.id, f.values.waiting, f.values.secret].map((id) => f.sdk.thread(id, { after: id })));
      assert(threads[0]!.replies.length > 0);
      return { channels, threads };
    };
    const boardBefore = await readBoard();
    const browser = await launchDeskEvidenceBrowser(t);
    try {
      const admin = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const member = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const failures: string[] = [];
      const writes: unknown[] = [];
      try {
        const adminToken = await s.newAdminSession();
        const memberToken = await s.newMemberSession();
        assert.notEqual(adminToken, memberToken);
        await useDeskCookie(admin, adminToken);
        await useDeskCookie(member, memberToken);
        for (const context of [admin, member]) {
          await context.route('**/*', async (route) => {
            const req = route.request();
            if (req.method() === 'GET' && new URL(req.url()).origin === f.origin) return route.continue();
            if (context === admin && req.method() === 'POST' && req.url() === target) {
              writes.push(req.postDataJSON());
              return route.continue();
            }
            failures.push(`${req.method()} ${req.url()}`);
            await route.abort();
          });
          context.on('page', (page) => page.on('pageerror', (error) => failures.push(error.message)));
        }
        const editor = await admin.newPage();
        const second = await admin.newPage();
        const reader = await member.newPage();
        async function goto(page: typeof reader, path: string) {
          const response = await page.goto(f.origin + path);
          assert.equal(response?.status(), 200, path);
        }
        async function tabTo(locator: Locator) {
          await locator.waitFor();
          for (let i = 0; i < 24; i++) {
            if (await locator.evaluate((element) => document.activeElement === element)) return;
            await locator.page().keyboard.press('Tab');
          }
          assert.fail('Tab never reached the expected control');
        }
        async function row() {
          const observed = await s.read(shared.id, memberToken);
          assert(observed.kind === 'present');
          return observed.value;
        }
        const title = '协作 <改名> & "复核"';
        const readName = async (name: string) => {
          for (const [index, p] of ['/', f.urls.shared, s.root.path].entries()) {
            await goto(reader, p);
            await reader.getByRole('navigation', { name: '主导航' }).getByRole('link', { name, exact: true }).waitFor();
            assert.equal(await reader.getByRole('link', { name: '空间设置', exact: true }).count(), 0);
            if (index === 0) {
              assert.equal(await reader.title(), '首页 · Board Desk');
              assert.equal(await reader.locator('select[name="space"] option[value="work"]').textContent(), name);
              await reader.locator('article .meta').filter({ hasText: name }).first().waitFor();
            } else if (index === 1) {
              await reader.getByRole('heading', { name, level: 1, exact: true }).waitFor();
              await reader.locator('article .meta').filter({ hasText: name }).first().waitFor();
            } else {
              assert.equal(await reader.getByRole('link', { name: `返回${name}`, exact: true }).getAttribute('href'), f.urls.shared);
              await reader.getByRole('complementary', { name: '请求背景' }).getByText(name, { exact: true }).waitFor();
              assert.equal(await reader.getByRole('heading', { level: 1 }).textContent(), boardBefore.threads[0]!.message.text);
            }
          }
        };
        await readName(shared.title);
        await goto(second, path);
        await goto(editor, f.urls.shared);
        const entry = editor.getByRole('link', { name: '空间设置', exact: true });
        await tabTo(entry);
        await Promise.all([editor.waitForURL(target), editor.keyboard.press('Enter')]);
        assert.equal(await editor.title(), '空间设置 · Board Desk');
        const input = editor.getByRole('textbox', { name: '空间名称' });
        const save = editor.getByRole('button', { name: '保存名称' });
        const form = editor.locator('#desk-space-name');
        const status = editor.locator('#desk-space-name-status');
        await tabTo(input);
        assert.equal(await input.inputValue(), shared.title);
        await editor.keyboard.press('Control+a');
        await editor.keyboard.insertText(title);
        await tabTo(save);
        const held = s.pause('before', 'edit');
        try {
          await editor.keyboard.press('Enter');
          const request = await held.entered;
          assert.equal(request?.path, path);
          assert.equal(request?.kind, 'fetch');
          await editor.getByText('正在保存…', { exact: true }).waitFor();
          assert.equal(await form.getAttribute('aria-busy'), 'true');
          assert(await save.isDisabled());
          assert.equal(await status.textContent(), '正在保存…');
          assert.deepEqual(await row(), before.value);
          await captureDeskSurface(editor, 'd3a-settings-busy');
        } finally { held.release(); }
        await editor.getByText('名称已保存', { exact: true }).waitFor();
        assert.equal(await form.count(), 0);
        assert.deepEqual(await row(), { ...before.value, displayName: title, revision: before.value.revision + 1n });
        assert.deepEqual(writes, [{ settingsId: before.value.settingsId, revision: String(before.value.revision), displayName: title }]);
        await captureDeskSurface(editor, 'd3a-settings-saved');
        await readName(title);
        await captureDeskSurface(reader, 'd3a-member-detail');
        await goto(reader, '/?space=work');
        assert.equal(await reader.locator('select[name="space"]').inputValue(), shared.id);
        await captureDeskSurface(reader, 'd3a-member-home');
        await goto(reader, f.urls.shared);
        await captureDeskSurface(reader, 'd3a-member-space');
        const peer = await s.read(restricted.id, adminToken);
        assert(peer.kind === 'present');
        assert.deepEqual(peer.value, sibling.value);
        assert.deepEqual(await readBoard(), boardBefore);
        assert.deepEqual(f.writeCalls, []);

        await second.getByRole('textbox', { name: '空间名称' }).fill('不能覆盖较新的名称');
        await second.getByRole('button', { name: '保存名称' }).click();
        await second.getByText('空间设置已更改，请重新读取并核对名称。', { exact: true }).waitFor();
        assert.equal(await second.locator('#desk-space-name-status').getAttribute('role'), 'status');
        assert(await second.getByRole('button', { name: '保存名称' }).isDisabled());
        assert.equal(await second.getByRole('textbox', { name: '空间名称' }).inputValue(), '不能覆盖较新的名称');
        assert.equal((await row()).displayName, title);
        await captureDeskSurface(second, 'd3a-settings-conflict');
        await editor.getByRole('link', { name: '重新读取空间设置' }).click();
        await input.waitFor();
        assert.equal(await input.inputValue(), title);

        for (const [phase, message, name] of [
          ['before', '未能保存名称，请重新读取。', '失败不写入'],
          ['after', '保存结果未确认，请重新读取；不要重复提交。', '已提交，但回执丢失'],
        ] as const) {
          const beforeTry = await row();
          const index: number = writes.length;
          const hold = s.pause(phase, 'edit', { fail: true });
          try {
            await input.fill(name);
            await save.click();
            await hold.entered;
          } finally { hold.release(); }
          await editor.getByText(message, { exact: true }).waitFor();
          assert(await save.isDisabled());
          assert.equal(await input.inputValue(), name);
          assert.deepEqual(await row(), phase === 'before' ? beforeTry : {
            ...beforeTry, displayName: name, revision: beforeTry.revision + 1n,
          });
          assert.equal(writes.length, index + 1);
          await captureDeskSurface(editor, `d3a-settings-${phase === 'before' ? 'failed' : 'unknown'}`);
          await editor.getByRole('link', { name: '重新读取空间设置' }).click();
          await input.waitFor();
        }
        assert.equal(await input.inputValue(), '已提交，但回执丢失');
        await readName('已提交，但回执丢失');

        const truncated = f.rewriteNextPage(({ path: p, method }) => p === path && method === 'POST', (wire) => ({
          ...wire, bytes: wire.bytes.subarray(0, -2),
        }));
        await input.fill('回执不完整的真实改名');
        await save.click();
        assert.equal((await truncated).status, 200);
        await editor.getByText('保存结果未确认，请重新读取；不要重复提交。', { exact: true }).waitFor();
        assert.equal((await row()).displayName, '回执不完整的真实改名');
        assert.equal(writes.length, 5);

        await goto(editor, path);
        const late = f.holdPage(({ path: p, method }) => p === path && method === 'POST', 'body');
        try {
          await input.fill('回执迟到的真实改名');
          await save.click();
          assert.equal((await late.entered).wire.status, 200);
          await editor.getByText('保存结果未确认，请重新读取；不要重复提交。', { exact: true }).waitFor({ timeout: 16_000 });
          assert.equal((await row()).displayName, '回执迟到的真实改名');
        } finally { late.release(); }
        assert.equal(writes.length, 6);

        await goto(editor, path);
        const departing = s.pause('after', 'edit');
        try {
          await input.fill('离开前已经提交');
          await save.click();
          await departing.entered;
          await Promise.all([editor.waitForURL(f.origin + f.urls.shared), editor.getByRole('link', { name: '返回空间' }).click()]);
        } finally { departing.release(); }
        await s.join();
        await editor.getByRole('heading', { level: 1, name: '离开前已经提交' }).waitFor();
        assert.equal(await status.count(), 0);
        assert.equal((await row()).displayName, '离开前已经提交');

        await goto(editor, path);
        await f.auth.revokeSession(adminToken);
        await input.fill('会话撤销后不能提交');
        await save.click();
        await editor.getByRole('heading', { name: '找不到这个页面' }).waitFor();
        assert.equal(await input.count(), 0);
        assert.equal(await editor.getByRole('navigation', { name: '主导航' }).count(), 0);
        assert.equal((await row()).displayName, '离开前已经提交');
        await captureDeskSurface(editor, 'd3a-settings-denied');
        assert.equal(writes.length, 8);

        const previous = await row();
        const multiline = '既有名称\n第二行';
        assert.equal((await s.edit(shared.id, previous, {
          schemaVersion: 1, displayName: multiline, template: previous.template,
        })).kind, 'edited');
        const existing = { ...previous, displayName: multiline, revision: previous.revision + 1n };
        await useDeskCookie(admin, await s.newAdminSession());
        await goto(editor, path);
        await editor.getByText('当前名称无法在单行输入框中编辑。请输入新的单行名称。', { exact: true }).waitFor();
        assert.equal(await input.inputValue(), '');
        assert.equal(await input.getAttribute('required'), '');
        assert.deepEqual(await row(), existing, 'opening the editor must not normalize the existing row');
        await tabTo(save);
        await editor.keyboard.press('Enter');
        assert.equal(await input.evaluate((element: HTMLInputElement) => element.validity.valueMissing), true);
        assert.equal(writes.length, 8);
        await captureDeskSurface(editor, 'd3a-settings-explicit-replacement');
        const replacement = '明确替换后的单行名称';
        await input.fill(replacement);
        await tabTo(save);
        await editor.keyboard.press('Enter');
        await editor.getByText('名称已保存', { exact: true }).waitFor();
        assert.deepEqual(writes.slice(8), [{
          settingsId: existing.settingsId, revision: String(existing.revision), displayName: replacement,
        }]);
        assert.deepEqual(await row(), { ...existing, displayName: replacement, revision: existing.revision + 1n });
        await readName(replacement);
        assert.deepEqual(await readBoard(), boardBefore);
        assert.deepEqual(f.writeCalls, []);
        assert.deepEqual(failures, []);
      } finally {
        await Promise.all([admin.close(), member.close()]);
        await s.join();
      }
    } finally { await browser.close(); }
  });
