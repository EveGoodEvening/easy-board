import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import type { MessageView } from '@vercel/board';
import { chromium, type Locator, type Page } from 'playwright';
import { captureDeskSurface, connectBrowser, deskLoopback, fillCreate, launchDeskEvidenceBrowser, nativeDeskFiles,
  openPausedDeskPage, pasteDeskText, proveNativeDownloads, useDeskCookie } from '../support/desk-loopback.js';
import { cliActor, withStockBoardCli } from '../support/stock-board-cli.js';

const profile = { commands: 'local-compose', create: true } as const;
const text = '  创建：真正在 Board 存储 🙂\n换行和尾部空格  ';
const createReadbackHelp = '打开这条请求，查看接单状态和结果。';

function observed<T>(value: Promise<T>, label: string) {
  return Promise.race([value, once(AbortSignal.timeout(6000), 'abort').then(() => assert.fail(label))]);
}

test('LC1/LC10 W.compose: filtered Home, ordered cross-space prerequisites, lost ACK and same-ID readback', { timeout: 25_000 }, async (t) => {
  const f = await deskLoopback(t, profile);
  const { root, other, restricted, createPaths } = f.commands!;
  const path = createPaths!.shared;
  const home = '/?space=' + encodeURIComponent(f.spaces.empty.id);
  const browser = await launchDeskEvidenceBrowser(t);
  const h = await openPausedDeskPage(browser, f.origin, f.tokens.reviewer, f.commands!.paths);
  const { page } = h;
  try {
    f.changeCommandFault(({ kind }) => { if (kind === 'create') throw new Error('lost genuine create ACK'); });
    assert.equal((await page.goto(f.origin + home))?.status(), 200);
    await page.getByText('没有符合筛选条件的请求').waitFor();
    await page.getByRole('button', { name: '导出 CSV 时中文乱码' }).tap();
    assert.equal(await page.locator('#draft').inputValue(), '导出 CSV 时中文乱码');
    assert.equal(h.requests.length, 1);
    const form = await fillCreate(page, f.spaces.shared.id, text, [root.id, other.id, restricted.id]);
    const target = form.locator('[name="target"]');
    const order = form.locator('[name="order"]');
    const privacy = form.locator('[name="noSync"]');
    assert.deepEqual(await target.locator('option').evaluateAll((nodes) => nodes.map((node) => (node as HTMLOptionElement).value)),
      ['', f.spaces.shared.id, f.spaces.empty.id]);
    await order.selectOption(restricted.id);
    await form.getByRole('button', { name: '上移', exact: true }).press('Enter');
    await form.getByRole('button', { name: '下移', exact: true }).press('Enter');
    await form.getByRole('button', { name: '移除前置请求' }).press('Enter');
    await form.locator('[name="need"]').selectOption(restricted.id);
    await form.getByRole('button', { name: '添加前置请求' }).press('Enter');
    await form.getByRole('button', { name: '上移', exact: true }).press('Enter');
    const needs = [root.id, restricted.id, other.id];
    assert.deepEqual(await order.locator('option').evaluateAll((nodes) => nodes.map((node) => (node as HTMLOptionElement).value)), needs);
    assert(await privacy.isChecked());
    await privacy.uncheck();
    const draft = form.locator('#draft');
    await draft.press('Control+Home');
    await draft.press('Shift+ArrowRight');
    assert.deepEqual(await draft.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd]), [0, 1]);
    await captureDeskSurface(page, 'lc-create-desktop');
    await captureDeskSurface(page, 'lc-create-390', 390);
    await page.setViewportSize({ width: 320, height: 844 });
    await form.getByRole('button', { name: '创建请求' }).tap();
    await form.getByText('结果未确认。请检查原提交，不要重新发送。').waitFor();
    assert.equal(await form.getByText(createReadbackHelp, { exact: true }).isVisible(), false);
    assert.equal(await draft.inputValue(), text);
    assert.equal(await privacy.isChecked(), false);
    assert.equal(await target.inputValue(), f.spaces.shared.id);
    assert.equal(page.url(), f.origin + home);
    const send = h.requests.find(({ command }) => command?.phase === 'send')!;
    assert.equal(send.path, path);
    const id = send.command!.submissionId!;
    const landed = await f.sdk.posted(id);
    const detail = (await f.sdk.thread(landed.id, { limit: 1 })).message;
    assert.deepEqual([detail.id, detail.text, detail.noSync, detail.channel, detail.task?.needs, detail.task?.owner],
      [landed.id, text, false, f.spaces.shared.id, needs, (await f.sdk.me()).actor]);
    assert.equal(await page.locator('#content').getByText(/真正在 Board/u).count(), 0);
    await captureDeskSurface(page, 'lc-create-unknown-320', 320);
    await form.getByRole('button', { name: '检查原提交' }).press('Enter');
    await form.getByText('已确认创建请求。').waitFor();
    await form.getByText(createReadbackHelp, { exact: true }).waitFor({ state: 'visible' });
    assert.deepEqual(h.requests.flatMap(({ command }) => command ? [[command.phase, command.submissionId]] : []),
      [['prepare', undefined], ['send', id], ['reconcile', id]]);
    assert.deepEqual(f.requests.at(-1)?.commandOps, [{ kind: 'me' }, { kind: 'posted', id },
      { kind: 'receipt', id: landed.id, after: undefined, limit: 1 }]);
    await form.getByRole('link', { name: '读取已创建的请求' }).press('Enter');
    await page.waitForURL(f.origin + path + '/' + landed.id);
    assert((await page.locator('.timeline .copy').allTextContents()).includes(text));
    assert.deepEqual(f.writeCalls, ['createTask']);
    assert.deepEqual(h.errors, []);
    t.diagnostic(JSON.stringify(h.requests));
  } finally {
    await h.context.close();
    await f.joinPages();
    await f.joinCommands();
    await browser.close();
  }
});

test('LC1 W.compose: genuinely empty Home creates in its one writable space', { timeout: 15_000 }, async (t) => {
  const f = await deskLoopback(t, profile);
  const { id: channel } = f.spaces.empty;
  const createPath = f.commands!.createPaths!.empty;
  const postTrace = (requests: readonly Pick<(typeof f.requests)[number], 'method' | 'path' | 'command'>[]) =>
    requests.filter(({ method }) => method === 'POST').map(({ path, command }) => [path, command?.phase, command?.submissionId]);
  const browser = await launchDeskEvidenceBrowser(t);
  try {
    const h = await openPausedDeskPage(browser, f.origin, f.tokens.empty, f.commands!.paths);
    try {
      const { page } = h;
      assert.deepEqual((await f.sdk.tasks.list({ channel, state: 'all' })).tasks, []);
      assert.equal((await page.goto(f.origin))?.status(), 200);
      await page.getByRole('heading', { name: '还没有请求', exact: true }).waitFor();
      const form = page.locator('#desk-create');
      const draft = form.getByRole('textbox', { name: '新建请求', exact: true });
      const target = form.getByRole('combobox', { name: '创建空间', exact: true });
      const privacy = form.getByRole('checkbox', { name: '不同步此请求', exact: true });
      const example = '导出 CSV 时中文乱码';
      assert.equal(await draft.inputValue(), '');
      await form.getByRole('button', { name: example, exact: true }).press('Enter');
      assert.equal(await draft.inputValue(), example);
      assert(await draft.evaluate((node) => node === document.activeElement), 'the mounted draft must receive focus');

      assert.deepEqual(await target.locator('option').evaluateAll((nodes) =>
        nodes.map((node) => (node as HTMLOptionElement).value)), ['', channel]);
      assert.deepEqual(await target.selectOption(channel), [channel]);
      assert.deepEqual(await form.locator('[name="need"] option').evaluateAll((nodes) =>
        nodes.map((node) => (node as HTMLOptionElement).value)), ['']);
      assert.equal(await form.locator('[name="order"] option').count(), 0);
      const marker = '：复现 ';
      const suffix = marker + '🙂'.repeat((10_000 - example.length - marker.length) / 2);
      const atLimit = example + suffix;
      assert.equal(atLimit.length, 10_000);
      await draft.press('End');
      await page.keyboard.insertText(suffix);
      assert(await draft.inputValue() === atLimit, 'native input must append to the selected example');
      assert(await privacy.isChecked());
      assert.deepEqual(postTrace(h.requests), []);
      assert.deepEqual(postTrace(f.requests), []);
      assert.deepEqual(f.writeCalls, []);

      const [response] = await Promise.all([
        page.waitForResponse((response) => response.url() === f.origin + createPath &&
          response.request().method() === 'POST' && response.request().postDataJSON()?.phase === 'send'),
        form.getByRole('button', { name: '创建请求', exact: true }).press('Enter'),
      ]);
      await form.getByText('已确认创建请求。', { exact: true }).waitFor();
      const send = h.requests.find(({ command }) => command?.phase === 'send')?.command;
      assert(send?.submissionId);
      const { id } = await f.sdk.posted(send.submissionId);
      assert.equal(response.status(), 200);
      const { result } = await response.json() as { result: unknown };
      assert.deepEqual(result, { kind: 'confirmed', id });
      const detailPath = `${createPath}/${id}`;
      const readback = form.getByRole('link', { name: '读取已创建的请求', exact: true });
      assert.equal(await readback.getAttribute('href'), detailPath);
      await readback.press('Enter');
      await page.waitForURL(f.origin + detailPath);

      const { message, replies } = await f.sdk.thread(id, { after: id });
      assert(!message.deleted && message.task);
      assert.deepEqual([message.id, message.channel, message.re, message.noSync, message.task.needs],
        [id, channel, null, true, []]);
      assert(message.text === atLimit, 'the exact Board root must carry the edited 10,000-unit example');
      assert.deepEqual(replies, []);
      assert.deepEqual((await f.sdk.tasks.list({ channel, state: 'all' })).tasks.map(({ message }) => message.id), [id]);
      const expectedPosts = [[createPath, 'prepare', undefined], [createPath, 'send', send.submissionId]];
      assert.deepEqual(postTrace(h.requests), expectedPosts);
      assert.deepEqual(postTrace(f.requests), expectedPosts);
      assert.deepEqual(f.writeCalls, ['createTask']);
      assert.deepEqual(h.errors, []);
    } finally { await h.context.close(); }
    await f.joinPages();
    await f.joinCommands();
  } finally { await browser.close(); }
});

