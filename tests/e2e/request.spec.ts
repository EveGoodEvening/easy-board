import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Page } from 'playwright';
import { presentLocalTechnicalDetails } from '../../src/domain/agent-local.js';
import { presentRequest } from '../../src/domain/request-view.js';
import { detailPage, document as deskDocument } from '../../src/server/desk-html.js';
import { agentHistory, captureDeskSurface, connectBrowser, deliveryName, launchDeskEvidenceBrowser, nativeDeskFiles,
  pasteDeskText, proveNativeDownloads } from '../support/desk-loopback.js';

const sameBoard = '# 独立确认 CLI 连接同一个 Board，并使用调用者自己的现有凭据；无法确认就停止。';
const readRecipe = (id: string) => [
  sameBoard,
  '# 此读取可能返回整个讨论串和待处理计划；使用或转发前，独立确认读者有权访问全部内容；无法确认就停止。',
  '# Desk 不验证 CLI 连接、凭据或读取权限，也不授予读取完整讨论串或待处理计划的权限。',
  `vb read '${id}'`,
].join('\n');
const reopenRecipe = (id: string) => [
  sameBoard,
  '# 独立确认使用该凭据的调用者是此任务的实际所有者，并且确实有权重新打开这一个任务；无法确认就停止。',
  '# Desk 不验证 CLI 连接、凭据、所有者身份或有效权限，也不授予重新打开任务的权限。',
  '# 变更前先重新读取，变更后再读取实际结果；本页状态只是一次观察。',
  '# 结果不确定时不要重发；后续状态不能证明是哪次操作生效，也不能排除请求迟到。',
  '# 这是外部 Board 变更，不是 Desk 重试、放行、开始工作的证明，也不能继续原提交。',
  `vb tasks reopen '${id}'`,
].join('\n');
const ordinaryHelp = [
  '# 0.57.0 官方 CLI 的静态帮助；这两行不会发送请求或回复。',
  '# 不是 Desk 提交的转移、重试或恢复命令；不要删除 --help 后当作本次提交使用。',
  'vb tasks create --help',
  'vb reply --help',
].join('\n');
const recipeNames = {
  read: '读取此请求（POSIX shell）',
  'ordinary-help': '另行新建或补充：官方 CLI 语法参考（0.57.0）',
  reopen: '失败任务：供 Board 所有者使用的外部命令（POSIX shell）',
};
type Recipe = keyof typeof recipeNames;

async function expandTechnical(page: Page) {
  const detail = page.locator('details.agent-tech');
  const summary = detail.locator('summary');
  assert.equal(await detail.getAttribute('open'), null);
  for (const recipe of await detail.locator('textarea').all()) assert.equal(await recipe.isVisible(), false);
  await summary.press('Enter');
  await detail.getByText('only on a CLI connected to the same Board', { exact: true }).waitFor();
  assert(await summary.evaluate((el) => document.activeElement === el));
  assert.equal(await detail.locator('textarea').first().isVisible(), true);
}

async function selectRecipe(page: Page, id: Recipe) {
  const field = page.getByRole('textbox', { name: recipeNames[id], exact: true });
  await page.keyboard.press('Tab');
  assert(await field.evaluate((el) => document.activeElement === el), 'Recipe must be reachable by keyboard');
  await page.keyboard.press('Control+a');
  return field.evaluate((el: HTMLTextAreaElement) => {
    if (!el.readOnly || el.wrap !== 'soft' || el.form !== null || !el.value ||
        el.selectionStart !== 0 || el.selectionEnd !== el.value.length) {
      throw new Error('Expected a native readonly selection outside forms');
    }
    return el.value.slice(el.selectionStart, el.selectionEnd);
  });
}

async function assertRecipeFits(page: Page, id: Recipe, phase: 'pre-focus' | 'selected' = 'selected') {
  const geometry = await page.locator(`#technical-${id}`).evaluate((el: HTMLTextAreaElement, phase) => {
    const { top, right, bottom, left, height, width } = el.getBoundingClientRect();
    const clippingAncestors: string[] = [];
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      const bounds = parent.getBoundingClientRect();
      const x = bounds.left + parent.clientLeft;
      const y = bounds.top + parent.clientTop;
      const paint = /\b(?:paint|strict|content)\b/u.test(style.contain);
      const clipsX = paint || style.overflowX !== 'visible';
      // The document scrollport may scroll vertically; the disclosure's ancestors must not crop it.
      const pageScroll = parent === document.scrollingElement && /^(?:auto|scroll)$/u.test(style.overflowY);
      const clipsY = paint || (!pageScroll && style.overflowY !== 'visible');
      if (style.clipPath !== 'none' || style.clip !== 'auto' ||
          (clipsX && (left < x - 1 || right > x + parent.clientWidth + 1)) ||
          (clipsY && (top < y - 1 || bottom > y + parent.clientHeight + 1))) {
        clippingAncestors.push(parent.id || parent.tagName);
      }
    }
    return {
      focus: phase === 'pre-focus'
        ? document.activeElement === el.closest('details')?.querySelector('summary') && el.selectionStart === el.selectionEnd
        : document.activeElement === el && el.matches(':focus-visible'),
      bounds: width > 0 && height >= 44 && left >= 0 && right <= innerWidth &&
        document.documentElement.scrollWidth <= innerWidth,
      offsets: [el.scrollTop, el.scrollLeft],
      overflow: [el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth],
      clippingAncestors,
    };
  }, phase);
  const label = `${page.viewportSize()?.width}px ${id} ${phase}`;
  assert(geometry.focus && geometry.bounds, `${label}: ${JSON.stringify(geometry)}`);
  assert.deepEqual(geometry.offsets, [0, 0], label);
  assert(geometry.overflow.every((excess) => excess <= 1), `${label}: ${JSON.stringify(geometry)}`);
  assert.deepEqual(geometry.clippingAncestors, [], label);
}

async function captureRecipesAtRest(page: Page, entries: readonly Recipe[], capture: () => Promise<void>) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const { promise, resolve } = Promise.withResolvers<void>();
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    await promise;
  });
  assert.equal(await page.locator('details.agent-tech textarea').count(), entries.length);
  for (const id of entries) await assertRecipeFits(page, id, 'pre-focus');
  await capture();
}

