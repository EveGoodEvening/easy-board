import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { BoardError, type Board, type BoardEventView, type ClaimedTask, type MessageView } from '@vercel/board';
import type { Page } from 'playwright';
import { deskLoopback, launchDeskEvidenceBrowser, useDeskCookie } from '../support/desk-loopback.js';

const readyCopy = '上次接单租约已到期，已重新排队。';
const successorCopy = '上次接单租约已到期；本次读取已再次接单。';
const staleTitle = '暂时无法确认最新内容';
const staleCopy = '读取期间数据发生变化，或更新尚未完成。为避免显示过时内容，此次未显示请求。';
const leaseSeconds = 30;
type Notice = 'ready' | 'successor' | 'none';
type Claim = NonNullable<NonNullable<MessageView['task']>['claim']>;
type EndEvent = 'task.expired' | 'task.released';
type LeaseEvent = Extract<BoardEventView, { type: 'task.claimed' | EndEvent }>;

function exactEvent(event: BoardEventView, root: MessageView) {
  return event.message?.id === root.id && event.message.thread === root.thread && event.message.channel === root.channel;
}

function lifecycle(events: readonly BoardEventView[], root: MessageView) {
  // Include a contradictory payload OR after-view so an unexpected mutation cannot disappear from the oracle.
  return events.filter((event) => (event.message?.id === root.id || ('id' in event.payload && event.payload.id === root.id)) &&
    (event.type === 'message.deleted' ||
      (event.type.startsWith('task.') && event.type !== 'task.created' && event.type !== 'task.ready')));
}

function applied(event: BoardEventView | undefined, kind: LeaseEvent['type'], root: MessageView, epoch: number,
  claim: Claim | null) {
  assert(event?.type === kind && exactEvent(event, root) && event.payload.id === root.id &&
    event.payload.thread === root.thread && event.payload.epoch === epoch && epoch > 0, `wrong exact-root ${kind} evidence`);
  const view = event.message;
  assert(view && BigInt(view.version) === BigInt(event.cursor) && view.task?.epoch === epoch &&
    view.task.state === (claim ? 'claimed' : 'ready') && isDeepStrictEqual(view.task.claim, claim),
  `expected an applied ${kind} after-view`);
  if (event.type === 'task.claimed') {
    assert(claim && event.payload.by.actor === claim.actor && event.payload.until === claim.until, 'claim tuple did not corroborate claim');
  }
  return view.version;
}

function continuation(observer: Board, channel: string, signal: AbortSignal) {
  let cursor = '0';
  const events: BoardEventView[] = [];
  return async () => {
    for (let i = 0; i < 8; i++) {
      const page = await observer.poll({ channel, after: cursor, all: true, wait: 0 },
        AbortSignal.any([signal, AbortSignal.timeout(1_000)]));
      assert(/^\d+$/u.test(page.cursor), 'invalid continuation checkpoint');
      let last = BigInt(cursor);
      const end = BigInt(page.cursor);
      assert(end >= last && end - last <= 200n, 'continuation bounds violated');
      for (const event of page.events) {
        assert(/^\d+$/u.test(event.cursor), 'invalid event position');
        const index = BigInt(event.cursor);
        assert(index > last && index <= end, 'event outside ordered continuation coverage');
        last = index;
        events.push(event);
      }
      if (page.cursor === cursor) return events;
      cursor = page.cursor; // Keep empty off-channel advances; never substitute a tail sample.
    }
    assert.fail('public continuation did not reach a stable checkpoint');
  };
}

function historyIdentity({ id, re, replyTo, thread, channel, text, deleted, author, by, createdAt, revision, noSync }: MessageView) {
  return { id, re, replyTo, thread, channel, text, deleted, author, by, createdAt, revision, noSync };
}

function safeWire(html: string, forbidden: readonly string[]) {
  assert(!html.includes('task.expired') && !html.includes('task.claimed') && !html.includes('task.released') &&
    !/\b(?:data-(?:event-(?:id|cursor)|claim-epoch|lease-until)|claimEpoch|eventCursor|leaseUntil)\b/u.test(html) &&
    forbidden.every((value) => !html.includes(value)), 'lease internals leaked in HTML');
}