const d4Offer = '去首页发一个请求';

async function d4SpaceOffer(page: Page, origin: string, path: string, { id, title }: { id: string; title: string }) {
  assert.equal((await page.goto(origin + path))?.status(), 200);
  const panel = page.locator('main .panel').filter({
    has: page.getByRole('heading', { name: '这个空间还没有请求', exact: true }),
  });
  await panel.getByText('这个空间目前没有可见请求。', { exact: true }).waitFor();
  await panel.getByText(`在首页的“创建空间”中选择“${title}（${id}）”`, { exact: false }).waitFor();
  const offer = panel.getByRole('link', { name: d4Offer, exact: true });
  assert.equal(await offer.getAttribute('href'), '/');
  for (const attribute of ['target', 'download', 'onclick']) assert.equal(await offer.getAttribute(attribute), null);
  assert.equal(await page.locator('#desk-create, [data-csrf], [data-context], script[data-desk-command]').count(), 0);
  return offer;
}

async function d4Home(page: Page, origin: string, activate: () => Promise<void>) {
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url() === `${origin}/` && r.request().isNavigationRequest() &&
      r.request().frame() === page.mainFrame()),
    activate(),
  ]);
  assert.equal(response.request().method(), 'GET');
  assert.equal(response.request().redirectedFrom(), null);
  assert.equal(response.status(), 200);
  await page.waitForURL(`${origin}/`);
  return d4HomeReady(page);
}

async function d4HomeReady(page: Page) {
  const form = page.locator('#desk-create');
  await form.waitFor();
  const target = form.getByRole('combobox', { name: '创建空间', exact: true });
  const draft = form.getByRole('textbox', { name: '新建请求', exact: true });
  const submit = form.getByRole('button', { name: '创建请求', exact: true });
  assert.equal(await target.inputValue(), '');
  assert.equal(await draft.inputValue(), '');
  assert(await submit.isDisabled());
  assert(!await form.evaluate((node) => node.contains(document.activeElement)));
  return { form, target, draft, submit };
}

// Non-B3 release gate: attest the exact native departure and unanswered GET,
// not pending paint or focus. The combined B3/D4 oracle (including held paint,
// focus and hit assertions) stays in the reviewed d4.patch, blob
// d43a97d3e257bc2f9cefc8fcfab1726d871e8ba2 (D46 bounded replan).
function observeD4Departure(link: HTMLAnchorElement, tag: string) {
  const emit = (kind: 'baseline' | 'keyboard-click' | 'navigate' | 'pagehide', destination?: string) => {
    console.debug(tag, JSON.stringify({ kind, destination, url: location.href, origin: performance.timeOrigin }));
  };
  link.addEventListener('click', event => {
    if (event.isTrusted && event.detail === 0) emit('keyboard-click', link.href);
  }, { passive: true });
  if (!('navigation' in window) || !(window.navigation instanceof EventTarget)) throw new Error('Navigation API unavailable');
  window.navigation.addEventListener('navigate', event => {
    const { sourceElement, destination } = event as Event & {
      sourceElement: Element | null; destination: { url: string; sameDocument: boolean };
    };
    if (event.isTrusted && sourceElement === link && !destination.sameDocument && destination.url === link.href) {
      emit('navigate', destination.url);
    }
  }, { passive: true });
  addEventListener('pagehide', event => { if (event.isTrusted) emit('pagehide'); }, { passive: true });
  const { x, y, width, height } = link.getBoundingClientRect();
  emit('baseline');
  return {
    origin: performance.timeOrigin,
    focused: document.activeElement === link,
    hittable: width > 0 && height > 0 && link.contains(document.elementFromPoint(x + width / 2, y + height / 2)),
  };
}

async function d4HeldHome(t: TestContext, f: Awaited<ReturnType<typeof deskLoopback>>, page: Page, offer: Locator) {
  const source = f.origin + f.urls.empty;
  const destination = `${f.origin}/`;
  const cdp = await page.context().newCDPSession(page);
  try {
    const tag = 'D4 original Space departure';
    type Sample = { kind: string; destination?: string; url: string; origin: number };
    type SourceEvent = { context: number; sample: Sample };
    const baselineEvent = Promise.withResolvers<SourceEvent>();
    const clicked = Promise.withResolvers<SourceEvent>();
    const navigated = Promise.withResolvers<SourceEvent>();
    let retired = false;
    cdp.on('Runtime.consoleAPICalled', ({ executionContextId: context, args }) => {
      if (args[0]?.value !== tag) return;
      const sample = JSON.parse(String(args[1]?.value)) as Sample;
      if (sample.kind === 'baseline') baselineEvent.resolve({ context, sample });
      if (sample.kind === 'pagehide') retired = true;
      if (sample.kind === 'keyboard-click') clicked.resolve({ context, sample });
      if (sample.kind === 'navigate') navigated.resolve({ context, sample });
    });
    const commits: string[] = [];
    cdp.on('Page.frameNavigated', ({ frame }) => { if (!frame.parentId) commits.push(frame.loaderId); });
    await observed(Promise.all([cdp.send('Runtime.enable'), cdp.send('Page.enable')]), 'D4 source subscriptions');
    const { frame: original } = (await observed(cdp.send('Page.getFrameTree'), 'D4 original frame')).frameTree;
    assert.equal(original.url, source);
    await offer.focus();
    const baseline = await offer.evaluate(observeD4Departure, tag);
    const binding = await observed(baselineEvent.promise, 'D4 original execution context');
    assert.equal(binding.sample.url, source);
    assert.equal(binding.sample.origin, baseline.origin);
    assert(baseline.focused && baseline.hittable);

    const hold = f.holdPage(r => r.path === '/' && r.kind === 'navigation' && r.method === 'GET', 'headers');
    const terminal = page.waitForResponse(r => r.url() === destination && r.request().method() === 'GET' &&
      r.request().isNavigationRequest() && r.request().frame() === page.mainFrame(), { timeout: 8500 });
    const input = page.keyboard.press('Enter');
    const joined = Promise.all([input, terminal]);
    void joined.catch(() => {});
    try {
      const [{ request, wire }, click, navigation] = await observed(Promise.all([hold.entered, clicked.promise, navigated.promise]),
        'D4 trusted in-panel Enter and navigation must reach the held GET /');
      for (const { context, sample } of [click, navigation]) {
        assert.deepEqual([context, sample.url, sample.origin, sample.destination],
          [binding.context, source, baseline.origin, destination]);
      }
      assert.equal(wire.status, 200);
      assert.equal(request.status, undefined, 'GET still has no headers');
      assert(!request.closed && !retired);
      assert.equal(page.url(), source);
      assert.deepEqual(commits, []);
      assert.deepEqual(f.requests.filter(({ kind }) => kind === 'navigation').map(({ method, path }) => [method, path]),
        [['GET', f.urls.empty], ['GET', '/']]);
      assert(f.requests.every(({ method }) => method === 'GET'));
      assert.deepEqual(f.writeCalls, []);
    } finally {
      hold.release();
      await observed(Promise.allSettled([input, terminal, f.joinPages()]), 'D4 released GET / did not finish');
    }
    const [, response] = await joined;
    assert.equal(response.status(), 200);
    assert.equal(response.request().redirectedFrom(), null);
    await page.waitForURL(destination);
    const { frame: home } = (await observed(cdp.send('Page.getFrameTree'), 'D4 committed Home frame')).frameTree;
    assert.equal(home.id, original.id);
    assert.notEqual(home.loaderId, original.loaderId);
    assert.notEqual(await page.evaluate(() => performance.timeOrigin), baseline.origin);
    t.diagnostic(`D4 trusted Enter from ${source}, frame ${original.id}, loader ${original.loaderId}, ` +
      `context ${binding.context}, time origin ${baseline.origin}; one unanswered GET / released to fresh Home 200`);
    return d4HomeReady(page);
  } finally { await cdp.detach(); }
}