// Local Board 0.57.0 allocates message IDs from its log index; the in-memory
// fixture has no public seed for this ID. These are presentation inputs only.
const boundaryId = String(Number.MAX_SAFE_INTEGER);
const boundaryRecipes = [
  ['read', readRecipe(boundaryId)], ['ordinary-help', ordinaryHelp], ['reopen', reopenRecipe(boundaryId)],
] as const;

function failedBoundaryPage() {
  const id = boundaryId;
  const space = { id: 'shared', title: 'Shared' };
  const target = { mode: 'local', source: {}, revision: {}, generation: 1, spaceId: space.id, rootId: id, version: 1 };
  const root = { ...target, messageId: id, messageVersion: 1, deleted: false, observedAt: 0,
    task: { state: 'failed', owner: 'owner', actor: 'actor', claimant: null } };
  const technical = presentLocalTechnicalDetails({ target, root, now: 0, disclosure: { target } });
  return detailPage([space], presentRequest({
    id, title: 'Failed — renderer-only presentation', space, sourceStatus: 'failed', entries: [],
  }), {
    technical, currentClaim: 'absent', result: null, blockedReason: undefined, dependencies: [],
  });
}

test('F50 C10 renderer boundary: exact recipes for the largest canonical 16-digit root', () => {
  const { body } = failedBoundaryPage();
  assert.deepEqual([...body.matchAll(/<textarea id="technical-(read|ordinary-help|reopen)" readonly wrap="soft" rows="\d+">([^<]*)<\/textarea>/gu)]
    .map(([, field, value]) => [field, value!.replaceAll('&#39;', "'")]), boundaryRecipes);
});

test('F50 C10 renderer-only layout: largest canonical 16-digit root', { timeout: 30_000 }, async (t) => {
  const { html } = deskDocument(failedBoundaryPage());
  const url = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
  const browser = await launchDeskEvidenceBrowser(t);
  try {
    const context = await browser.newContext({ offline: true, reducedMotion: 'reduce', locale: 'zh-CN', hasTouch: true });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(3000);
      for (const width of [1440, 390, 320]) {
        await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
        await page.goto(url);
        await expandTechnical(page);
        await captureRecipesAtRest(page, boundaryRecipes.map(([field]) => field),
          () => captureDeskSurface(page, `f50-renderer-only-pre-focus-${width}`, width));
        for (const [field, expected] of boundaryRecipes) {
          assert.equal(await selectRecipe(page, field), expected);
          await assertRecipeFits(page, field);
        }
      }
    } finally { await context.close(); }
  } finally { await browser.close(); }
});

async function selectOrdinaryHelp(page: Page) {
  const technical = page.locator('details.agent-tech');
  if (await technical.getAttribute('open') === null) await expandTechnical(page);
  else await technical.locator('summary').focus();
  await selectRecipe(page, 'read');
  assert.equal(await selectRecipe(page, 'ordinary-help'), ordinaryHelp);
}

test('C.detail W.request: actual historical progress and current canceled reason', { timeout: 30_000 }, async (t) => {
  await connectBrowser(t, async ({ fixture: f, page, goto, narrow, capture, useToken }) => {
    const x = f.detailFacts!;
    const { message: root, replies } = await x.receipt.thread(x.root.id, { after: x.root.id });
    assert(!root.deleted && root.task?.state === 'canceled' && root.task.reason);
    const [earlier, latest, ordinary, stale, note] = replies;
    assert(earlier && latest && ordinary && stale && note);
    assert.deepEqual(replies.map(({ id }) => id), [x.earlier.id, x.latest.id, x.ordinary.id, x.stale.id, x.note.id]);
    assert(replies.every((entry, index) => index === 0 || Date.parse(entry.createdAt) > Date.parse(replies[index - 1]!.createdAt)));
    assert.equal(ordinary.labels.kind, 'progress');
    assert.equal(ordinary.noSync, true);
    for (const message of [earlier, latest, note]) {
      assert.equal(x.roles.get(message.id)?.version, message.version);
    }
    assert(stale.version > x.roles.get(stale.id)!.version);
    const iso = ({ createdAt }: { createdAt: string }) => new Date(createdAt).toISOString();
    await goto(f.urls.shared);
    const detailLink = page.getByRole('link', { name: root.text, exact: true });
    assert.equal(await detailLink.getAttribute('href'), x.canceledPath);
    await detailLink.press('Enter');
    await page.waitForURL(f.origin + x.canceledPath);
    await page.getByRole('heading', { name: root.text, exact: true }).waitFor();
    assert.equal(await page.locator('.heading .chip').textContent(), '已取消');
    const progress = page.getByRole('region', { name: '最近记录的进度', exact: true });
    const cancellation = page.getByRole('region', { name: '取消原因', exact: true });
    assert.equal(await progress.locator('.copy').textContent(), latest.text);
    assert.equal(await progress.locator('time').getAttribute('datetime'), iso(latest));
    await cancellation.getByRole('heading', { name: '取消原因', level: 2, exact: true }).waitFor();
    assert.deepEqual(
      (await cancellation.innerText()).trim().split(/\s+/),
      `取消原因 ${root.task.reason}`.trim().split(/\s+/),
    );
    assert.equal(await cancellation.locator('.copy').textContent(), root.task.reason);
    assert.equal(await cancellation.locator('time').count(), 0);
    assert.equal(await cancellation.locator(
      'a[href], area[href], button, input, select, textarea, form, details, summary, label, ' +
      '[tabindex], [contenteditable]:not([contenteditable="false"]), ' +
      '[role~="button"], [role~="link"], [role~="checkbox"], [role~="switch"], [role~="textbox"]',
    ).count(), 0);
    const record = page.locator('.detail-grid section > .timeline > li');
    assert.deepEqual(await record.evaluateAll((rows) => rows.map((row) => [
      row.querySelector('strong')?.textContent, row.querySelector('time')?.getAttribute('datetime'),
      row.querySelector('.copy')?.textContent,
    ])), [
      ['需求', iso(root), root.text], ['进度', iso(earlier), earlier.text], ['进度', iso(latest), latest.text],
      ['回复', iso(ordinary), ordinary.text], ['回复', iso(stale), stale.text],
    ]);
    const notes = page.getByText('1 条工作笔记', { exact: true });
    const noteText = notes.locator('..').locator('.copy');
    assert.equal(await notes.locator('..').getAttribute('open'), null);
    assert.equal(await noteText.isVisible(), false);
    for (const width of [1440, 390, 320]) {
      await narrow(width);
      await capture(`c-detail-canceled-${width}`);
    }
    await notes.press('Enter');
    await noteText.waitFor();
    assert.equal(await noteText.textContent(), note.text);
    assert.equal(await notes.locator('..').locator('time').getAttribute('datetime'), iso(note));
    assert(await notes.evaluate((el) => el === document.activeElement));
    // This fixture has no command grant, dependency targets, or files on this request.
    // Native disclosures and read navigation are not task commands.
    const detail = page.getByRole('main');
    assert.equal(await page.locator('form, button, [role~="button"], input[type="submit"], input[type="image"]').count(), 0);
    const readTargets = new Set([f.urls.shared, x.canceledPath, `${x.canceledPath}/connect-agent`]);
    for (const href of await detail.locator('a[href], area[href], [role~="link"]').evaluateAll(
      (links) => links.map((link) => link.getAttribute('href')),
    )) {
      assert(href !== null && readTargets.has(href), `Unexpected request detail link: ${href}`);
    }
    assert.equal(await page.getByRole('link', { name: /取消|重试|\bcancel\b|\bretry\b/i, includeHidden: true }).count(), 0);

    const { message: failed } = await x.receipt.thread(x.failed.id);
    assert(!failed.deleted && failed.task?.state === 'failed' && failed.task.reason);
    await goto(x.failedPath);
    assert.equal(await page.locator('.heading .chip').textContent(), '没做成');
    assert.equal(await page.locator('section.issue .copy').textContent(), failed.task.reason);
    assert.equal(await cancellation.count(), 0);
    assert.equal(await progress.count(), 0);

    const { message: blocked } = await x.receipt.thread(f.urls.blocked.split('/').at(-1)!);
    assert(!blocked.deleted && blocked.task?.state === 'blocked' && blocked.task.blocked?.reason);
    await goto(f.urls.blocked);
    assert.equal(await page.locator('section.hold .copy').textContent(), blocked.task.blocked.reason);
    assert.equal(await cancellation.count(), 0);
    assert.equal(await progress.count(), 0);

    const missing = await goto('/absent', 404);
    f.revokeReaderAudience(root.channel);
    assert.equal(await goto(x.canceledPath, 404), missing);
    const { message: stillLive } = await x.receipt.thread(root.id);
    assert.equal(stillLive.deleted, false);
    assert.equal(stillLive.task?.reason, root.task.reason);
    await useToken(f.tokens.reviewer);
    assert.equal(await goto(`${f.urls.restricted}/requests/${root.id}`, 404), missing);
    await goto(x.canceledPath);
    assert.equal(await cancellation.locator('.copy').textContent(), root.task.reason);
    await x.deleteRoot();
    const { message: deleted } = await x.receipt.thread(root.id);
    assert(deleted.deleted && deleted.version > root.version);
    assert.equal(await goto(x.canceledPath, 404), missing);
    assert.equal(await page.locator('.detail-grid').count(), 0);
  }, { detailFacts: true, connect: false });
});