async function assertNotice(page: Page, notice: Notice) {
  for (const [kind, copy] of [['ready', readyCopy], ['successor', successorCopy]] as const) {
    const nodes = page.getByText(copy, { exact: true });
    assert.equal(await nodes.count(), kind === notice ? 1 : 0, `unexpected ${kind} notice count`);
    if (kind === notice) assert(await nodes.isVisible(), `${kind} notice is not visible`);
  }
}

async function admitted(page: Page, destination: string, forbidden: readonly string[], recovery: boolean) {
  for (let i = 0; i < (recovery ? 3 : 1); i++) {
    const response = await page.goto(destination, { waitUntil: 'domcontentloaded', timeout: 3_000 });
    assert(response?.url() === destination && !response.request().redirectedFrom(), 'ordinary Desk read redirected');
    const html = await response.text();
    safeWire(html, forbidden);
    if (recovery && response.status() === 503 && html.includes(staleTitle)) {
      assert(!html.includes(readyCopy) && !html.includes(successorCopy), 'stale recovery rendered a notice');
      continue;
    }
    assert.equal(response.status(), 200, 'ordinary signed-in read not admitted');
    return;
  }
  assert.fail('rewound reader did not recover to an admitted read');
}

test('C8 W.requeue: actual lease expiry on queued requests and current successor', {
  skip: process.env.DESK_REQUEUE_READBACK !== '1' && 'set DESK_REQUEUE_READBACK=1 and DESK_READ_BROWSER for the real lease gate',
  timeout: 100_000,
}, async (t) => {
  assert(process.env.DESK_READ_BROWSER, 'set DESK_READ_BROWSER to the approved installed Chrome');
  assert(!process.env.BOARD_URL && !process.env.BOARD_TOKEN && !process.env.BOARD_PROFILE, 'unset Board connection credentials for this local gate');
  // Replay fixture seeds real SDK roots and records attempted writes. No fixture transport controls over HTTP.
  const f = await deskLoopback(t, { replay: true });
  const claimantProfile = 'c8-expiring';
  const first = f.sdk.as(claimantProfile);
  const observer = f.sdk.as('c8-observer');
  const [firstMe, observerMe] = await Promise.all([first.me(), observer.me()]);
  assert.notEqual(firstMe.actor, observerMe.actor, 'observer must not share the claimant actor');
  const forbidden = [firstMe.actor, observerMe.actor];
  const channel = f.spaces.shared.id;
  const readFeed = continuation(observer, channel, t.signal);
  const title = 'C8: natural lease expiry';
  const replyText = 'C8: original ordinary reply';
  const { task: root } = await first.tasks.create(channel, title);
  const reply = await first.reply(root.id, replyText);
  assert(root.re === null && root.channel === channel && reply.re === root.id && reply.replyTo === null &&
    reply.thread === root.thread && reply.channel === channel && reply.by.actor === firstMe.actor && !reply.deleted &&
    root.version < reply.version && Date.parse(root.createdAt) <= Date.parse(reply.createdAt), 'ordinary direct reply is not retained in root order');
  const { task: control } = await first.tasks.create(channel, 'C8 negative control: explicit release');
  const released = await first.tasks.claim(control.id, { lease: 60 });
  let releasedCleanly = false;
  try { await released.release(); releasedCleanly = true; }
  finally { if (!releasedCleanly) await released.release().catch(() => {}); }
  const controlEvents = lifecycle(await readFeed(), control);
  assert.deepEqual(controlEvents.map(({ type }) => type), ['task.claimed', 'task.released']);
  applied(controlEvents[0], 'task.claimed', control, released.epoch, { actor: firstMe.actor, until: released.until });
  const releaseVersion = applied(controlEvents[1], 'task.released', control, released.epoch, null);
  const controlState = (await observer.thread(control.id, { after: control.id })).message;
  assert(controlState.version === releaseVersion && controlState.task?.state === 'ready' && controlState.task.claim === null,
    'release control did not independently remain ready');

  const { task: dependent } = await first.tasks.create(f.spaces.empty.id, { text: 'C8 cross-space prerequisite control', needs: [root.id] });
  const detail = `${f.urls.shared}/requests/${root.id}`;
  const controlDetail = `${f.urls.shared}/requests/${control.id}`;
  const dependentDetail = `${f.urls.empty}/requests/${dependent.id}`;
  const inventory = async () => {
    const ids: string[] = [];
    let after: string | undefined;
    for (let i = 0; i < 4; i++) {
      const page = await observer.tasks.list({ channel, state: 'all', limit: 100, ...(after === undefined ? {} : { after }) });
      if (!page.tasks.length) return ids.sort();
      ids.push(...page.tasks.map(({ message }) => message.id));
      assert(page.cursor && page.cursor !== after, 'task inventory continuation stopped');
      after = page.cursor;
    }
    assert.fail('fixture task inventory exceeded its bound');
  };
  const originalInventory = await inventory();

  async function persisted(version: number, epoch: number, claim: Claim | null) {
    const { message, replies } = await observer.thread(root.id, { after: root.id });
    assert(isDeepStrictEqual(historyIdentity(message), historyIdentity(root)) && message.version === version &&
      message.task?.epoch === epoch && message.task.state === (claim ? 'claimed' : 'ready') &&
      isDeepStrictEqual(message.task.claim, claim), 'independent exact root state did not match applied event');
    assert(replies.length === 1 && replies[0]?.version === reply.version &&
      isDeepStrictEqual(historyIdentity(replies[0]), historyIdentity(reply)), 'ordinary reply changed in independent readback');
    assert(isDeepStrictEqual(await inventory(), originalInventory), 'ordinary task inventory changed');
  }

  const browser = await launchDeskEvidenceBrowser(t);
  let old: ClaimedTask | undefined;
  let next: ClaimedTask | undefined;
  let oldExpired = false;
  let phase = 'warm and pre-claim reset';
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    try {
      context.setDefaultTimeout(3_000);
      let unexpectedRequests = 0;
      await context.route('**/*', async (route) => {
        const request = route.request();
        if (new URL(request.url()).origin === f.origin && request.method() === 'GET') await route.continue();
        else { unexpectedRequests++; await route.abort(); }
      });
      await useDeskCookie(context, f.tokens.reader);
      const page = await context.newPage();
      const go = (path: string, recovery = false) => admitted(page, f.origin + path, forbidden, recovery);
      async function assertOrdinaryHistory() {
        const record = page.locator('main section').filter({
          has: page.getByRole('heading', { name: '工作记录', exact: true, level: 2 }),
        });
        assert.equal(await record.count(), 1, 'expected one work record on exact detail');
        assert(await record.isVisible(), 'work record is hidden');
        const entries = record.locator(':scope > ol.timeline > li');
        assert.equal(await entries.count(), 2, 'expected exactly two ordinary entries');
        for (const [index, { kind, message }] of [
          { kind: '需求', message: root }, { kind: '回复', message: reply },
        ].entries()) {
          const entry = entries.nth(index);
          const label = entry.locator('strong').filter({ hasText: new RegExp(`^${kind}$`, 'u') });
          const copy = entry.locator('p.copy').and(page.getByText(message.text, { exact: true }));
          const time = entry.locator('time');
          assert(await entry.isVisible() && await label.isVisible() && await copy.isVisible() && await time.isVisible(),
            `missing visible ordinary entry ${index + 1} (${kind})`);
          assert.equal(await time.getAttribute('datetime'), new Date(message.createdAt).toISOString(),
            'ordinary entry timestamp or order changed');
        }
      }
      const detailState = async (lane: string, notice: Notice, recovery = false) => {
        await go(detail, recovery);
        assert(await page.getByRole('heading', { name: title, exact: true, level: 1 }).isVisible(), 'missing current root heading');
        const header = page.locator('main header');
        assert(await header.getByText(lane, { exact: true }).isVisible(), 'wrong current detail state');
        await assertNotice(page, notice);
        if (notice !== 'none') {
          assert(await header.getByText(notice === 'ready' ? readyCopy : successorCopy, { exact: true }).isVisible(),
            'notice escaped current detail header');
        }
        await assertOrdinaryHistory();
      };
      const surfaces = async (lane: string, notice: Notice) => {
        const cardNotice = notice === 'ready' ? 'ready' : 'none';
        for (const [path, label] of [['/', '看板'], ['/?view=list', '列表'], [f.urls.shared, '看板']] as const) {
          await go(path);
          const board = page.locator('section[aria-labelledby="board-title"]');
          assert.equal(await board.count(), 1, 'expected one canonical board region');
          assert(await board.getByRole('heading', { name: new RegExp(`^${label} \\d+$`, 'u') }).isVisible(), 'wrong board/list surface');
          const card = board.locator('article.card').filter({ has: page.locator(`a[href="${detail}"]`) });
          const other = board.locator('article.card').filter({ has: page.locator(`a[href="${controlDetail}"]`) });
          assert.equal(await card.count(), 1, 'expected one exact-root ordinary card');
          assert.equal(await other.count(), 1, 'expected one release-control card');
          assert(await card.getByRole('link', { name: title, exact: true }).isVisible(), 'wrong root card link');
          assert(await card.getByText(lane, { exact: true }).isVisible(), 'wrong ordinary card state');
          assert(await other.getByText('待接单', { exact: true }).isVisible(), 'release control no longer shows ready');
          if (path !== '/?view=list') {
            assert(await card.evaluate((node, name) => !!node.closest(`.lane.${name}`), lane === '待接单' ? 'queue' : 'active'),
              'exact card in wrong lane');
          }
          await assertNotice(page, cardNotice); // Also excludes inbox, release control, general warnings and other cards.
          if (cardNotice === 'ready') assert(await card.getByText(readyCopy, { exact: true }).isVisible(), 'notice is not on exact card');
          if (path !== f.urls.shared) assert(await page.getByText('请求看板与待处理事项 · 助手在线状态未知', { exact: true }).isVisible(),
            'Home presence changed');
        }
        await detailState(lane, notice);
      };

      let resets = 0;
      async function rewindDetail() {
        let replayedFromZero = false;
        let injected = false;
        f.setPollRewrite((raw, trace) => {
          const query = trace?.polls.at(-1)?.query;
          if (query?.channel !== channel) return raw;
          if (injected && query.after === '0' && raw.cursor !== '0') replayedFromZero = true;
          if (!injected && query.after && query.after !== '0') {
            injected = true;
            resets++;
            throw new BoardError('cursor_expired', 'C8 negative control: typed continuation rewind', 410);
          }
          return raw;
        });
        try { await detailState('待接单', 'none', true); }
        finally { f.setPollRewrite(); }
        assert(injected && replayedFromZero, 'rewind control did not replay retained history from zero');
      }

      await surfaces('待接单', 'none');
      f.selectReadHandler('reset-before-claim');
      await detailState('待接单', 'none');
      await rewindDetail(); // Stable authentic traversal establishes the floor before the manual claim.
      f.selectReadHandler('default');

      phase = 'manual exact-id claim';
      const beforeClaimWrites = f.writeCalls.length;
      old = await first.tasks.claim(root.id, { lease: leaseSeconds });
      const writesOnClaim = f.writeCalls.length;
      assert.equal(writesOnClaim, beforeClaimWrites + 1, 'write observer did not see exactly the manual claim');
      const liveMs = Date.parse(old.until) - Date.now();
      assert(liveMs > 0 && liveMs <= leaseSeconds * 1_000, 'invalid real lease window');
      const lapse = performance.now() + liveMs;
      const oldHolder = { actor: firstMe.actor, until: old.until };
      forbidden.push(old.until, released.until);
      const liveEvents = lifecycle(await readFeed(), root);
      assert.deepEqual(liveEvents.map(({ type }) => type), ['task.claimed']);
      const liveVersion = applied(liveEvents[0], 'task.claimed', root, old.epoch, oldHolder);
      await persisted(liveVersion, old.epoch, oldHolder);
      await surfaces('进行中', 'none');
      assert(performance.now() < lapse, 'live rendered observation missed the real lease window');

      phase = 'independent expiry before any successor';
      await delay(Math.max(0, Math.ceil(lapse - performance.now())), undefined, { signal: t.signal });
      const expiryDeadline = performance.now() + 4_000;
      let expiredEvent: BoardEventView | undefined;
      do {
        expiredEvent = lifecycle(await readFeed(), root)[1];
        if (expiredEvent) break;
        await delay(50, undefined, { signal: t.signal });
      } while (performance.now() < expiryDeadline);
      assert(expiredEvent, 'no independently observed expiry before successor; ready-card gate cannot pass');
      const expiryVersion = applied(expiredEvent, 'task.expired', root, old.epoch, null);
      oldExpired = true;
      assert(expiryVersion > liveVersion, 'expiry preceded the claimed root version');
      await persisted(expiryVersion, old.epoch, null);
      assert((await observer.tasks.list({ channel, state: 'ready', limit: 100 })).tasks.some(({ message }) =>
        message.id === root.id && message.channel === channel), 'independent ready inventory does not contain exact root');
      assert.equal(f.writeCalls.length, writesOnClaim, 'a read attempted to mutate Board before expiry readback');
      t.diagnostic('independent continuation and persisted root before successor: applied claim → expiry; ready=true; live claim=false');

      phase = 'qualified ready surfaces and proof-negative readers';
      await surfaces('待接单', 'ready');
      await go(controlDetail);
      assert(await page.getByRole('heading', { name: 'C8 negative control: explicit release', exact: true }).isVisible() &&
        await page.locator('main header').getByText('待接单', { exact: true }).isVisible(), 'release detail no longer shows ready');
      await assertNotice(page, 'none');
      await go(f.urls.empty);
      await assertNotice(page, 'none');
      await go(dependentDetail);
      assert(await page.locator('#dependency-heading + ul').getByRole('link', { name: title, exact: true }).isVisible(),
        'cross-space prerequisite must remain visible without the notice');
      await assertNotice(page, 'none');
      f.selectReadHandler('reset-before-claim');
      await detailState('待接单', 'ready'); // Rearms from real facts strictly above the established floor.
      f.selectReadHandler('reset-after-expiry');
      const coldOffset = f.pollAfter.length;
      await detailState('待接单', 'ready');
      assert.equal(f.pollAfter[coldOffset], '0', 'cold reader did not start public continuation from zero');
      await rewindDetail(); // Same retained history cannot requalify a reader recovering after expiry.
      f.selectReadHandler('omitted-claim');
      let omitted = 0;
      const expiredEpoch = old.epoch;
      f.setPollRewrite((raw, trace) => {
        if (trace?.path !== detail || trace.polls.at(-1)?.query?.channel !== channel) return raw;
        const events = raw.events.filter((event) =>
          !(event.type === 'task.claimed' && event.payload.epoch === expiredEpoch && exactEvent(event, root)));
        omitted += raw.events.length - events.length;
        return { ...raw, events };
      });
      try { await detailState('待接单', 'none'); }
      finally { f.setPollRewrite(); }
      assert.equal(omitted, 1, 'labeled negative wrapper did not omit the required claim');
      assert.equal(resets, 2);
      assert.equal(f.writeCalls.length, writesOnClaim, 'reading ready views or testing omission/rewind attempted mutation');

      phase = 'held admission invalidated by an empty off-channel closing advance';
      f.selectReadHandler('default');
      type Trace = (typeof f.requests)[number];
      const stableDetail = (trace: Trace) => {
        const [opening, closing] = trace.polls;
        assert.equal(trace.polls.length, 2, 'expected one opening and one closing poll for stable admission');
        const checkpoint = opening?.query?.after;
        assert(checkpoint && checkpoint !== '0' && [opening, closing].every((poll) =>
          poll?.query?.channel === channel && poll.query.all === true && poll.query.wait === 0 &&
          poll.query.after === checkpoint && poll.cursor === checkpoint), 'exact detail polls did not bracket a stable checkpoint');
        const firstPoll = trace.operations.findIndex(({ kind }) => kind === 'poll');
        const exactDetail = trace.operations.findIndex((op) => op.kind === 'detail' && op.channel === channel && op.rootId === root.id);
        const lastPoll = trace.operations.findLastIndex(({ kind }) => kind === 'poll');
        assert(trace.path === detail && trace.method === 'GET' && firstPoll >= 0 &&
          firstPoll < exactDetail && exactDetail < lastPoll, 'stable polls did not bracket the exact detail traversal');
        return checkpoint;
      };
      const warmOffset = f.requests.length;
      await detailState('待接单', 'ready');
      const warm = f.requests.slice(warmOffset).find((trace) => trace.path === detail && trace.kind === 'navigation');
      assert(warm?.status === 200, 'no traced warm ready admission');
      const checkpoint = stableDetail(warm);

      // One phase deadline for both requests, including body reads. Release both gates before aborting transports.
      const clock = new AbortController();
      const transport = new AbortController();
      const signal = AbortSignal.any([t.signal, transport.signal]);
      const elapsed = delay(12_000, undefined, { signal: AbortSignal.any([t.signal, clock.signal]) });
      const within = <Result>(pending: Promise<Result>, name: string) =>
        Promise.race([pending, elapsed.then(() => assert.fail(`held-read phase budget exceeded: ${name}`))]);
      const get = () => f.get(detail, f.tokens.reader, { redirect: 'error', signal });
      const privateStale = async (response: Response, reason: string) => {
        assert(response.url === f.origin + detail && !response.redirected, 'stale response did not come from exact detail');
        assert.equal(response.status, 503, reason);
        assert.equal(response.headers.get('cache-control'), 'private, no-store', 'stale response is not private');
        const html = await response.text();
        assert(html.includes(`<h1 tabindex="-1">${staleTitle}</h1>`) && html.includes(staleCopy),
          'expected the generic stale response, not an unrelated 503');
        assert([title, root.text, replyText, readyCopy, successorCopy].every((value) => !html.includes(value)),
          'stale response leaked request content or notice');
        safeWire(html, forbidden);
      };
      const olderOffset = f.requests.length;
      const held = f.pausePostReadAuth(f.tokens.reader);
      const older = get();
      void older.catch(() => {});
      let newer: Promise<Response> | undefined;
      let releaseClosing: (() => void) | undefined;
      try {
        await within(held.entered, 'older post-read authorization');
        const heldTrace = f.requests.slice(olderOffset).find((trace) => trace.path === detail);
        assert(heldTrace && heldTrace.status === undefined && heldTrace.auth.length === 2 &&
          heldTrace.auth.every(({ token }) => token === f.tokens.reader), 'older exact read did not reach the original-cookie publication gate');
        assert.equal(stableDetail(heldTrace), checkpoint, 'older held traversal did not qualify at the warm ready checkpoint');

        const traversal = f.pauseAfterDetail((trace) => trace.path === detail, root.id);
        releaseClosing = traversal.release;
        newer = get();
        void newer.catch(() => {});
        const competing = await within(traversal.entered, 'newer exact detail traversal');
        assert(competing.id !== heldTrace.id && competing.polls.length === 1 &&
          competing.polls[0]?.query?.channel === channel && competing.polls[0].query?.after === checkpoint &&
          competing.polls[0].cursor === checkpoint, 'newer traversal did not open at the same stable checkpoint');
        let emptyAdvance = false;
        f.setPollRewrite((raw, trace) => {
          const query = trace?.polls.at(-1)?.query;
          if (trace === competing && query?.channel === channel && query.after === checkpoint &&
            BigInt(raw.cursor) > BigInt(checkpoint) && raw.events.length === 0) emptyAdvance = true;
          return raw;
        });
        await within(first.reply(f.replay!.secret.id, 'C8 off-channel cursor advance'), 'off-channel write');
        releaseClosing();
        await within(newer.then((res) => privateStale(res, 'closing cursor movement must discard its candidate')), 'newer stale response');
        assert(emptyAdvance, 'newer exact detail did not observe an empty closing advance');
        held.release();
        await within(older.then((res) => privateStale(res, 'older qualified admission survived the empty advance')), 'older stale response');
      } finally {
        f.setPollRewrite();
        releaseClosing?.();
        held.release();
        transport.abort();
        clock.abort();
        await Promise.allSettled([older, newer]);
      }
      await detailState('待接单', 'ready'); // Fresh traversal, not destructive invalidation of legitimate history.
      assert.equal(f.writeCalls.length, writesOnClaim + 1, 'held read caused a write other than the explicit off-channel reply');

      phase = 'same-actor immediate successor from a fresh SDK handle';
      const successor = f.sdk.as(claimantProfile);
      assert(successor !== first && successor !== observer, 'successor must use a fresh normal SDK handle');
      const successorMe = await successor.me();
      assert(successorMe.actor === oldHolder.actor && successorMe.actor !== observerMe.actor,
        'successor must have the old claimant actor, distinct from the observer');
      next = await successor.tasks.claim(root.id, { lease: 120 });
      const writesOnSuccessor = f.writeCalls.length;
      assert.equal(writesOnSuccessor, writesOnClaim + 2, 'write observer did not see exactly the immediate successor');
      assert(next.epoch === old.epoch + 1 && Date.parse(next.until) - Date.now() > 60_000, 'invalid immediate successor lease');
      forbidden.push(next.until);
      const final = await readFeed();
      const chain = lifecycle(final, root);
      assert.deepEqual(chain.map(({ type }) => type), ['task.claimed', 'task.expired', 'task.claimed']);
      const current = { actor: successorMe.actor, until: next.until };
      const nextVersion = applied(chain[2], 'task.claimed', root, next.epoch, current);
      assert(nextVersion > expiryVersion, 'successor version must follow expiry');
      assert.deepEqual(lifecycle(final, control).map(({ type }) => type), ['task.claimed', 'task.released']);
      await persisted(nextVersion, next.epoch, current);
      await surfaces('进行中', 'successor');
      for (const handler of ['reset-after-expiry', 'omitted-claim'] as const) {
        f.selectReadHandler(handler);
        await detailState('进行中', 'none');
      }
      f.selectReadHandler('default');
      await persisted(nextVersion, next.epoch, current);
      assert.equal(f.writeCalls.length, writesOnSuccessor, 'successor readback attempted a Board mutation');

      phase = 'membership withdrawn at the original-cookie successor publication gate';
      const signedRead = async (path: string, token: string, abort?: AbortSignal) => {
        const deadline = AbortSignal.timeout(4_000);
        const response = await f.get(path, token, { redirect: 'error',
          signal: AbortSignal.any(abort ? [t.signal, deadline, abort] : [t.signal, deadline]) });
        assert(response.url === f.origin + path && !response.redirected, 'signed read redirected from its exact path');
        const headers = new Headers(response.headers);
        assert.equal(headers.get('cache-control'), 'private, no-store');
        headers.delete('date'); // Transport timestamp; all other headers and body bytes must match.
        return { status: response.status, headers: [...headers], bytes: Buffer.from(await response.arrayBuffer()) };
      };
      const missing = await signedRead('/absent', f.tokens.reader);
      assert.equal(missing.status, 404, 'expected a generic missing baseline');
      const missingHtml = missing.bytes.toString();
      assert(missingHtml.includes('<h1 tabindex="-1">找不到这个页面</h1>') &&
        [title, replyText, readyCopy, successorCopy].every((value) => !missingHtml.includes(value)),
      'generic missing baseline exposed request content or notice');
      safeWire(missingHtml, forbidden);

      const signedHistory = async (token: string, notice: 'successor' | 'released') => {
        const wire = await signedRead(detail, token);
        assert.equal(wire.status, 200, 'ordinary signed detail was not admitted');
        const html = wire.bytes.toString();
        safeWire(html, forbidden);
        assert(html.includes(title) && html.includes(replyText), 'signed detail lost its ordinary history');
        assert(!html.includes(readyCopy) && html.includes(successorCopy) === (notice === 'successor'),
          'wrong notice on the signed exact detail');
        if (notice === 'released') assert(html.includes('没有当前接单者'), 'released detail still shows a current claimant');
      };
      const successorOffset = f.requests.length;
      await signedHistory(f.tokens.reader, 'successor');
      const signedTrace = (offset: number) => f.requests.slice(offset)
        .find((trace) => trace.path === detail && trace.method === 'GET' && trace.kind !== 'navigation');
      const admittedSuccessor = signedTrace(successorOffset);
      assert(admittedSuccessor?.status === 200, 'no traced signed successor admission');
      const successorCheckpoint = stableDetail(admittedSuccessor);
      const publication = f.currentPublication();
      assert(publication, 'no original Board publication');

      const denialOffset = f.requests.length;
      const denialGate = f.pausePostReadAuth(f.tokens.reader);
      const denialTransport = new AbortController();
      const denied = signedRead(detail, f.tokens.reader, denialTransport.signal);
      try {
        await Promise.race([denialGate.entered, denied.then(() => assert.fail('signed read bypassed the publication gate'))]);
        const trace = signedTrace(denialOffset);
        assert(trace && trace.status === undefined && trace.auth.length === 2 &&
          trace.auth.every(({ token }) => token === f.tokens.reader) && trace.auth[0]?.stores.includes('primary:present') &&
          trace.auth[1]?.stores.length === 0, 'held successor did not reach the second lookup with the admitted original cookie');
        assert.equal(stableDetail(trace), successorCheckpoint, 'held successor did not select the admitted root at the same checkpoint');
        f.removeReaderMembership();
        assert.equal(f.currentPublication(), publication, 'membership removal replaced the original Board publication');
        denialGate.release();
        assert.deepEqual(await denied, missing, 'held successor was not the exact generic missing response');
        assert(trace.auth[1]?.stores.includes('primary:present'), 'held denial did not recheck the still-valid original cookie');
      } finally {
        denialGate.release();
        denialTransport.abort();
        await Promise.allSettled([denied]);
      }
      const steadyOffset = f.requests.length;
      assert.deepEqual(await signedRead(detail, f.tokens.reader), missing, 'fresh original-cookie denial changed the generic response');
      const steady = signedTrace(steadyOffset);
      assert(steady?.operations.length === 0 && steady.auth.length === 1 && steady.auth[0]?.token === f.tokens.reader &&
        steady.auth[0].stores.includes('primary:present'), 'fresh denial did not stop the valid original cookie before Board selection');
      assert.equal(f.writeCalls.length, writesOnSuccessor, 'closure or steady denial attempted a Board mutation');

      phase = 'same successor explicitly released after denial';
      await signedHistory(f.tokens.reviewer, 'successor');
      const successorEpoch = next.epoch;
      await next.release();
      next = undefined; // The normal release also discharges the outer cleanup.
      const releasedChain = lifecycle(await readFeed(), root);
      assert.deepEqual(releasedChain.map(({ type }) => type), ['task.claimed', 'task.expired', 'task.claimed', 'task.released']);
      const releasedVersion = applied(releasedChain[3], 'task.released', root, successorEpoch, null);
      assert(releasedVersion > nextVersion, 'release did not supersede the notice-bearing claim');
      await persisted(releasedVersion, successorEpoch, null);
      await signedHistory(f.tokens.reviewer, 'released');
      assert.deepEqual(f.writeCalls.slice(writesOnSuccessor), ['releaseTask'], 'release verification performed another Board write');
      t.diagnostic('native signed HTTP: held and fresh original-cookie detail matched the generic missing bytes and headers; the still-authorized reviewer saw the same successor notice before release and neither notice afterward');
      assert.equal(unexpectedRequests, 0, 'browser attempted a nonlocal or mutating request');
      t.diagnostic('rendered: one qualified ready card per board region; release silent; pre-claim reset rearms; empty closing advance fences held notice; only the trusted exact detail retains cause for the same-actor successor, not the post-expiry reset or omitted-claim readers');
    } finally { await context.close(); }
  } catch (error) {
    t.diagnostic(`failed phase: ${phase}`);
    throw error;
  } finally {
    try {
      if (next) await next.release();
      if (old && !oldExpired) await old.release().catch((error: unknown) => {
        if (!(error instanceof BoardError) || error.code !== 'claim_lost') throw error;
      });
    } finally { await browser.close(); }
  }
});