async function d4Choices(target: Locator) {
  return target.locator('option').evaluateAll((nodes) =>
    (nodes as HTMLOptionElement[]).map(({ value, label }) => [value, label]));
}

async function d4NativeChoice(page: Page, target: Locator, expected: string, label: string, width: number, capture: string) {
  // Keyboard traversal of Chromium's actual select, not an option replacement or synthetic change.
  await target.press('ArrowDown');
  const shown = await target.evaluate((node: HTMLSelectElement) => {
    const { font, paddingLeft, paddingRight, borderLeftWidth, borderRightWidth } = getComputedStyle(node);
    const context = document.createElement('canvas').getContext('2d')!;
    context.font = font;
    const label = node.selectedOptions[0]!.label;
    const chrome = [paddingLeft, paddingRight, borderLeftWidth, borderRightWidth]
      .reduce((sum, value) => sum + parseFloat(value), 24); // reserve room for native arrow
    const { left, right, width } = node.getBoundingClientRect();
    return { value: node.value, label, room: width - chrome, ink: context.measureText(label).width, left, right };
  });
  assert.deepEqual([shown.value, shown.label], [expected, label]);
  assert(shown.ink > 0 && shown.ink <= shown.room && shown.left >= 0 && shown.right <= width,
    `The focused native select must fit the complete canonical label at ${width}px: ${JSON.stringify(shown)}`);
  await captureDeskSurface(page, capture, width);
}

test('D4 W.compose: native empty-Space entry chooses an exact canonical target and creates once', { timeout: 35_000 }, async (t) => {
  const browser = await launchDeskEvidenceBrowser(t);
  try {
    for (const multi of [false, true]) await t.test(multi ? 'routed duplicate titles' : 'one writable target', async (t) => {
      const f = await deskLoopback(t, profile);
      const { id: channel, title } = f.spaces.empty;
      const sibling = f.spaces.shared.id;
      const path = f.commands!.createPaths!.empty;
      if (multi) f.setSpaceTitle(sibling, title);
      const sdk = f.sdk.as(null);
      const inventory = async (channel: string) => (await sdk.tasks.list({ channel, state: 'all' })).tasks;
      assert.deepEqual(await inventory(channel), []);
      const siblingBefore = await inventory(sibling);
      assert(siblingBefore.length > 0);
      const token = multi ? f.tokens.reviewer : f.tokens.empty;
      const h = await openPausedDeskPage(browser, f.origin, token, f.commands!.paths, multi ? 'native' : 'paused');
      try {
        const { page } = h;
        const offer = await d4SpaceOffer(page, f.origin, f.urls.empty, f.spaces.empty);
        const { form, target, draft, submit } = multi
          ? await d4HeldHome(t, f, page, offer)
          : await d4Home(page, f.origin, () => offer.press('Enter'));
        assert.equal(h.context.pages().length, 1);
        assert.deepEqual(h.requests.filter(({ kind }) => kind === 'document').map(({ method, path }) => [method, path]),
          [['GET', f.urls.empty], ['GET', '/']]);
        assert.deepEqual(f.requests.filter(({ kind }) => kind === 'navigation').map(({ method, path, status }) => [method, path, status]),
          [['GET', f.urls.empty, 200], ['GET', '/', 200]]);
        // Native Home may refresh while the picker is in use. Its ordinary reads
        // are not document navigations or command requests.
        const refreshURL = await page.locator('#home-surface').getAttribute('data-url');
        assert(refreshURL);
        const refresh = new URL(refreshURL, f.origin);
        assert.equal(refresh.origin, f.origin);
        const label = (id: string) => `${title}（${id}）`;
        assert.deepEqual(await d4Choices(target),
          [['', '选择空间'], ...(multi ? [[sibling, label(sibling)]] : []), [channel, label(channel)]]);
        for (const width of multi ? [390, 320] : [390]) {
          await page.setViewportSize({ width, height: 844 });
          assert.equal(await target.inputValue(), '');
          if (multi) await d4NativeChoice(page, target, sibling, label(sibling), width, `d4-picker-sibling-${width}`);
          await d4NativeChoice(page, target, channel, label(channel), width, `d4-picker-${multi ? 'exact' : 'single'}-${width}`);
          if (multi && width === 390) {
            await target.press('Home');
            assert.equal(await target.inputValue(), '');
          }
        }
        await draft.focus();
        await page.keyboard.insertText(text);
        assert.equal(await draft.inputValue(), text);
        assert.equal(await target.inputValue(), channel);
        assert(await submit.isEnabled());
        assert(h.requests.every(({ method }) => method === 'GET'));
        assert(f.requests.every(({ method }) => method === 'GET'));
        assert.deepEqual(f.writeCalls, []);
        assert.deepEqual(await inventory(channel), []);
        assert.deepEqual(await inventory(sibling), siblingBefore);

        const [response] = await Promise.all([
          page.waitForResponse((r) => r.url() === f.origin + path && r.request().method() === 'POST' &&
            r.request().postDataJSON()?.phase === 'send'),
          submit.press('Enter'),
        ]);
        assert.equal(response.status(), 200);
        await form.getByText('已确认创建请求。', { exact: true }).waitFor();
        const send = h.requests.find(({ command }) => command?.phase === 'send')?.command;
        assert(send?.submissionId);
        const receipt = await sdk.posted(send.submissionId);
        const { result } = await response.json() as { result: unknown };
        assert.deepEqual(result, { kind: 'confirmed', id: receipt.id });
        const detailPath = `${path}/${receipt.id}`;
        const link = form.getByRole('link', { name: '读取已创建的请求', exact: true });
        assert.equal(await link.getAttribute('href'), detailPath);
        await Promise.all([page.waitForURL(f.origin + detailPath), link.press('Enter')]);
        assert((await page.locator('.timeline .copy').allTextContents()).includes(text));
        const { message, replies } = await sdk.thread(receipt.id, { after: receipt.id });
        assert(!message.deleted && message.task);
        assert.deepEqual([message.id, message.channel, message.text, message.re, message.noSync, message.task.needs],
          [receipt.id, channel, text, null, true, []]);
        assert.deepEqual(replies, []);
        assert.deepEqual(receipt, message);
        assert.deepEqual((await inventory(channel)).map(({ message }) => [message.id, message.channel]), [[receipt.id, channel]]);
        assert.deepEqual(await inventory(sibling), siblingBefore);
        const expected = [[path, 'prepare', undefined], [path, 'send', send.submissionId]];
        const posts = (requests: readonly Pick<(typeof f.requests)[number], 'method' | 'path' | 'command'>[]) =>
          requests.filter(({ method }) => method === 'POST').map(({ path, command }) => [path, command?.phase, command?.submissionId]);
        assert.deepEqual(posts(h.requests), expected);
        assert.deepEqual(posts(f.requests), expected);
        for (const poll of f.requests.filter(({ kind, method }) => kind === 'fetch' && method === 'GET')) {
          assert.equal(poll.path, refresh.pathname + refresh.search);
          assert.equal(poll.command, undefined);
        }
        const [prepared, sent] = f.requests.filter(({ method }) => method === 'POST');
        assert.deepEqual(prepared?.commandOps, [{ kind: 'me' }]);
        assert.deepEqual(sent?.commandOps, [{ kind: 'me' }, { kind: 'create', channel, id: send.submissionId, needs: [] },
          { kind: 'posted', id: send.submissionId }, { kind: 'receipt', id: receipt.id, after: undefined, limit: 1 }]);
        assert.deepEqual(f.writeCalls, ['createTask']);
        assert.deepEqual(h.errors, []);
      } finally {
        try { await observed(h.context.close(), 'D4 close browser context'); }
        finally { await observed(Promise.all([f.joinPages(), f.joinCommands()]), 'D4 join fixture traffic'); }
      }
    });
  } finally { await browser.close(); }
});