test('EV18.agent-local W.request: keyboard C10 disclosure reads exact facts without changing work history', { timeout: 45_000 }, async (t) => {
  await connectBrowser(t, async ({ fixture: f, page, goto, capture, useToken }) => {
    const { root, urls, other, now } = f.agents!;
    const widths = [1440, 390, 320];
    const before = await f.sdk.thread(root.id, { after: root.id });
    assert(before.message.task?.state === 'claimed' && before.message.id === root.id);
    const tech = page.locator('.agent-tech');
    for (const width of widths) {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
      await goto(urls.detail);
      const history = await page.locator('.timeline').allTextContents();
      const traffic = f.requests.length;
      const writes = f.writeCalls.length;
      await expandTechnical(page);
      await captureRecipesAtRest(page, ['read', 'ordinary-help'], () => capture(`ev18-request-pre-focus-${width}`));
      const selected = await selectRecipe(page, 'read');
      assert.equal(selected, readRecipe(root.id));
      assert.doesNotMatch(selected, /ev18-exact-owner|ev18-observed-worker|<narrow>/u);
      await assertRecipeFits(page, 'read');
      assert.equal(await selectRecipe(page, 'ordinary-help'), ordinaryHelp);
      await assertRecipeFits(page, 'ordinary-help');
      assert.deepEqual(await page.locator('.timeline').allTextContents(), history);
      assert.equal(f.requests.length, traffic, 'Opening and selecting recipes must not send any request');
      assert.equal(f.writeCalls.length, writes);
    }
    const fields = await tech.locator('.agent-facts dt, .agent-facts dd, section:not([aria-labelledby]) dt, section:not([aria-labelledby]) dd').allTextContents();
    assert.deepEqual(fields, [
      '消息 ID', root.id, 'Board 空间', root.channel, '任务所有者 (task.owner)', root.task!.owner,
      '任务发起者 (task.by)', root.task!.by, '根消息作者', root.by.actor, '当前接单者', root.task!.claim!.actor,
      'topic', root.labels.topic,
    ]);
    assert.equal(await tech.locator('time').getAttribute('datetime'), new Date(now).toISOString());
    assert.match(await tech.innerText(), /local supplied observation[\s\S]*没有已验证的 Desk 审批、回答、取消或重试等价命令/);
    assert.equal(await tech.getByRole('textbox', { name: recipeNames.reopen, exact: true }).count(), 0);
    assert.deepEqual(await f.sdk.thread(root.id, { after: root.id }), before);
    await (await f.sdk.tasks.claim(other.id)).fail('用于外部命令选择的实际失败记录');
    const failed = await f.sdk.thread(other.id, { after: other.id });
    assert(failed.message.task?.state === 'failed' && failed.message.task.claim === null);
    assert.equal(failed.message.id, other.id);
    const failedRead = readRecipe(other.id);
    const failedReopen = reopenRecipe(other.id);
    for (const width of widths) {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
      await goto(urls.other);
      const traffic = f.requests.length;
      const writes = f.writeCalls.length;
      const history = await page.locator('.timeline').allTextContents();
      await expandTechnical(page);
      await captureRecipesAtRest(page, ['read', 'ordinary-help', 'reopen'],
        () => capture(`d31-request-failed-pre-focus-${width}`));
      for (const [field, expected] of [['read', failedRead], ['ordinary-help', ordinaryHelp], ['reopen', failedReopen]] as const) {
        assert.equal(await selectRecipe(page, field), expected);
        await assertRecipeFits(page, field);
      }
      assert.deepEqual(await page.locator('.timeline').allTextContents(), history);
      assert.equal(f.requests.length, traffic, 'Opening and selecting recipes must not send any request');
      assert.equal(f.writeCalls.length, writes);
    }
    assert.match(await tech.innerText(), /未观察到标签/);
    assert(!(await tech.innerText()).includes(root.task!.owner));
    for (const recipe of [failedRead, failedReopen]) {
      for (const warning of recipe.split('\n').slice(0, -1)) {
        assert.equal(await tech.getByText(warning.slice(2), { exact: true }).filter({ visible: true }).count(),
          warning === sameBoard ? 2 : 1, warning);
      }
    }
    assert(!failedReopen.includes(failed.message.task.owner));
    assert.equal(await tech.locator('bdi').textContent(), failed.message.task.owner);
    assert.equal(await tech.locator('form, a[href], button').count(), 0);
    const failedTraffic = f.requests.length;
    const failedWrites = f.writeCalls.length;
    const summary = tech.locator('summary');
    await page.keyboard.press('Shift+Tab'); // Reopen → help → read → summary.
    assert(await tech.getByRole('textbox', { name: recipeNames['ordinary-help'], exact: true })
      .evaluate((el) => document.activeElement === el));
    await page.keyboard.press('Shift+Tab');
    assert(await page.locator('#technical-read').evaluate((el) => document.activeElement === el));
    await page.keyboard.press('Shift+Tab');
    assert(await summary.evaluate((el) => document.activeElement === el));
    await page.keyboard.press('Enter');
    assert.equal(await tech.getAttribute('open'), null);
    for (const field of await tech.locator('textarea').all()) assert.equal(await field.isVisible(), false);
    await page.keyboard.press('Tab');
    assert(await tech.evaluate((el) => !el.contains(document.activeElement)));
    await page.keyboard.press('Shift+Tab');
    assert(await summary.evaluate((el) => document.activeElement === el));
    await expandTechnical(page);
    assert.equal(await selectRecipe(page, 'read'), failedRead);
    assert.equal(await selectRecipe(page, 'ordinary-help'), ordinaryHelp);
    assert.equal(await selectRecipe(page, 'reopen'), failedReopen);
    assert.equal(f.requests.length, failedTraffic, 'Closing and reopening the disclosure must not send any request');
    assert.equal(f.writeCalls.length, failedWrites);
    assert.deepEqual(await f.sdk.thread(other.id, { after: other.id }), failed);
    assert(f.requests.every(({ method }) => method === 'GET'), 'Viewing and selecting must not send a write');
    await goto(f.urls.finished);
    const notes = page.getByText(/条工作笔记/);
    await notes.waitFor();
    assert.equal(await notes.locator('..').getAttribute('open'), null);
    await notes.press('Enter');
    await page.getByText(f.values.noteText).waitFor();
    await page.getByRole('heading', { name: '结果', exact: true }).waitFor();
    await goto(f.urls.blocked);
    await page.getByText(f.values.reason).waitFor();
    await useToken(f.tokens.reviewer);
    assert.doesNotMatch(await goto(urls.detail), /技术详情|<details[^>]+agent-tech|<(?:textarea|label)\b[^>]*\s(?:id|for)="technical-ordinary-help"|vb (?:tasks create|reply) --help|ev18-root-author|ev18-exact-owner|&lt;narrow&gt;/u);
  }, { agents: true });
});

