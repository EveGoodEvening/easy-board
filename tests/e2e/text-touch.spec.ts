import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Locator, Page } from 'playwright';
import { captureDeskSurface, deskLoopback, launchDeskEvidenceBrowser, useDeskCookie } from '../support/desk-loopback.js';

async function reachable(target: Locator, name: string) {
  await target.scrollIntoViewIfNeeded();
  const geometry = await target.evaluate((el) => {
    const { left, right, top, bottom, width, height } = el.getBoundingClientRect();
    const viewport = window.visualViewport!;
    const middle = (top + bottom) / 2;
    return {
      height,
      fits: width > 2 && left >= viewport.offsetLeft && right <= viewport.offsetLeft + viewport.width + 0.5 &&
        top >= viewport.offsetTop && bottom <= viewport.offsetTop + viewport.height + 0.5,
      hittable: [left + 1, (left + right) / 2, right - 1].every((x) => {
        const hit = document.elementFromPoint(x, middle);
        return hit !== null && el.contains(hit);
      }),
    };
  });
  assert(geometry.height >= 44 && geometry.fits && geometry.hittable, `${name}: ${JSON.stringify(geometry)}`);
}

async function writeDraft(page: Page, draft: Locator, name: string, [first, second]: [string, string]) {
  await reachable(draft, name);
  await draft.tap();
  assert(await draft.evaluate((el) => el === document.activeElement), `${name}: touch did not focus the draft`);
  await page.keyboard.insertText(first);
  await page.keyboard.press('Enter');
  await page.keyboard.insertText(second);
  const text = `${first}\n${second}`;
  assert.equal(await draft.inputValue(), text);
  return text;
}

async function choosePrivacy(form: Locator, page: Page, name: string, noSync: boolean) {
  const control = page.getByRole('checkbox', { name, exact: true });
  const label = form.locator('label').filter({ has: control });
  await reachable(label, name);
  assert(await control.isChecked(), `${name}: not selected by default`);
  await label.tap();
  assert.equal(await control.isChecked(), false);
  if (noSync) {
    await label.tap();
    assert(await control.isChecked());
  }
  return control;
}

async function tapRead(page: Page, link: Locator, label: string, url: string) {
  await link.waitFor();
  assert.equal(await link.evaluate((el: HTMLAnchorElement) => el.href), url);
  await reachable(link, label);
  const [response] = await Promise.all([
    page.waitForResponse((res) => res.url() === url && res.request().isNavigationRequest()),
    link.tap(),
  ]);
  assert.equal(response.status(), 200);
}