test('D4 W.compose: exact create withdrawal before Home or after selection never substitutes or dispatches', { timeout: 30_000 }, async (t) => {
  const browser = await launchDeskEvidenceBrowser(t);
  try {
    for (const when of ['before Home', 'after selection'] as const) await t.test(when, async (t) => {
      const f = await deskLoopback(t, profile);
      const { id: channel } = f.spaces.empty;
      const sibling = f.spaces.shared.id;
      const path = f.commands!.createPaths!.empty;
      const sdk = f.sdk.as(null);
      const inventory = async (channel: string) => (await sdk.tasks.list({ channel, state: 'all' })).tasks;
      assert.deepEqual(await inventory(channel), []);
      const siblingBefore = await inventory(sibling);
      const token = f.tokens.reviewer;
      const h = await openPausedDeskPage(browser, f.origin, token, f.commands!.paths);
      try {
        const { page } = h;
        const offer = await d4SpaceOffer(page, f.origin, f.urls.empty, f.spaces.empty);
        // This fixture's selected Space has read + create, not reply. Keep read and leave the sibling alone.
        const withdrawCreate = async () => {
          f.revokeReply(channel);
          const neutral = await f.get(f.urls.empty, token);
          assert.equal(neutral.status, 200);
          const html = await neutral.text();
          assert(html.includes('这个空间目前没有可见请求。') && html.includes('新增：未登记'));
          assert(!html.includes(d4Offer));
        };
        const { form, target, draft, submit } = await d4Home(page, f.origin, async () => {
          if (when === 'before Home') await withdrawCreate();
          await offer.press('Enter');
        });
        const values = (await d4Choices(target)).map(([value]) => value);
        if (when === 'before Home') {
          assert.deepEqual(values, ['', sibling]);
          await draft.focus();
          await page.keyboard.insertText(text);
          assert.equal(await target.inputValue(), '');
          assert(await submit.isDisabled());
        } else {
          assert.deepEqual(values, ['', sibling, channel]);
          await target.press('ArrowDown');
          await target.press('ArrowDown');
          assert.equal(await target.inputValue(), channel);
          await draft.focus();
          await page.keyboard.insertText(text);
          assert(await submit.isEnabled());
          await withdrawCreate();
          assert.equal(await target.inputValue(), channel);
          assert(h.requests.every(({ method }) => method === 'GET'));
          assert.deepEqual(f.writeCalls, []);
          const [response] = await Promise.all([
            page.waitForResponse((r) => r.request().method() === 'POST' && r.url() === f.origin + path),
            submit.press('Enter'),
          ]);
          assert.equal(response.status(), 404);
          await form.waitFor({ state: 'detached' });
        }
        const requests = h.requests.filter(({ method }) => method === 'POST');
        const server = f.requests.filter(({ method }) => method === 'POST');
        assert.deepEqual(requests.map(({ path, command }) => [path, command?.phase]),
          when === 'before Home' ? [] : [[path, 'prepare']]);
        assert.deepEqual(server.map(({ path, status, commandOps }) => [path, status, commandOps]),
          when === 'before Home' ? [] : [[path, 404, undefined]]);
        assert.deepEqual(h.requests.filter(({ kind }) => kind === 'document').map(({ method, path }) => [method, path]),
          [['GET', f.urls.empty], ['GET', '/']]);
        assert.deepEqual(await inventory(channel), []);
        assert.deepEqual(await inventory(sibling), siblingBefore);
        assert.deepEqual(f.writeCalls, []);
        assert.deepEqual(h.errors, []);
      } finally {
        await h.context.close();
        await f.joinPages();
        await f.joinCommands();
      }
    });
    await t.test('the Space offer is a same-tab document GET without JavaScript', async (t) => {
      const f = await deskLoopback(t, profile);
      const context = await browser.newContext({ javaScriptEnabled: false });
      try {
        await useDeskCookie(context, f.tokens.empty);
        const page = await context.newPage();
        const offer = await d4SpaceOffer(page, f.origin, f.urls.empty, f.spaces.empty);
        const [response] = await Promise.all([
          page.waitForResponse((r) => r.url() === `${f.origin}/` && r.request().isNavigationRequest()),
          offer.press('Enter'),
        ]);
        assert.equal(response.request().method(), 'GET');
        assert.equal(response.request().frame(), page.mainFrame());
        assert.equal(response.status(), 200);
        assert.equal(context.pages().length, 1);
        await page.waitForURL(`${f.origin}/`);
        assert.deepEqual(f.requests.map(({ path, method }) => [path, method]), [[f.urls.empty, 'GET'], ['/', 'GET']]);
        assert.deepEqual(f.writeCalls, []);
      } finally { await context.close(); }
    });
  } finally { await browser.close(); }
});

// A8 alone requires DESK_A8_HEADED=1 xvfb-run -a (under heavy-gate).
// XTEST sends to the X server's actual focus, never a Playwright/CDP target.
function a8Display(signal = false) {
  return execFileSync('python3', ['-I', '-c', `
import ctypes as c, os, re, socket, struct, sys
from pathlib import Path

display, auth = os.environ.get('DISPLAY', ''), os.environ.get('XAUTHORITY', '')
assert re.fullmatch(r':[0-9]+', display) and auth, 'run A8 under a private xvfb-run -a'
with socket.socket(socket.AF_UNIX) as peer:
    peer.connect('\\0/tmp/.X11-unix/X' + display[1:])
    pid, uid, _ = struct.unpack('3i', peer.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
proc = Path('/proc')
def parent(pid):
    return int(next(row.split()[1] for row in (proc / str(pid) / 'status').read_text().splitlines()
                    if row.startswith('PPid:')))
args = (proc / str(pid) / 'cmdline').read_bytes().split(b'\\0')[:-1]
assert uid == os.getuid() and (proc / str(pid) / 'exe').resolve().name == 'Xvfb'
assert args[1] == os.fsencode(display) and args[-2:] == [b'-auth', os.fsencode(auth)]
assert args[args.index(b'-nolisten') + 1] == b'tcp' and b'-ac' not in args
launcher = parent(pid)
assert any(Path(os.fsdecode(arg)).name == 'xvfb-run'
           for arg in (proc / str(launcher) / 'cmdline').read_bytes().split(b'\\0'))
ancestor = os.getppid()
while ancestor > 1 and ancestor != launcher:
    ancestor = parent(ancestor)
assert ancestor == launcher, 'refusing to inject outside this test launcher’s own Xvfb'

x, xt = c.CDLL('libX11.so.6'), c.CDLL('libXtst.so.6')
display_ptr = c.c_void_p
x.XOpenDisplay.argtypes, x.XOpenDisplay.restype = [c.c_char_p], display_ptr
x.XKeysymToKeycode.argtypes, x.XKeysymToKeycode.restype = [display_ptr, c.c_ulong], c.c_ubyte
x.XSync.argtypes = [display_ptr, c.c_int]
x.XCloseDisplay.argtypes = [display_ptr]
xt.XTestFakeKeyEvent.argtypes = [display_ptr, c.c_uint, c.c_int, c.c_ulong]
d = x.XOpenDisplay(os.fsencode(display))
assert d, 'private Xvfb authentication failed'
try:
    if sys.argv[1] == 'signal':
        key = x.XKeysymToKeycode(d, 0xffc5)  # XK_F8: no text insertion or Chrome accelerator.
        assert key and xt.XTestFakeKeyEvent(d, key, 1, 0) and xt.XTestFakeKeyEvent(d, key, 0, 0)
        x.XSync(d, 0)
finally:
    x.XCloseDisplay(d)
print(f'private Xvfb {display} pid={pid}')
`, signal ? 'signal' : 'verify'], { encoding: 'utf8', timeout: 3000 }).trim();
}