test('EV18.agent-local W.request: expanded C10 is cloaked through trusted persisted history and held optional revocation', { timeout: 35_000 }, async (t) => {
  await agentHistory(t, 'failed-detail', async (page) => {
    const id = new URL(page.url()).pathname.split('/').at(-1)!;
    assert.equal(await page.locator('.heading .chip').textContent(), '没做成');
    await expandTechnical(page);
    assert.equal(await selectRecipe(page, 'read'), readRecipe(id));
    assert.equal(await selectRecipe(page, 'ordinary-help'), ordinaryHelp);
    assert.equal(await selectRecipe(page, 'reopen'), reopenRecipe(id));
    const reopen = page.locator('#technical-reopen');
    assert.equal(await reopen.isVisible(), true);
    await assertRecipeFits(page, 'reopen');
    await page.keyboard.press('Shift+Tab');
    await assertRecipeFits(page, 'ordinary-help');
  }, (f) => {
    const { principal, source, revision, generation, spaceId, guides } = f.agents!.grants.reader;
    f.publishAgents({ principal, source, revision, generation, spaceId, guides });
  }, async (page, html) => {
    assert.doesNotMatch(html, /技术详情|<details[^>]+agent-tech|任务所有者 \(task\.owner\)|<(?:textarea|label)\b[^>]*\s(?:id|for)="technical-(?:read|ordinary-help|reopen)"|vb (?:read|tasks reopen|tasks create --help|reply --help)|ev18-other-owner/u);
    assert.equal(await page.locator('.agent-tech, #technical-read, #technical-ordinary-help, #technical-reopen').count(), 0);
    assert.equal(await page.locator('.heading .chip').textContent(), '没做成');
    assert.equal(await page.getByRole('link', { name: '连接自己的助手', exact: true }).getAttribute('href'),
      `${new URL(page.url()).pathname}/connect-agent`);
  });
});

