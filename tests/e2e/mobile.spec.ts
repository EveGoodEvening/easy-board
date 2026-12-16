import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectBrowser, fillCreate, nativeDeskFiles } from '../support/desk-loopback.js';

test('LAF9 W.mobile local supporting: native file controls on Home and reply at 390 and 320 pixels',
  { timeout: 30_000 }, async (t) => {
    const files = await nativeDeskFiles(t, Array.from({ length: 11 }, (_, i) => ({
      name: `附件-${i + 1}.bin`, bytes: Buffer.from([0xff, 0, i]),
    })));
    await connectBrowser(t, async ({ fixture: f, page, goto, narrow, capture }) => {
      for (const surface of ['create', 'reply'] as const) {
        const creating = surface === 'create';
        await goto(creating ? '/' : f.commands!.other.path);
        const value = ' 用户草稿，选择附件时保留\n下一行 ';
        const form = creating ? await fillCreate(page, f.spaces.shared.id, value) : page.locator('#desk-reply');
        const draft = form.locator('textarea');
        if (!creating) await draft.fill(value);
        const input = form.getByLabel('选择附件');
        const order = form.getByLabel('已选附件顺序');
        const submit = form.locator('button[name="submitDraft"]');
        await narrow(390);
        await input.focus();
        assert(await input.evaluate((el) => el === document.activeElement));
        await input.setInputFiles(files.slice(0, 2).map(({ path }) => path));
        await form.getByRole('button', { name: '上移附件' }).press('Enter');
        assert.deepEqual(await order.locator('option').allTextContents(), ['1. 附件-2.bin · 3 字节', '2. 附件-1.bin · 3 字节']);
        await capture(`laf9-mobile-${surface}-390-selected`);
        await input.setInputFiles(files.map(({ path }) => path));
        await form.getByText('所选附件不符合本地限制，未添加。请调整后重新选择。').waitFor();
        assert.equal(await submit.isEnabled(), false);
        assert.equal(await order.locator('option').count(), 2);
        assert.equal(await input.evaluate((el: HTMLInputElement) => el.files?.length), 0);
        await narrow(320);
        await capture(`laf9-mobile-${surface}-320-over-limit`);
        await order.selectOption('0');
        await form.getByRole('button', { name: '移除附件' }).tap();
        assert(await submit.isEnabled());
        assert.deepEqual(await order.locator('option').allTextContents(), ['1. 附件-1.bin · 3 字节']);
        await draft.press('Control+Home');
        await draft.press('Shift+ArrowRight');
        assert.deepEqual(await draft.evaluate((el: HTMLTextAreaElement) => [el.value, el.selectionStart, el.selectionEnd]), [value, 0, 1]);
        assert(await form.locator('[name="noSync"]').isChecked());
        assert.deepEqual(f.requests.filter(({ method }) => method === 'POST'), []);
        assert.deepEqual(f.writeCalls, []);
        await capture(`laf9-mobile-${surface}-320-corrected`);
      }
    }, { commands: 'local-compose', create: true });
  });