test('D31 A8.confirmed-readback W.compose: confirmed Home root → stock claim → result → same Space card',
  { timeout: 35_000 }, (t) => withStockBoardCli(
    (boardHttp) => deskLoopback(t, { ...profile, emptyReply: true, boardHttp }), async (f, cli) => {
      const { id: channel, title: spaceTitle } = f.spaces.empty;
      const createPath = f.commands!.createPaths!.empty;
      const list = async () => (await f.sdk.tasks.list({ channel, state: 'all' })).tasks.map(({ message }) => message.id).sort();
      assert.deepEqual(await list(), [], 'owner-qualified queue intake must have no other task to select');
      const fixtureActor = (await f.sdk.me()).actor;

      const executablePath = process.env.DESK_READ_BROWSER;
      assert(executablePath && executablePath.startsWith('/'), 'set DESK_READ_BROWSER to the approved installed browser');
      assert.equal(process.env.DESK_A8_HEADED, '1',
        'A8 requires DESK_A8_HEADED=1 xvfb-run -a under heavy-gate; other leaves can run headless');
      t.diagnostic(a8Display());
      const browser = await chromium.launch({ executablePath, headless: false, args: ['--ozone-platform=x11'] });
      t.diagnostic(`${browser.version()} ${executablePath} (headed X11)`);
      try {
        const h = await openPausedDeskPage(browser, f.origin, f.tokens.empty, f.commands!.paths);
        try {
          const { page, context } = h;
          type KeyReceipt = { documentId: string; url: string; key: string; code: string; trusted: boolean; repeat: boolean };
          type ObservedWindow = Window & {
            __deskA8Document: string;
            __deskA8Key: (receipt: KeyReceipt) => Promise<void>;
          };
          const receipts: { tab: Page; key: KeyReceipt }[] = [];
          let nextReceipt = Promise.withResolvers<void>();
          await context.exposeBinding('__deskA8Key', ({ page: tab, frame }, key: KeyReceipt) => {
            assert.equal(frame, tab.mainFrame());
            receipts.push({ tab, key });
            nextReceipt.resolve();
          });
          await context.addInitScript(() => {
            if (window !== window.top) return;
            const observer = window as unknown as ObservedWindow;
            const documentId = crypto.randomUUID();
            Object.defineProperty(observer, '__deskA8Document', { value: documentId });
            window.addEventListener('keydown', (event) => {
              if (event.code !== 'F8') return;
              void observer.__deskA8Key({
                documentId, url: location.href, key: event.key, code: event.code,
                trusted: event.isTrusted, repeat: event.repeat,
              });
            }, { capture: true, passive: true });
          });
          const title = '验证导出的空白页';
          await page.goto(f.origin);
          await page.getByText('还没有请求', { exact: true }).waitFor();
          const create = await fillCreate(page, channel, title);
          const helper = create.getByText(createReadbackHelp, { exact: true });
          assert.equal(await helper.isVisible(), false);
          const [response] = await Promise.all([
            page.waitForResponse((reply) => reply.url() === f.origin + createPath && reply.request().method() === 'POST' &&
              reply.request().postDataJSON()?.phase === 'send'),
            create.getByRole('button', { name: '创建请求', exact: true }).press('Enter'),
          ]);
          await create.getByText('已确认创建请求。', { exact: true }).waitFor();
          await helper.waitFor({ state: 'visible' });
          const send = f.requests.find(({ path, command }) => path === createPath && command?.phase === 'send');
          const submissionId = send?.command?.submissionId;
          assert(send && submissionId);
          const { id } = await f.sdk.posted(submissionId);
          assert.match(id, /^[1-9]\d*$/u);
          assert.equal(response.status(), 200);
          const confirmed = await response.json() as { phase: string; flight: string; submissionId: string; result: unknown };
          assert.deepEqual([confirmed.phase, confirmed.flight, confirmed.submissionId, confirmed.result],
            ['send', send.command?.flight, submissionId, { kind: 'confirmed', id }]);
          assert.deepEqual(send.commandOps, [{ kind: 'me' }, { kind: 'create', channel, id: submissionId, needs: [] },
            { kind: 'posted', id: submissionId }, { kind: 'receipt', id, after: undefined, limit: 1 }]);
          const detailPath = `${createPath}/${id}`;
          const url = f.origin + detailPath;
          const confirmation = create.getByRole('link', { name: '读取已创建的请求', exact: true });
          assert.equal(await confirmation.getAttribute('href'), detailPath);
          await confirmation.press('Enter');
          await page.waitForURL(url);
          await page.getByRole('heading', { name: title, exact: true }).waitFor();
          const read = async () => {
            const { message, replies } = await f.sdk.thread(id, { after: id });
            assert(!message.deleted && message.task);
            assert.deepEqual([message.id, message.channel, message.re, message.text, message.noSync, message.task.for],
              [id, channel, null, title, true, null]);
            return { message, task: message.task, replies };
          };
          const initial = await read();
          assert.deepEqual([initial.message.by.actor, initial.task.owner, initial.task.state, initial.task.epoch, initial.task.claim, initial.replies],
            [fixtureActor, fixtureActor, 'ready', 0, null, []]);
          assert.notEqual(fixtureActor, cliActor);
          assert.deepEqual(await list(), [id]);
          assert.equal(await page.locator('.heading .chip').textContent(), '待接单');
          const annotation = (tab: Page) => tab.locator('#current-board-read');
          const noClaim = '本次从 Board 读取：没有当前接单者。实际工作未确认。';
          assert.equal(await annotation(page).textContent(), noClaim);
          const claimObserved = '本次从 Board 读取：已接单。实际工作未确认。';
          const draft = (tab: Page) => tab.getByRole('textbox', { name: '补充说明', exact: true });
          const privacy = (tab: Page) => tab.getByLabel('不同步这条补充说明');
          const checkOriginal = (tab: Page) => tab.getByRole('button', { name: '检查原提交', exact: true });
          const retained = '留在原标签页的说明';
          await draft(page).fill(retained);
          await privacy(page).press('Space');
          const reply = page.locator('#desk-reply');
          const originalForm = await reply.elementHandle();
          const assertOriginal = async () => {
            assert.equal(page.url(), url);
            assert.equal(await page.locator('.heading .chip').textContent(), '待接单');
            assert.equal(await annotation(page).textContent(), noClaim);
            assert(await originalForm.evaluate((node) => node === document.getElementById('desk-reply')));
            assert.equal(await draft(page).inputValue(), retained);
            assert.equal(await privacy(page).isChecked(), false);
            assert.equal(await reply.getByRole('status').textContent(), '');
            assert(await checkOriginal(page).isDisabled());
            assert.equal(await reply.getByText('首次发送原提交', { exact: true }).isVisible(), false);
          };
          await assertOriginal();

          const createWrites = ['createTask'];
          assert.deepEqual(f.writeCalls, createWrites, 'only the mounted Home send wrote before CLI intake');
          const intake = ['tasks', 'claim', '--ready', channel];
          assert.equal(JSON.parse(await cli([...intake, '--json'], 1)).reason, 'nothing_ready');
          const declinedWrites = [...createWrites, 'claimReadyTask'];
          assert.deepEqual(f.writeCalls, declinedWrites, 'owner-omitted CLI intake attempted one claim');
          assert.deepEqual(await read(), initial, 'declined intake did not change the task, version or replies');
          const receipt = JSON.parse(await cli([...intake, '--from', initial.task.owner, '--json'])) as
            { task: MessageView; claim: { epoch: number } };
          assert.deepEqual(
            [receipt.task.id, receipt.task.channel, receipt.task.text, receipt.task.task?.owner,
              receipt.task.task?.state, receipt.task.task?.claim?.actor, receipt.claim.epoch],
            [id, channel, title, initial.task.owner, 'claimed', cliActor, 1],
          );
          const claimed = await read();
          assert.deepEqual([claimed.message.thread, claimed.task.owner, claimed.task.state, claimed.task.claim?.actor, claimed.task.epoch],
            [initial.message.thread, initial.task.owner, 'claimed', cliActor, 1]);
          const claimWrites = [...declinedWrites, 'claimReadyTask'];
          assert.deepEqual(f.writeCalls, claimWrites, 'owner-qualified CLI intake attempted exactly one further claim');

          const refresh = page.getByRole('link', { name: '重新读取请求（新标签页）', exact: true });
          assert.equal(await refresh.getAttribute('href'), detailPath);
          assert.equal(await refresh.getAttribute('target'), '_blank');
          assert.equal(await refresh.getAttribute('rel'), 'noopener noreferrer');
          assert(await refresh.evaluate((link) => !link.closest('form')));
          const acquisitions = new Map<Page, string>();
          let witnessed = 0;
          const witnessForeground = async (tab: Page, label: string) => {
            const documentId = await tab.evaluate(() => (window as unknown as ObservedWindow).__deskA8Document);
            assert(documentId, 'document-start observer is installed');
            const order = witnessed + 1;
            assert.equal(receipts.length, order - 1, 'unexpected extra F8 before injection');
            nextReceipt = Promise.withResolvers<void>();
            a8Display(true);
            await observed(nextReceipt.promise, `${label}: private-display F8 did not reach a Desk document`);
            // Round-trip all open documents without activating any of them.
            await Promise.all(context.pages().map((open) => open.evaluate(() => document.URL)));
            assert.equal(receipts.length, order, 'one host press must reach exactly one document');
            const got = receipts[order - 1]!;
            assert.equal(got.tab === tab, true,
              `${label}: F8 went to tab ${context.pages().indexOf(got.tab) + 1}, not ${context.pages().indexOf(tab) + 1}`);
            assert.deepEqual(got.key, { documentId, url: tab.url(), key: 'F8', code: 'F8', trusted: true, repeat: false });
            const previous = acquisitions.get(tab);
            if (previous) assert.equal(documentId, previous, 'the original returned with the same document');
            else {
              assert(![...acquisitions.values()].includes(documentId), 'fresh tab has a distinct document');
              acquisitions.set(tab, documentId);
            }
            witnessed = order;
            t.diagnostic(JSON.stringify({ order, label, tab: context.pages().indexOf(tab) + 1, ...got.key }));
          };
          const assertDetailReads = (start: number, ...kinds: ('navigation' | 'direct')[]) => {
            const reads = f.requests.slice(start).filter(({ path }) => path === detailPath);
            assert.deepEqual(reads.map(({ method, kind, status }) => [method, kind, status]),
              kinds.map((kind) => ['GET', kind, 200]));
            for (const trace of reads) {
              assert(trace.auth.some(({ token }) => token === f.tokens.empty), 'detail GET used the original signed session');
              assert(trace.operations.some(({ kind, rootId, channel: observedChannel }) =>
                kind === 'detail' && rootId === id && observedChannel === channel), 'mounted GET read the exact Board root');
            }
          };
          const openFresh = async (label: string) => {
            await witnessForeground(page, `original before ${label}`);
            const pages = context.pages();
            const pending = context.waitForEvent('page', { timeout: 6000 });
            void pending.catch(() => {});
            const browserReadStart = h.requests.length;
            const mountedReadStart = f.requests.length;
            const writes = [...f.writeCalls];
            await refresh.press('Enter');
            const tab = await pending;
            tab.setDefaultTimeout(4000);
            await tab.waitForURL(url);
            await tab.getByRole('heading', { name: title, exact: true }).waitFor();
            assert.deepEqual(await tab.evaluate(() => [window.opener === null, document.referrer]), [true, '']);
            assert.deepEqual(context.pages(), [...pages, tab]);
            await witnessForeground(tab, label);
            assert.equal(acquisitions.size, pages.length + 1);
            assert.deepEqual(h.requests.slice(browserReadStart).filter(({ kind }) => kind === 'document')
              .map(({ method, path }) => [method, path]), [['GET', detailPath]]);
            assertDetailReads(mountedReadStart, 'navigation');
            assert.deepEqual(f.writeCalls, writes, 'native fresh-tab GET did not write to Board');
            await draft(tab).waitFor();
            assert.equal(await draft(tab).inputValue(), '');
            assert(await privacy(tab).isChecked());
            assert(await checkOriginal(tab).isDisabled());
            assert.equal(await tab.getByText(createReadbackHelp, { exact: true }).count(), 0);
            await assertOriginal();
            return { tab, writes };
          };
          const { tab: fresh, writes: beforeFreshRead } = await openFresh('claimed fresh read');
          assert.equal(await fresh.locator('.heading .chip').textContent(), '进行中');
          assert.equal(await annotation(fresh).textContent(), claimObserved);
          assert.equal(await fresh.getByText('已接单，助手名称未确认', { exact: true }).count(), 1);
          assert(!(await fresh.content()).includes(cliActor));

          const directReadStart = f.requests.length;
          const independent = await f.get(detailPath, f.tokens.empty, { redirect: 'error', signal: AbortSignal.timeout(4000) });
          assert.equal(independent.status, 200);
          const html = await independent.text();
          assert(html.includes(`<h1>${title}</h1><span class="chip">进行中</span>`));
          assert(html.includes(`<p id="current-board-read" class="meta">${claimObserved}</p>`));
          assert(!html.includes(cliActor) && !html.includes(retained));
          assertDetailReads(directReadStart, 'direct');
          assert.deepEqual(f.writeCalls, beforeFreshRead, 'independent signed-in SSR did not write to Board');
          await captureDeskSurface(fresh, 'd31-claimed-1440');

          const prose = '正在检查导出。这是一条普通回复。';
          const posted = JSON.parse(await cli(['reply', id, prose, '--json'])) as { message: MessageView; outcome: string };
          assert.equal(posted.outcome, 'posted');
          const replyWrites = [...claimWrites, 'post'];
          assert.deepEqual(f.writeCalls, replyWrites, 'only the stock CLI reply added a Board write');
          const result = '已记录验收结果（本地验证样例）';
          const settled = JSON.parse(await cli(['tasks', 'complete', id, result, '--json'])) as { task: MessageView; outcome: string };
          assert.deepEqual([settled.task.id, settled.outcome], [id, 'completed']);
          const completed = await read();
          assert.deepEqual([completed.message.thread, completed.task.owner, completed.task.state, completed.task.epoch,
            completed.task.claim, completed.task.result], [initial.message.thread, initial.task.owner, 'completed', 1, null, result]);
          assert.deepEqual(completed.replies.map((reply) => [reply.id, reply.re, reply.thread, reply.channel, reply.by.actor, reply.text]),
            [[posted.message.id, id, completed.message.thread, channel, cliActor, prose]]);
          assert.deepEqual(await list(), [id]);

          const assertCompleted = async (tab: Page) => {
            await tab.getByRole('heading', { name: title, exact: true }).waitFor();
            assert.equal(await tab.locator('.heading .chip').textContent(), '已完成');
            assert.equal(await annotation(tab).textContent(), noClaim);
            const resultPanel = tab.locator('section.result').filter({ has: tab.getByRole('heading', { name: '结果', exact: true }) });
            assert.equal(await resultPanel.locator('.copy').textContent(), result);
            assert.equal(await tab.getByRole('heading', { name: '最近记录的进度' }).count(), 0);
            const timeline = tab.locator('.detail-grid section > .timeline > li');
            assert.deepEqual(await timeline.evaluateAll((rows) => rows.map((row) => [
              row.querySelector('strong')?.textContent, row.querySelector('.copy')?.textContent,
            ])), [['需求', title], ['回复', prose]]);
          };
          const completedWrites = [...replyWrites, 'completeTask'];
          assert.deepEqual(f.writeCalls, completedWrites, 'only stock CLI completion added a Board write');
          await page.bringToFront();
          const { tab: settledTab, writes: beforeCompletedRead } = await openFresh('completed fresh read');
          assert.deepEqual(beforeCompletedRead, completedWrites);
          await assertCompleted(settledTab);
          assert(!(await settledTab.content()).includes(cliActor));
          assert.equal(await fresh.locator('.heading .chip').textContent(), '进行中');
          assert.equal(await annotation(fresh).textContent(), claimObserved);
          assert.deepEqual(f.writeCalls, beforeCompletedRead, 'completed fresh-tab read did not write to Board');

          const beforeReload = [...f.writeCalls];
          assert.equal((await fresh.reload())?.status(), 200);
          await assertCompleted(fresh);
          assert.deepEqual(f.writeCalls, beforeReload, 'completed reload did not write to Board');
          for (const width of [1440, 390, 320]) {
            await settledTab.setViewportSize({ width, height: 844 });
            const link = settledTab.getByRole('link', { name: '重新读取请求（新标签页）', exact: true });
            await link.focus();
            assert(await link.evaluate((el) => el === document.activeElement && !el.closest('[inert]')));
            await captureDeskSurface(settledTab, `d31-completed-${width}`, width);
          }

          const sameTitle = await f.sdk.tasks.create(channel, { text: title });
          assert.notEqual(sameTitle.task.id, id);
          assert.deepEqual([sameTitle.task.channel, sameTitle.task.text, sameTitle.task.by.actor, sameTitle.task.task?.state],
            [channel, title, fixtureActor, 'ready']);
          assert.deepEqual(await list(), [id, sameTitle.task.id].sort());
          const back = settledTab.getByRole('link', { name: `返回${spaceTitle}`, exact: true });
          assert.equal(await back.getAttribute('href'), f.urls.empty);
          const beforeCardsRead = [...f.writeCalls];
          assert.deepEqual(beforeCardsRead, [...beforeCompletedRead, 'createTask'], 'only the direct fixture create added a Board write');
          await back.press('Enter');
          await settledTab.waitForURL(f.origin + f.urls.empty);
          const cards = settledTab.locator('article.card').getByRole('link', { name: title, exact: true });
          await cards.first().waitFor();
          assert.deepEqual((await cards.evaluateAll((links) => links.map((link) => link.getAttribute('href')))).sort(),
            [detailPath, `${createPath}/${sameTitle.task.id}`].sort());
          await cards.and(settledTab.locator(`a[href="${detailPath}"]`)).press('Enter');
          await settledTab.waitForURL(url);
          await assertCompleted(settledTab);
          assert.deepEqual(await list(), [id, sameTitle.task.id].sort());
          assert.deepEqual(f.writeCalls, beforeCardsRead, 'Space and same-root card navigation did not write to Board');
          for (const requests of [h.requests, f.requests]) {
            assert.deepEqual(requests.filter(({ method }) => method !== 'GET')
              .map(({ method, path, kind, command }) => [method, path, kind, command?.phase, command?.submissionId]),
            [['POST', createPath, 'fetch', 'prepare', undefined], ['POST', createPath, 'fetch', 'send', submissionId]]);
          }
          assert.deepEqual(h.errors, []);
        } finally { await h.context.close(); await f.joinPages(); await f.joinCommands(); }
      } finally { await browser.close(); }
    }));