test('EV10.files local supporting W.request: keyboard downloads save exact root, paged reply and work-note bytes',
  { timeout: 30_000 }, async (t) => {
    await connectBrowser(t, async ({ fixture: f, page, goto, narrow, capture, useToken }) => {
      const data = f.delivery!;
      await goto(data.path);
      assert.equal(await page.title(), '请求详情 · Board Desk');
      assert.equal(await page.locator('.agent-tech, form, iframe').count(), 0);
      const plain = page.locator('.timeline > li').filter({ has: page.getByText('分页后的普通回复', { exact: true }) });
      const note = page.locator('details .timeline > li').filter({ has: page.getByText('分页后的工作笔记', { exact: true }) });
      const root = page.locator('.timeline > li').filter({ has: page.getByText(data.root.text, { exact: true }) });
      const workNotes = page.getByText('1 条工作笔记', { exact: true });
      assert.equal(await note.isVisible(), false);
      await workNotes.press('Enter');
      await note.waitFor();
      const live = [root, plain, note].map((entry) => entry.getByRole('link', { name: deliveryName, exact: true }));
      const urls: string[] = [];
      const artifactDirectory = process.env.DESK_READ_ARTIFACTS;
      if (artifactDirectory) await mkdir(artifactDirectory, { recursive: true });
      for (const [index, width] of [1440, 390, 320].entries()) {
        await narrow(width);
        const link = live[index]!;
        await link.focus();
        await link.scrollIntoViewIfNeeded();
        assert(await link.evaluate((element) => {
          const rect = element.getBoundingClientRect();
          return document.activeElement === element && rect.height >= 44 && rect.left >= 0 && rect.right <= innerWidth;
        }));
        await capture(`i3dr-detail-${width}`);
        const { carrying, file } = data.joins[index]!;
        const href = (await link.getAttribute('href'))!;
        urls.push(href);
        assert.equal(new URL(href, f.origin).pathname, `${data.path}/messages/${carrying.id}/attachments/${file.id}`);
        const event = page.waitForEvent('download');
        await page.keyboard.press('Enter');
        const download = await event;
        assert.equal(download.url(), f.origin + href);
        assert.equal(download.suggestedFilename(), deliveryName);
        const saved = artifactDirectory ? join(artifactDirectory, `i3dr-saved-${width}.html`) : await download.path();
        if (artifactDirectory) await download.saveAs(saved);
        const stored = await f.sdk.download(file.id);
        assert.equal(stored.status, 200);
        assert.deepEqual(await readFile(saved), Buffer.from(await stored.arrayBuffer()));
        assert.equal(page.url(), f.origin + data.path);
        assert.equal(await page.locator('#loading').textContent(), '');
      }
      await useToken(f.tokens.empty);
      const missing = await goto('/absent', 404);
      assert.equal(await goto(data.path, 404), missing);
      assert.equal(await page.locator('[download]').count(), 0);
      await capture('i3dr-denied-320');
      for (const href of urls) assert.equal(await goto(href, 404), missing);
      assert.deepEqual(f.byteCalls, data.joins.map(({ file }) => file.id));
    }, { delivery: true });
  });

test('I3dr DR8: attachment-only native history stays cloaked through held reauthorization', { timeout: 35_000 }, async (t) => {
  await agentHistory(t, 'attachments', async (page) => {
    assert.equal(await page.title(), '请求详情 · Board Desk');
    assert.equal(await page.locator('.agent-tech').count(), 0);
    const link = page.getByRole('link', { name: deliveryName, exact: true }).first();
    await link.waitFor();
    await link.focus();
    assert(await link.evaluate((el) => el === document.activeElement));
  }, (f) => f.removeReaderMembership());
});