test('M.text W.mobile: signed-in Home create and detail reply by native touch', { timeout: 45_000 }, async (t) => {
  const browser = await launchDeskEvidenceBrowser(t);
  try {
    for (const width of [390, 320]) await t.test(`${width} × 844`, async (t) => {
      const f = await deskLoopback(t, { commands: 'local-compose', create: true });
      const createPath = f.commands!.createPaths!.shared;
      const lostAck = width === 390;
      if (lostAck) f.changeCommandFault(({ kind }) => {
        if (kind === 'create' || kind === 'reply') throw new Error('local acknowledgement lost after the Board write');
      });
      let replyPath: string | undefined;
      const context = await browser.newContext({
        viewport: { width, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce', locale: 'zh-CN',
      });
      try {
        await useDeskCookie(context, f.tokens.reader);
        const errors: string[] = [];
        await context.route('**/*', (route) => {
          const { origin, pathname, search } = new URL(route.request().url());
          const method = route.request().method();
          if (origin === f.origin && (method === 'GET' ||
            (method === 'POST' && !search && (pathname === createPath || pathname === replyPath)))) return route.continue();
          errors.push(`${method} ${origin}${pathname}`);
          return route.abort();
        });
        const page = await context.newPage();
        page.setDefaultTimeout(4000);
        page.on('pageerror', (error) => errors.push(error.message));
        const capture = (stage: string) => captureDeskSurface(page, `m-text-${width}-${stage}`, width);
        const assertMobile = async () => assert.deepEqual(await page.evaluate(() => ({
          size: [document.documentElement.clientWidth, innerHeight],
          visualWidth: window.visualViewport?.width,
          coarse: matchMedia('(pointer: coarse)').matches,
          touch: navigator.maxTouchPoints > 0,
          scrollX,
          overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        })), { size: [width, 844], visualWidth: width, coarse: true, touch: true, scrollX: 0, overflow: false });
        const submission = (path: string) => {
          const posts = f.requests.filter((request) => request.method === 'POST' && request.path === path);
          assert.deepEqual(posts.map(({ command }) => command?.phase), lostAck ? ['prepare', 'send', 'reconcile'] : ['prepare', 'send']);
          const id = posts[1]?.command?.submissionId;
          assert(id, 'missing original submission ID');
          if (lostAck) assert.equal(posts[2]?.command?.submissionId, id);
          return id;
        };
        async function recover(form: Locator, draft: Locator, text: string, privacy: Locator, selected: boolean, path: string) {
          if (!lostAck) return;
          await form.getByText('结果未确认。请检查原提交，不要重新发送。', { exact: true }).waitFor();
          assert.equal(await draft.inputValue(), text);
          assert.equal(await privacy.isChecked(), selected);
          assert.deepEqual(f.requests.filter(r => r.path === path && r.method === 'POST').map(r => r.command?.phase), ['prepare', 'send']);
          const check = form.getByRole('button', { name: '检查原提交', exact: true });
          await reachable(check, '检查原提交');
          await check.press('Enter');
        }
        async function required(submit: Locator, draft: Locator) {
          const count = f.requests.filter(r => r.method === 'POST').length;
          await submit.tap();
          assert(await draft.evaluate((el: HTMLTextAreaElement) => el.validity.valueMissing && el === document.activeElement));
          assert.equal(f.requests.filter(r => r.method === 'POST').length, count, 'an empty native form must not send');
        }

        assert.equal((await page.goto(f.origin))?.status(), 200);
        const create = page.locator('#desk-create');
        const createDraft = create.getByRole('textbox', { name: '新建请求', exact: true });
        const space = create.getByRole('combobox', { name: '创建空间', exact: true });
        const createSubmit = create.getByRole('button', { name: '创建请求', exact: true });
        const title = `手机上的文本请求 ${width}`;
        assert(await createSubmit.isDisabled());
        await assertMobile();
        await reachable(space, '创建空间');
        assert.equal(await space.inputValue(), '');
        await space.press('ArrowDown');
        assert.equal(await space.inputValue(), f.spaces.shared.id);
        await required(createSubmit, createDraft);
        const rootText = await writeDraft(page, createDraft, '新建请求', [title, '  记录手机上的显示问题 🙂  ']);
        const rootNoSync = width === 390;
        const rootPrivacy = await choosePrivacy(create, page, '不同步此请求', rootNoSync);
        await reachable(createSubmit, '创建请求');
        await capture('create-expanded');
        await createSubmit.tap();
        await recover(create, createDraft, rootText, rootPrivacy, rootNoSync, createPath);
        await create.getByRole('status').getByText('已确认创建请求。', { exact: true }).waitFor();
        assert.equal(await createDraft.inputValue(), rootText);
        assert.equal(await space.inputValue(), f.spaces.shared.id);
        assert.equal(await rootPrivacy.isChecked(), rootNoSync);
        assert.equal(await page.url(), `${f.origin}/`);

        const created = await f.sdk.posted(submission(createPath));
        const detailPath = `${createPath}/${created.id}`;
        const detailURL = f.origin + detailPath;
        replyPath = `${detailPath}/replies`;
        assert.deepEqual(f.writeCalls, ['createTask']);
        await capture('create-confirmed');
        await tapRead(page, create.getByRole('link', { name: '读取已创建的请求', exact: true }), '读取已创建的请求', detailURL);
        await page.getByRole('heading', { level: 1, name: new RegExp(title, 'u') }).waitFor();
        await assertMobile();
        const timeline = page.locator('.timeline');
        assert.deepEqual(await timeline.locator('.copy').allTextContents(), [rootText]);
        const reply = page.locator('#desk-reply');
        const replyDraft = reply.getByRole('textbox', { name: '补充说明', exact: true });
        const replySubmit = reply.getByRole('button', { name: '提交补充说明', exact: true });
        await required(replySubmit, replyDraft);
        const replyText = await writeDraft(page, replyDraft, '补充说明', ['手机上的普通回复', '  已补充复现细节 🙂  ']);
        const replyNoSync = !rootNoSync;
        const replyPrivacy = await choosePrivacy(reply, page, '不同步这条补充说明', replyNoSync);
        await reachable(replySubmit, '提交补充说明');
        await capture('reply-expanded');
        await replySubmit.tap();
        await recover(reply, replyDraft, replyText, replyPrivacy, replyNoSync, replyPath);
        await reply.getByRole('status').getByText('已确认补充说明。', { exact: true }).waitFor();
        assert.equal(await replyDraft.inputValue(), replyText);
        assert.equal(await replyPrivacy.isChecked(), replyNoSync);
        await capture('reply-confirmed');
        await tapRead(page, reply.getByRole('link', { name: '重新读取工作记录', exact: true }), '重新读取工作记录', detailURL);
        await timeline.getByText('回复', { exact: true }).waitFor();
        assert.deepEqual(await timeline.locator('.copy').allTextContents(), [rootText, replyText]);
        await assertMobile();
        await capture('detail-reread');

        const posted = await f.sdk.posted(submission(replyPath));
        const read = await f.sdk.thread(created.id, { after: created.id, limit: 32 });
        assert.deepEqual([read.message.id, read.message.channel, read.message.text, read.message.noSync, read.message.task?.needs],
          [created.id, f.spaces.shared.id, rootText, rootNoSync, []]);
        assert.deepEqual(read.replies.map(({ id, re, channel, text, noSync }) => [id, re, channel, text, noSync]),
          [[posted.id, created.id, f.spaces.shared.id, replyText, replyNoSync]]);
        assert.deepEqual(f.requests.filter(({ method }) => method === 'POST').map(({ path }) => path),
          lostAck ? [createPath, createPath, createPath, replyPath, replyPath, replyPath] : [createPath, createPath, replyPath, replyPath]);
        assert.deepEqual(f.writeCalls, ['createTask', 'post']);
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
        await f.joinPages();
        await f.joinCommands();
      }
    });
  } finally { await browser.close(); }
});