test('B7 W.compose: native text limit and original attempt', { timeout: 30_000 }, async (t) => {
  const f = await deskLoopback(t, profile);
  const { root, other, createPaths, paths } = f.commands!;
  const path = createPaths!.shared;
  const home = '/?space=' + encodeURIComponent(f.spaces.shared.id);
  const browser = await launchDeskEvidenceBrowser(t);
  const h = await openPausedDeskPage(browser, f.origin, f.tokens.reader, paths);
  const { page } = h;
  const held = f.pauseCommand('create', (request) => request.path === path && request.command?.phase === 'send');
  try {
    f.changeCommandFault(({ kind }) => { if (kind === 'create') throw new Error('lost genuine create ACK'); });
    assert.equal((await page.goto(f.origin + home))?.status(), 200);
    const form = page.locator('#desk-create');
    const draft = form.locator('#draft');
    const count = form.locator('#draft-count');
    const error = form.locator('#draft-error');
    const announcement = form.locator('#draft-limit-status');
    const status = form.getByRole('status');
    const submit = form.getByRole('button', { name: '创建请求', exact: true });
    const check = form.getByRole('button', { name: '检查原提交', exact: true });
    const privacy = form.locator('[name="noSync"]');
    const atLimit = '🙂'.repeat(5000);
    const overLimit = atLimit + 'x';
    const needs = [other.id, root.id];
    await draft.waitFor();
    assert.equal(await count.innerText(), '0 / 10000 个文本单位');
    const example = '导出 CSV 时中文乱码';
    await form.getByRole('button', { name: example, exact: true }).press('Enter');
    assert.equal(await draft.inputValue(), example);
    assert.equal(await count.innerText(), `${example.length} / 10000 个文本单位`);
    await form.evaluate((node: HTMLFormElement) => node.reset());
    assert.equal(await draft.inputValue(), '');
    assert.equal(await count.innerText(), '0 / 10000 个文本单位');
    await fillCreate(page, f.spaces.shared.id, '', needs);
    await pasteDeskText(page, draft, overLimit);
    assert.equal(await draft.inputValue(), overLimit);
    assert.equal(await count.innerText(), '10001 / 10000 个文本单位');
    assert.equal(await draft.getAttribute('aria-describedby'), 'draft-count draft-error');
    assert.equal(await draft.getAttribute('aria-invalid'), 'true');
    assert(await error.isVisible());
    assert.equal(await error.innerText(), '超出上限，请删减。');
    assert.equal(await announcement.textContent(), '超出上限，请删减。');
    assert(await submit.isDisabled());
    await privacy.uncheck();
    await draft.press('Control+End');
    await draft.press('Enter');
    assert.equal(await draft.inputValue(), overLimit + '\n');
    await draft.press('Backspace');
    await form.evaluate((node: HTMLFormElement) => node.requestSubmit());
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await draft.scrollIntoViewIfNeeded();
      assert(await draft.evaluate((el) => document.activeElement === el && !el.closest('[inert]')));
      await captureDeskSurface(page, `b7-create-over-${width}`, width);
    }
    assert.deepEqual(h.requests.filter(({ method }) => method === 'POST'), []);
    assert.deepEqual(f.writeCalls, []);
    await draft.press('Backspace');
    assert.equal(await draft.inputValue(), atLimit);
    assert.equal(await count.innerText(), '10000 / 10000 个文本单位');
    assert.equal(await draft.getAttribute('aria-invalid'), null);
    assert.equal(await error.textContent(), '');
    assert.equal(await announcement.textContent(), '已回到文本上限内。');
    assert(await submit.isEnabled());
    assert.deepEqual(h.requests.filter(({ method }) => method === 'POST'), []);
    await submit.tap();
    const { command } = await observed(held.entered, 'create effect not held');
    const id = command!.submissionId!;
    assert.equal(await status.innerText(), '正在发送…');
    assert(await check.isDisabled());
    held.release();
    await status.getByText('结果未确认。请检查原提交，不要重新发送。').waitFor();
    assert.equal(await draft.inputValue(), atLimit);
    assert(!(await draft.isEditable()));
    assert(await privacy.isDisabled());
    assert.equal(await privacy.isChecked(), false);
    assert.equal(await count.innerText(), '10000 / 10000 个文本单位');
    const posted = await f.sdk.posted(id);
    const { message } = await f.sdk.thread(posted.id, { limit: 1 });
    assert.deepEqual([message.id, message.re, message.channel, message.text, message.noSync, message.task?.needs],
      [posted.id, null, f.spaces.shared.id, atLimit, false, needs]);
    assert.equal(await page.locator(`#content a[href="${path}/${posted.id}"]`).count(), 0, 'no optimistic card');
    assert(await form.locator('a[data-read]').isHidden());
    await check.press('Enter');
    await status.getByText('已确认创建请求。').waitFor();
    assert.deepEqual(h.requests.filter(({ method }) => method === 'POST').map(({ path, command }) =>
      [path, command?.phase, command?.submissionId]), [[path, 'prepare', undefined], [path, 'send', id], [path, 'reconcile', id]]);
    await form.getByRole('link', { name: '读取已创建的请求' }).press('Enter');
    await page.waitForURL(f.origin + path + '/' + posted.id);
    assert.deepEqual(await page.locator('.timeline .copy').allTextContents(), [atLimit]);
    f.removeReaderMembership();
    assert.equal((await page.goto(f.origin + home))?.status(), 404);
    assert.equal(await form.count(), 0);
    assert(!(await page.content()).includes(atLimit));
    assert.deepEqual(f.writeCalls, ['createTask']);
    assert.deepEqual(h.errors, []);
  } finally {
    held.release();
    await h.context.close();
    await f.joinPages();
    await f.joinCommands();
    await browser.close();
  }
});