test('D20 W.request: lost ACK on a held task, explicit same-ID check finds the second forward window',
  { timeout: 30_000 }, async (t) => {
    await connectBrowser(t, async ({ fixture: f, page, goto, capture, narrow }) => {
      const { root } = f.commands!;
      const before = (await f.sdk.thread(root.id)).message;
      const text = '  真实补充🙂\n第二行  ';
      const draft = page.getByLabel('补充说明', { exact: true });
      const privacy = page.getByLabel('不同步这条补充说明');
      f.grantReaderTechnical(before.channel, root.id);
      await goto(root.path);
      await draft.fill(text);
      const originalForm = await page.locator('#desk-reply').elementHandle();
      const originalCheck = page.getByRole('button', { name: '检查原提交' });
      const originalUrl = f.origin + root.path;
      const originalTime = await page.evaluate(() => performance.timeOrigin);
      async function visitHelp(submissionId?: string) {
        const state = async () => ({
          text: await draft.inputValue(), privacy: await privacy.isChecked(),
          draftReadonly: await draft.getAttribute('readonly'), checkEnabled: await originalCheck.isEnabled(),
          doc: await page.evaluate(() => performance.timeOrigin), url: page.url(),
        });
        const prior = await state();
        const requestStart = f.requests.length;
        const writeStart = f.writeCalls.length;
        await selectOrdinaryHelp(page);
        assert(await originalForm.evaluate((node) => node === document.getElementById('desk-reply')));
        assert.equal(prior.doc, originalTime);
        assert.equal(prior.url, originalUrl);
        assert.deepEqual(await state(), prior);
        const markup = await page.locator('[aria-labelledby="technical-ordinary-help-title"]').evaluate((el) => el.outerHTML);
        assert(!markup.includes('真实补充') && !markup.includes('第二行') && !markup.includes('noSync'));
        if (submissionId) assert(!markup.includes(submissionId));
        assert.equal(f.requests.length, requestStart, 'Native selection sends no request');
        assert.equal(f.writeCalls.length, writeStart);
      }
      await visitHelp();
      assert.equal(await draft.inputValue(), text);
      assert(await privacy.isChecked());
      for (const width of [1440, 390, 320]) {
        await narrow(width);
        await draft.focus();
        assert(await draft.evaluate((el) => el === document.activeElement && !el.closest('[inert]')));
        await capture(`d20-reply-${width}`);
      }
      f.changeCommandFault(({ kind }) => { if (kind === 'reply') throw new Error('real ACK lost after effect'); });
      const submit = page.getByRole('button', { name: '提交补充说明' });
      await submit.tap();
      await page.getByText('结果未确认。请检查原提交，不要重新发送。').waitFor();
      assert.equal(await draft.inputValue(), text);
      assert(await page.getByLabel('不同步这条补充说明').isChecked());
      const send = f.requests.find(({ command }) => command?.phase === 'send')!;
      const id = send.command!.submissionId!;
      assert.deepEqual(f.writeCalls, ['post'], 'client lost one reply ACK, not a second effect or non-reply mutation');
      await visitHelp(id);
      const oracleStart = f.writeCalls.length;
      const posted = await f.sdk.posted(id);
      for (let i = 0; i < 32; i++) await f.sdk.reply(root.id, `后续说明 ${i + 1}`);
      assert.deepEqual(f.writeCalls.slice(oracleStart), Array<string>(32).fill('post'), 'independent later placements');
      const oracleEnd = f.writeCalls.length;
      const first = (await f.sdk.thread(root.id, { after: root.id, limit: 32 })).replies;
      const second = (await f.sdk.thread(root.id, { after: first.at(-1)!.id, limit: 32 })).replies;
      const tail = (await f.sdk.thread(root.id, { limit: 32 })).replies;
      assert(!first.some(({ id }) => id === posted.id) && !tail.some(({ id }) => id === posted.id));
      assert(second.some(({ id }) => id === posted.id));
      await capture('d20-reply-unknown-320');
      const attemptTraffic = f.requests.filter(({ command }) => command);
      assert.deepEqual(attemptTraffic.map(({ command }) => command?.phase), ['prepare', 'send']);
      const freshTabs: Page[] = [];
      const documentTimes = new Set([originalTime]);
      try {
        for (let read = 0; read < 2; read++) {
          if (read > 0) await page.bringToFront();
          const pages = page.context().pages();
          const readStart = f.requests.length;
          const open = page.context().waitForEvent('page', { timeout: 6000 });
          void open.catch(() => {});
          await page.getByRole('link', { name: '重新读取请求（新标签页）', exact: true }).press('Enter');
          const fresh = await open;
          freshTabs.push(fresh);
          fresh.setDefaultTimeout(4000);
          await fresh.waitForURL(originalUrl);
          const newDraft = fresh.getByLabel('补充说明', { exact: true });
          await newDraft.waitFor();
          assert.deepEqual(page.context().pages(), [...pages, fresh]);
          const freshTime = await fresh.evaluate(() => performance.timeOrigin);
          assert(!documentTimes.has(freshTime), 'each fresh tab has a distinct document');
          documentTimes.add(freshTime);
          const reads = f.requests.slice(readStart).filter(({ path }) => path === root.path);
          assert.deepEqual(reads.map(({ method, kind, status }) => [method, kind, status]), [['GET', 'navigation', 200]]);
          assert(reads[0]!.auth.some(({ token }) => token === f.tokens.reader));
          assert(reads[0]!.operations.some(({ kind, rootId }) => kind === 'detail' && rootId === root.id));
          assert.equal(await newDraft.inputValue(), '');
          assert(await fresh.getByLabel('不同步这条补充说明').isChecked());
          assert(await fresh.getByRole('button', { name: '检查原提交' }).isDisabled());
          assert.equal(await fresh.getByText('结果未确认。请检查原提交，不要重新发送。').isVisible(), false);
          assert.equal(page.url(), originalUrl);
          assert(await originalForm.evaluate((node) => node === document.getElementById('desk-reply')));
          assert.equal(await draft.inputValue(), text);
          assert(await page.getByLabel('不同步这条补充说明').isChecked());
          assert(await page.getByText('结果未确认。请检查原提交，不要重新发送。').isVisible());
          assert(await originalCheck.isEnabled());
          assert.deepEqual(f.requests.filter(({ command }) => command), attemptTraffic);
          assert.deepEqual(f.writeCalls.slice(oracleEnd), [], 'each fresh read is read-only');
        }
      } finally { for (const fresh of freshTabs) await fresh.close(); }
      t.diagnostic(`two signed, read-only fresh documents; original/fresh timeOrigins: ${[...documentTimes].join(', ')}`);
      await page.bringToFront();
      await originalCheck.press('Enter');
      await page.getByText('已确认补充说明。').waitFor();
      const check = f.requests.find(({ command }) => command?.phase === 'reconcile')!;
      assert.equal(check.command?.submissionId, id);
      assert.deepEqual(check.commandOps, [{ kind: 'me' }, { kind: 'posted', id },
        { kind: 'receipt', id: root.id, after: root.id, limit: 32 },
        { kind: 'receipt', id: root.id, after: first.at(-1)!.id, limit: 32 }]);
      await visitHelp(id);
      assert.deepEqual([posted.text, posted.noSync, posted.re], [text, true, root.id]);
      assert.equal(await page.locator('.timeline').getByText(text.trim()).count(), 0, 'no optimistic timeline');
      await page.getByRole('link', { name: '重新读取工作记录' }).press('Enter');
      await page.locator('.timeline li .copy').filter({ hasText: '真实补充' }).waitFor();
      assert((await page.locator('.timeline li .copy').allTextContents()).includes(text));
      const after = (await f.sdk.thread(root.id)).message;
      assert.deepEqual(after.task?.blocked, before.task?.blocked);
      assert.equal(after.task?.state, 'blocked');
      assert.equal(after.noSync, false);
      assert.deepEqual(f.requests.filter(({ command }) => command).map(({ command }) => command!.phase),
        ['prepare', 'send', 'reconcile']);
      assert.deepEqual(f.writeCalls.slice(oracleEnd), [], 'reconciliation and navigation are read-only');
      t.diagnostic(JSON.stringify([send, check].map(({ path, method, command, commandOps }) => ({ path, method, command, commandOps }))));
    }, { commands: 'local-compose' });
  });

test('B7 W.request: native text limit and original attempt', { timeout: 30_000 }, async (t) => {
  await connectBrowser(t, async ({ fixture: f, page, goto, capture, narrow }) => {
    const { other: root } = f.commands!;
    const endpoint = `${root.path}/replies`;
    const before = await f.sdk.thread(root.id, { after: root.id });
    const form = page.locator('#desk-reply');
    const draft = form.locator('#reply-text');
    const count = form.locator('#reply-text-count');
    const error = form.locator('#reply-text-error');
    const announcement = form.locator('#reply-text-limit-status');
    const status = form.getByRole('status');
    const privacy = form.getByLabel('不同步这条补充说明');
    const submit = form.getByRole('button', { name: '提交补充说明', exact: true });
    const check = form.getByRole('button', { name: '检查原提交', exact: true });
    const atLimit = '🙂'.repeat(5000);
    const overLimit = atLimit + 'x';
    const posts: string[] = [];
    page.on('request', (request) => { if (request.method() === 'POST') posts.push(new URL(request.url()).pathname); });
    await goto(root.path);
    await draft.waitFor();
    assert.equal(await count.innerText(), '0 / 10000 个文本单位');
    await pasteDeskText(page, draft, overLimit);
    assert.equal(await draft.inputValue(), overLimit);
    assert.equal(await count.innerText(), '10001 / 10000 个文本单位');
    assert.equal(await draft.getAttribute('aria-describedby'), 'reply-text-count reply-text-error');
    assert.equal(await draft.getAttribute('aria-invalid'), 'true');
    assert(await error.isVisible());
    assert.equal(await error.innerText(), '超出上限，请删减。');
    assert.equal(await announcement.textContent(), '超出上限，请删减。');
    assert(await submit.isDisabled());
    await privacy.uncheck();
    await privacy.check();
    await draft.press('Control+End');
    await draft.press('Enter');
    assert.equal(await draft.inputValue(), overLimit + '\n');
    await draft.press('Backspace');
    await form.evaluate((node: HTMLFormElement) => node.requestSubmit());
    for (const width of [390, 320]) {
      await narrow(width);
      await draft.scrollIntoViewIfNeeded();
      assert(await draft.evaluate((el) => document.activeElement === el && !el.closest('[inert]')));
      await capture(`b7-reply-over-${width}`);
    }
    assert.deepEqual(posts, []);
    assert.deepEqual(f.writeCalls, []);
    await draft.press('Backspace');
    assert.equal(await draft.inputValue(), atLimit);
    assert.equal(await count.innerText(), '10000 / 10000 个文本单位');
    assert.equal(await draft.getAttribute('aria-invalid'), null);
    assert.equal(await error.textContent(), '');
    assert.equal(await announcement.textContent(), '已回到文本上限内。');
    assert(await submit.isEnabled());
    assert.deepEqual(posts, []);

    const held = f.pauseCommand('reply', ({ path, command }) => path === endpoint && command?.phase === 'send');
    try {
      f.changeCommandFault(({ kind }) => { if (kind === 'reply') throw new Error('lost genuine reply ACK'); });
      await submit.tap();
      const { command } = await held.entered;
      const id = command!.submissionId!;
      assert.equal(await status.innerText(), '正在发送…');
      assert(await check.isDisabled());
      held.release();
      await status.getByText('结果未确认。请检查原提交，不要重新发送。').waitFor();
      assert.equal(await draft.inputValue(), atLimit);
      assert(!(await draft.isEditable()));
      assert(await privacy.isDisabled());
      assert(await privacy.isChecked());
      assert.equal(await count.innerText(), '10000 / 10000 个文本单位');
      const posted = await f.sdk.posted(id);
      const { message, replies } = await f.sdk.thread(root.id, { after: root.id });
      assert.equal(message.noSync, before.message.noSync);
      assert.deepEqual(replies.map(({ id, re, channel, text, noSync }) => [id, re, channel, text, noSync]),
        [[posted.id, root.id, f.spaces.shared.id, atLimit, true]]);
      assert.deepEqual(await page.locator('.timeline .copy').allTextContents(), [before.message.text], 'no optimistic reply');
      assert(await form.locator('a[data-read]').isHidden());
      await check.press('Enter');
      await status.getByText('已确认补充说明。').waitFor();
      assert.deepEqual(posts, [endpoint, endpoint, endpoint]);
      assert.deepEqual(f.requests.filter(({ method }) => method === 'POST').map(({ path, command }) =>
        [path, command?.phase, command?.submissionId]), [[endpoint, 'prepare', undefined], [endpoint, 'send', id], [endpoint, 'reconcile', id]]);
      await goto(root.path);
      assert.deepEqual(await page.locator('.timeline .copy').allTextContents(), [before.message.text, atLimit]);
      assert.equal(await draft.inputValue(), '');
      assert.equal(await count.innerText(), '0 / 10000 个文本单位');
      assert.equal(await announcement.textContent(), '');
      f.removeReaderMembership();
      assert(!(await goto(root.path, 404)).includes(atLimit));
      assert.equal(await form.count(), 0);
      assert.deepEqual(f.writeCalls, ['post']);
    } finally { held.release(); await f.joinPages(); await f.joinCommands(); }
  }, { commands: 'local-compose' });
});

test('D20 W.request: reply-only detail remains cloaked through trusted persisted Back and Forward (D31 fresh tab)',
  { timeout: 35_000 }, async (t) => {
    await agentHistory(t, 'reply', async (page) => {
      assert.equal(await page.title(), '请求详情 · Board Desk');
      assert.equal(await page.locator('.agent-tech, a[download], a[href$="/connect-agent"], #home-surface').count(), 0);
      assert.equal(await page.locator('#current-board-read').textContent(), '本次从 Board 读取：已接单。实际工作未确认。');
      const draft = page.locator('#protected-surface #desk-reply textarea');
      await draft.waitFor();
      assert.equal(await draft.inputValue(), '');
      await draft.fill('不得随原页面恢复的私密说明');
      const privacy = page.getByLabel('不同步这条补充说明');
      assert.equal(await privacy.isChecked(), true);
      await privacy.uncheck();
      assert.equal(await privacy.isChecked(), false);
      await draft.focus();
      assert(await draft.evaluate((el) => el === document.activeElement && !el.closest('[inert]')));
    }, (f) => f.revokeReaderAudience(f.spaces.shared.id));
  });