test('LC7 W.compose: native Back and Forward keep the old real form cloaked through held reauthorization', { timeout: 35_000 }, async (t) => {
  await connectBrowser(t, async ({ fixture: f, page, goto, capture }) => {
    const traffic: [string, string, string][] = [];
    page.on('request', (request) => traffic.push([request.method(), new URL(request.url()).pathname, request.resourceType()]));
    const trace: { phase: string; origin: number; values: unknown[] }[] = [];
    page.on('console', (message) => {
      const line = message.text();
      if (line.startsWith('LC7 Home ')) trace.push(JSON.parse(line.slice('LC7 Home '.length)) as (typeof trace)[number]);
    });
    await page.addInitScript(() => {
      if (location.pathname !== '/') return;
      let hid = false;
      addEventListener('pagehide', (event) => { hid = event.isTrusted && event.persisted; });
      const emit = (phase: string, values: unknown[]) => console.debug('LC7 Home ' + JSON.stringify({ phase, origin: performance.timeOrigin, values }));
      let sample: (() => void) | undefined;
      addEventListener('pageshow', (event) => {
        if (!event.isTrusted) return;
        const form = document.querySelector<HTMLFormElement>('#desk-create');
        const input = form?.querySelector('textarea');
        const surface = document.getElementById('home-surface');
        const locked = () => {
          const focus = [...(form?.querySelectorAll<HTMLElement>('textarea,input,select,button,a') ?? [])];
          return focus.every((control) => {
            control.focus();
            return document.activeElement !== control && control.getClientRects().length === 0;
          });
        };
        if (!event.persisted) {
          emit('initial', form ? [form.hidden, form.inert, locked(), input?.value,
            form.elements.namedItem('target') instanceof HTMLSelectElement && (form.elements.namedItem('target') as HTMLSelectElement).value,
            form.querySelector('input')?.checked] : []);
          return;
        }
        const restored = (phase: string) => emit(phase, [hid, surface?.hidden, surface?.inert, locked(), input?.value,
          form?.hasAttribute('data-csrf'), form?.querySelector('[data-context]') !== null]);
        restored('entry');
        sample = () => restored('exit');
        const timer = setInterval(() => restored('held'), 75);
        addEventListener('pagehide', () => clearInterval(timer), { once: true });
      }, { capture: true });
      addEventListener('DOMContentLoaded', () => {
        addEventListener('pageshow', (event) => { if (event.isTrusted && event.persisted) sample?.(); });
      });
    });
    await goto(f.urls.shared);
    await goto('/');
    const dirty = async () => {
      const form = await fillCreate(page, f.spaces.shared.id, text, [f.commands!.other.id]);
      await form.locator('[name="noSync"]').uncheck();
      await form.locator('#draft').focus();
    };
    await dirty();
    await goto('/absent', 404);
    for (const backwards of [true, false]) {
      const held = f.pauseRead(f.spaces.shared.id, ({ method, path, kind }) => method === 'GET' && path === '/' && kind === 'navigation');
      const offset = traffic.length;
      const start = trace.length;
      const response = page.waitForResponse((res) => res.url() === f.origin + '/' && res.request().isNavigationRequest(), { timeout: 9000 });
      const opts = { waitUntil: 'commit' as const, timeout: 9000 };
      const traversal = backwards ? page.goBack(opts) : page.goForward(opts);
      void traversal.catch(() => {});
      void response.catch(() => {});
      try {
        await observed(held.entered, 'fresh Home GET not held');
        t.diagnostic(`${backwards ? 'Back' : 'Forward'}: fresh Home GET held`);
        if (!backwards) f.removeReaderMembership();
        const ready = Promise.withResolvers<void>();
        const sample = () => {
          if (trace.slice(start).filter(({ phase }) => phase === 'held').length >= 28) ready.resolve();
        };
        page.on('console', sample);
        try { sample(); await observed(ready.promise, 'missing native persisted Home samples'); }
        finally { page.off('console', sample); }
        const samples = trace.slice(start).filter(({ phase }) => phase !== 'initial');
        assert.deepEqual(samples.slice(0, 2).map(({ phase }) => phase), ['entry', 'exit']);
        for (const { values } of samples) assert.deepEqual(values, [true, true, true, true, '', false, false]);
        assert.deepEqual(traffic.slice(offset), [['GET', '/', 'document']]);
      } catch (error) {
        t.diagnostic(JSON.stringify({ error: String(error), trace, traffic }));
        held.release();
        await page.close();
        throw error;
      } finally {
        held.release();
        await observed(Promise.allSettled([traversal, response]), 'owned history navigation did not settle');
      }
      assert.equal((await response).status(), backwards ? 200 : 404);
      if (backwards) {
        const read = page.waitForResponse((res) => res.url() === f.origin + '/' && res.request().method() === 'GET' &&
          res.request().resourceType() === 'fetch', { timeout: 6000 });
        void read.catch(() => {});
        await page.locator('#desk-create:not([hidden])').waitFor();
        assert.deepEqual(trace.filter(({ phase }) => phase === 'initial').at(-1)?.values, [true, true, true, '', '', true]);
        assert.equal(await page.locator('#draft').inputValue(), '');
        await capture('lc7-home-back-authorized');
        t.diagnostic('Back: replacement admitted, waiting for its own read');
        const background = await read;
        assert.equal(background.status(), 200);
        assert.equal(await background.finished(), null);
        // Retire the entry that made a no-store fetch. Forward must restore a quiescent real form.
        assert.equal((await page.reload({ timeout: 7000 }))?.status(), 200);
        await dirty();
        await page.goBack({ waitUntil: 'commit', timeout: 7000 });
        await page.waitForURL(f.origin + f.urls.shared);
      } else {
        await page.getByRole('heading', { name: '找不到这个页面' }).waitFor();
        assert.equal(await page.locator('#desk-create').count(), 0);
        assert.deepEqual(trace.filter(({ phase }) => phase === 'initial').at(-1)?.values, []);
        await capture('lc7-home-forward-denied');
      }
    }
    assert(traffic.every(([method]) => method === 'GET'));
    assert.equal(traffic.filter(([, , kind]) => kind === 'fetch').length, 1);
    t.diagnostic(JSON.stringify({ trace, traffic }));
  }, { ...profile, persisted: true });
});