test('D20 W.request: native download and real reply on the same carrying root while the reply wire is held',
  { timeout: 30_000 }, async (t) => {
    await connectBrowser(t, async ({ fixture: f, page, goto, capture }) => {
      const { root, path, joins } = f.delivery!;
      const draft = page.getByLabel('补充说明', { exact: true });
      const text = '  同一页面的补充\n不会因下载丢失  ';
      await goto(path);
      const hold = f.holdPage(({ path: requestPath, command }) => requestPath === `${path}/replies` && command?.phase === 'send', 'headers');
      try {
        await draft.fill(text);
        await page.getByLabel('不同步这条补充说明').uncheck();
        await draft.press('Control+Home');
        await draft.press('Shift+ArrowRight');
        const readSelection = (el: HTMLElement | SVGElement) => {
          const field = el as HTMLTextAreaElement;
          return [field.selectionStart, field.selectionEnd];
        };
        assert.deepEqual(await draft.evaluate(readSelection), [0, 1]);
        await page.getByRole('button', { name: '提交补充说明' }).press('Enter');
        const { request, wire } = await hold.entered;
        const id = request.command!.submissionId!;
        assert.equal(wire.status, 200);
        assert.equal(JSON.parse(wire.bytes.toString()).result.kind, 'confirmed');
        assert.deepEqual(await draft.evaluate(readSelection), [0, 1]);
        const node = (await draft.elementHandle())!;
        const file = page.locator('a[download]').first();
        const event = page.waitForEvent('download');
        await file.press('Enter');
        const download = await event;
        assert.equal(download.suggestedFilename(), deliveryName);
        assert.equal(await download.failure(), null);
        const original = await f.sdk.download(joins[0]!.file.id);
        assert.deepEqual(await readFile(await download.path()), Buffer.from(await original.arrayBuffer()));
        assert.equal(page.url(), f.origin + path);
        assert.equal(await page.locator('#loading').textContent(), '');
        assert.deepEqual(await node.evaluate((el) => {
          const field = el as HTMLTextAreaElement;
          field.focus();
          return [field === document.activeElement, field.value, field.selectionStart, field.selectionEnd, !!field.closest('[inert]')];
        }), [true, text, 0, 1, false]);
        assert.deepEqual(f.requests.filter(({ command }) => command).map(({ command }) => command!.phase), ['prepare', 'send']);
        assert.deepEqual(f.byteCalls, [joins[0]!.file.id]);
        await capture('d20-reply-download-same-document');
        hold.release();
        await page.getByText('已确认补充说明。').waitFor();
        const reply = await f.sdk.posted(id);
        assert.deepEqual([reply.re, reply.text, reply.noSync], [root.id, text, false]);
        assert.deepEqual(f.writeCalls, ['post']);
      } finally { hold.release(); await f.joinPages(); await f.joinCommands(); }
    }, { commands: 'local-compose', delivery: true });
  });

test('LAF1/LAF6 W.request local supporting: native ordered files on the real held root, middle-window receipt and I3dr',
  { timeout: 30_000 }, async (t) => {
    const bytes = Buffer.alloc(65_537);
    bytes[1] = 0xff;
    bytes[65_536] = 0xfc;
    const other = Buffer.from(bytes);
    other[65_536] = 0xfe;
    const files = await nativeDeskFiles(t, [{ name: 'same.bin', bytes }, { name: 'same.bin', bytes: other }]);
    await connectBrowser(t, async ({ fixture: f, page, goto, capture }) => {
      const { root } = f.commands!;
      const before = (await f.sdk.thread(root.id)).message;
      await goto(root.path);
      const form = page.locator('#desk-reply');
      const draft = page.getByLabel('补充说明', { exact: true });
      const value = '  文件说明，原样保存🙂\n 第二行  ';
      await draft.fill(value);
      await form.locator('[name="files"]').setInputFiles(files.map(({ path }) => path));
      await capture('laf1-reply-native-selected');
      f.changeCommandFault(({ kind }) => { if (kind === 'reply') throw new Error('Lost real reply ACK'); });
      await form.getByRole('button', { name: '提交补充说明' }).press('Enter');
      await form.getByText('结果未确认。请检查原提交，不要重新发送。').waitFor();
      assert.equal(await draft.inputValue(), value);
      assert(await form.locator('[name="noSync"]').isChecked());
      const send = f.requests.find(({ command }) => command?.phase === 'send')!;
      const id = send.command!.submissionId!;
      assert.deepEqual(f.writeCalls, ['upload', 'upload', 'post']);
      const posted = await f.sdk.posted(id);
      for (let i = 0; i < 32; i++) await f.sdk.reply(root.id, `文件后的独立说明 ${i + 1}`);
      const first = (await f.sdk.thread(root.id, { after: root.id, limit: 32 })).replies;
      const second = (await f.sdk.thread(root.id, { after: first.at(-1)!.id, limit: 32 })).replies;
      const tail = (await f.sdk.thread(root.id, { limit: 32 })).replies;
      assert(!first.some((row) => row.id === posted.id) && !tail.some((row) => row.id === posted.id));
      const carried = second.find((row) => row.id === posted.id);
      assert(carried);
      assert.deepEqual([carried.re, carried.thread, carried.channel, carried.text, carried.noSync, carried.by.actor],
        [root.id, before.thread, f.spaces.shared.id, value, true, (await f.sdk.me()).actor]);
      await form.getByRole('button', { name: '检查原提交' }).press('Enter');
      await form.getByText('已确认补充说明。').waitFor();
      const check = f.requests.at(-1)!;
      assert.deepEqual(check.commandOps, [{ kind: 'me' }, { kind: 'posted', id },
        { kind: 'receipt', id: root.id, after: root.id, limit: 32 },
        { kind: 'receipt', id: root.id, after: first.at(-1)!.id, limit: 32 }, { kind: 'me' }]);
      await form.getByRole('link', { name: '重新读取工作记录' }).press('Enter');
      const links = page.locator('.timeline li').filter({ hasText: '文件说明，原样保存' }).locator('a[download]');
      await links.first().waitFor();
      const literal = await proveNativeDownloads(page, links, f.sdk, carried.attachments!, files);
      await capture('laf1-reply-native-downloads');
      const after = (await f.sdk.thread(root.id)).message;
      assert.deepEqual([after.noSync, after.task?.state, after.task?.blocked], [before.noSync, 'blocked', before.task?.blocked]);
      assert(!f.writeCalls.some((op) => /approve|release|unblock/iu.test(op)));
      const reads = f.byteCalls.length;
      await f.sdk.delete(carried.id);
      for (const link of literal) assert.equal((await f.get(link, f.tokens.reader)).status, 404);
      assert.equal(f.byteCalls.length, reads);
      assert.deepEqual(Buffer.from(await (await f.sdk.download(carried.attachments![0]!.id)).arrayBuffer()), files[0]!.bytes);
      assert.deepEqual(f.requests.filter(({ command }) => command).map(({ command }) => command!.phase), ['prepare', 'send', 'reconcile']);
      t.diagnostic(JSON.stringify({ id, carrying: carried.id, literal, send, check }));
    }, { commands: 'local-compose' });
  });