test('LAF1/LAF2/LAF6 W.compose local supporting: native 4 MiB create, lost message ACK, carrying receipt and saved bytes',
  { timeout: 35_000 }, async (t) => {
    const f = await deskLoopback(t, { ...profile, delivery: true });
    const { root, other, restricted, createPaths } = f.commands!;
    const path = createPaths!.shared;
    const first = Buffer.alloc(4_194_304, 0x81);
    first[32] = 0;
    const second = Buffer.from(first);
    second[second.length - 1] = 0xff;
    const [a, b, obsolete] = await nativeDeskFiles(t, [{ name: 'same.bin', bytes: first }, { name: 'same.bin', bytes: second },
      { name: 'remove-me.txt', bytes: Buffer.from('not carried') }]);
    const browser = await launchDeskEvidenceBrowser(t);
    const h = await openPausedDeskPage(browser, f.origin, f.tokens.reviewer, f.commands!.paths);
    const { page } = h;
    const original = [b!, a!];
    try {
      await page.goto(f.origin);
      const needs = [root.id, restricted.id, other.id];
      const form = await fillCreate(page, f.spaces.shared.id, text, needs);
      await form.locator('[name="files"]').setInputFiles([a!.path, b!.path, obsolete!.path]);
      await form.getByRole('button', { name: '移除附件' }).press('Enter');
      await form.locator('[name="fileOrder"]').selectOption('1');
      await form.getByRole('button', { name: '上移附件' }).press('Enter');
      assert.equal(await form.locator('[name="fileOrder"] option').count(), 2);
      assert.deepEqual(f.writeCalls, []);
      assert.equal(h.requests.filter(({ method }) => method === 'POST').length, 0);
      await form.locator('[name="noSync"]').uncheck();
      await captureDeskSurface(page, 'laf1-create-native-selected');
      f.changeCommandFault(({ kind }) => { if (kind === 'create') throw new Error('Genuine create ACK loss'); });
      await form.getByRole('button', { name: '创建请求' }).press('Enter');
      await form.getByText('结果未确认。请检查原提交，不要重新发送。').waitFor();
      const sent = f.requests.find(({ command }) => command?.phase === 'send')!;
      const id = sent.command!.submissionId!;
      const landed = await f.sdk.posted(id);
      const carried = (await f.sdk.thread(landed.id, { limit: 1 })).message;
      assert.deepEqual([carried.id, carried.text, carried.noSync, carried.channel, carried.task?.needs, carried.task?.owner],
        [landed.id, text, false, f.spaces.shared.id, needs, (await f.sdk.me()).actor]);
      assert.deepEqual(f.writeCalls, ['upload', 'upload', 'createTask']);
      await form.getByRole('button', { name: '检查原提交' }).press('Enter');
      await form.getByText('已确认创建请求。').waitFor();
      await form.getByRole('link', { name: '读取已创建的请求' }).press('Enter');
      await page.waitForURL(f.origin + path + '/' + carried.id);
      const links = page.locator('.timeline li').filter({ hasText: text.trim().split('\n')[0]! }).locator('a[download]');
      const literal = await proveNativeDownloads(page, links, f.sdk, carried.attachments!, original);
      await captureDeskSurface(page, 'laf1-create-native-downloads');
      // The literal links are not access grants.
      for (const link of literal) {
        const authorized = await f.get(link, f.tokens.reader);
        assert.equal(authorized.status, 200);
        await authorized.arrayBuffer();
      }
      const reads = f.byteCalls.length;
      f.removeReaderMembership();
      for (const link of literal) assert.equal((await f.get(link, f.tokens.reader)).status, 404);
      assert.equal(f.byteCalls.length, reads);
      await useDeskCookie(h.context, f.tokens.reviewer);
      await page.goto(f.origin + f.delivery!.path);
      const live = page.locator('a[download]').first();
      const download = page.waitForEvent('download');
      await live.press('Enter');
      assert.equal(await (await download).failure(), null);
      assert.deepEqual(h.requests.flatMap(({ command }) => command ? [[command.phase, command.submissionId]] : []),
        [['prepare', undefined], ['send', id], ['reconcile', id]]);
      assert.deepEqual(h.errors, []);
      t.diagnostic(JSON.stringify({ id, carrying: carried.id, literal, sizes: original.map(({ bytes }) => bytes.length),
        commands: f.requests.filter(({ command }) => command) }));
    } finally { await h.context.close(); await f.joinPages(); await f.joinCommands(); await browser.close(); }
  });
