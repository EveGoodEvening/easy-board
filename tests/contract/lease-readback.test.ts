import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { Board, BoardEventView, ClaimedTask, MessageView } from '@vercel/board';
import { deskLoopback } from '../support/desk-loopback.js';

const oldLease = 30;
const retryMs = 50;
const stages = { active: '进行中', queue: '待接单' } as const;
type Lane = keyof typeof stages;
type LeaseEvent = Extract<BoardEventView, { type: 'task.claimed' | 'task.expired' | 'task.released' }>;
type Holder = { actor: string; until: string };

function remaining(deadline: number, operation: string) {
  const ms = Math.floor(deadline - performance.now());
  assert(ms > 0, `${operation}: stage deadline exceeded`);
  return ms;
}

function rootIdentity({ id, re, replyTo, thread, channel, text, deleted }: MessageView) {
  return { id, re, replyTo, thread, channel, text, deleted };
}

function replyIdentity(message: MessageView) {
  const { actor, principal, profile } = message.by;
  return { ...rootIdentity(message), author: message.author, by: { actor, principal, profile } };
}

function assertTask(message: MessageView, root: MessageView, epoch: number, claim: Holder | null) {
  assert.deepEqual(rootIdentity(message), rootIdentity(root));
  assert.equal(message.task?.state, claim ? 'claimed' : 'ready');
  assert.equal(message.task?.epoch, epoch);
  assert.deepEqual(message.task?.claim, claim);
}

function assertLeaseEvent(event: BoardEventView | undefined, type: LeaseEvent['type'], root: MessageView, epoch: number,
  holder?: Holder) {
  assert(event?.type === type, `expected ${type} for root ${root.id}, epoch ${epoch}`);
  assert.equal(event.payload.id, root.id);
  assert.equal(event.payload.thread, root.thread);
  assert.equal(event.payload.epoch, epoch);
  assert.equal(event.message?.id, root.id);
  assert.equal(event.message?.thread, root.thread);
  assert.equal(event.message?.channel, root.channel);
  if (event.type === 'task.claimed') {
    assert(holder);
    assert.equal(event.payload.by.actor, holder.actor);
    assert.equal(event.payload.until, holder.until);
  }
}

// Use the observer's unfiltered continuation, including housekeeping. Never replace a gap with a tail sample.
async function eventLog(observer: Board, signal: AbortSignal, deadline: number) {
  let cursor = (await observer.poll({ last: 1, all: true }, signal)).cursor;
  const events: BoardEventView[] = [];
  return async (stageDeadline = deadline) => {
    for (let i = 0; i < 8; i++) {
      const page = await observer.poll({ after: cursor, all: true, wait: 0 },
        AbortSignal.any([signal, AbortSignal.timeout(remaining(stageDeadline, 'observer event scan'))]));
      // Local 0.57.0 cursors are decimal log positions, not wall-clock values.
      let previous = BigInt(cursor);
      const end = BigInt(page.cursor);
      assert(end >= previous, 'observer cursor regressed');
      for (const event of page.events) {
        const index = BigInt(event.cursor);
        assert(index > previous && index <= end, 'observer event outside ordered page coverage');
        previous = index;
        events.push(event);
      }
      if (page.cursor === cursor) return events;
      cursor = page.cursor;
    }
    assert.fail('could not cover observer event feed from the baseline');
  };
}

function lifecycle(events: readonly BoardEventView[], id: string) {
  return events.filter((event) =>
    (event.message?.id === id || ('id' in event.payload && event.payload.id === id)) &&
    (event.type === 'message.deleted' ||
     (event.type.startsWith('task.') && event.type !== 'task.created' && event.type !== 'task.ready')));
}

function boardRegion(html: string) {
  const open = '<section class="stack" aria-labelledby="board-title">';
  const start = html.indexOf(open);
  assert(start >= 0 && html.indexOf(open, start + open.length) < 0, 'expected one board region');
  const body = html.slice(start + open.length);
  let depth = 1;
  for (const tag of body.matchAll(/<section\b[^>]*>|<\/section>/gu)) {
    depth += tag[0] === '</section>' ? -1 : 1;
    if (depth === 0) return body.slice(0, tag.index);
  }
  assert.fail('unterminated board region');
}

function assertCard(html: string, path: string, title: string, lane: Lane) {
  const board = boardRegion(html);
  const target = [...board.matchAll(/<article\b[^>]*>[\s\S]*?<\/article>/gu)]
    .map(([article]) => article).filter((article) => article.includes(`href="${path}"`) || article.includes(title));
  assert.equal(target.length, 1, 'expected exactly one target card in the board region');
  const [card] = target;
  assert(card && card.includes(`<a data-read href="${path}">${title}</a>`), 'card has the wrong canonical link or title');
  assert(card.includes(`<span class="chip">${stages[lane]}</span>`), 'card has the wrong status');
  const placement = [...board.matchAll(/<section class="lane stack ([^"]+)">([\s\S]*?)<\/section>/gu)]
    .filter(([, , contents]) => contents?.includes(card)).map(([, name]) => name);
  assert.deepEqual(placement, [lane], 'target card is in the wrong lane');
}

function assertDetail(html: string, title: string, reply: string, lane: Lane) {
  const heading = /<header class="stack">([\s\S]*?)<\/header>/u.exec(html)?.[1];
  assert(heading?.includes(`<h1>${title}</h1><span class="chip">${stages[lane]}</span>`), 'wrong detail title/status');
  const record = /<section class="panel stack"><h2>工作记录<\/h2>([\s\S]*?)<\/section>/u.exec(html)?.[1];
  assert(record, 'missing detail work record');
  const entries = [...record.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gu)].map(([, row]) => [
    /<strong>([^<]+)<\/strong>/u.exec(row ?? '')?.[1],
    /<p class="copy">([^<]*)<\/p>/u.exec(row ?? '')?.[1],
  ]);
  assert.deepEqual(entries, [['需求', title], ['回复', reply]], 'wrong ordered work record');
}

function holder(actor: string, claim: ClaimedTask) {
  return { actor, until: claim.until };
}

test('EV06.lease-readback: manual expiry and successor on signed-in Desk', {
  skip: process.env.DESK_LEASE_READBACK !== '1' && 'set DESK_LEASE_READBACK=1 to wait for a real lease expiry',
  timeout: 65_000,
}, async (t) => {
  const start = performance.now();
  const setupDeadline = start + 10_000;
  let phase = 'setup';
  let branch = 'not sampled';
  try {
    const f = await deskLoopback(t);
    const first = f.sdk.as('desk-lease-first');
    const successor = f.sdk.as('desk-lease-successor');
    const observer = f.sdk.as('desk-lease-observer');
    const { actor: firstActor } = await first.me();
    const { actor: successorActor } = await successor.me();
    const { actor: observerActor } = await observer.me();
    assert.equal(new Set([firstActor, successorActor, observerActor]).size, 3);
    const readLog = await eventLog(observer, t.signal, setupDeadline);
    const channel = f.spaces.shared.id;
    const nonce = randomUUID();
    const title = `Lease readback ${nonce}`;
    const replyText = `Ordinary reply ${nonce}`;
    const { task: root } = await first.tasks.create(channel, title);
    assert.equal(root.channel, channel);
    assert.equal(root.text, title);
    assert.equal(root.re, null);
    assert.equal(root.task?.for, null);
    assert(root.thread);
    const detail = `${f.urls.shared}/requests/${root.id}`;

    async function get(path: string, token: string | undefined, deadline: number) {
      const signal = AbortSignal.any([t.signal, AbortSignal.timeout(Math.min(3_000, remaining(deadline, path)))]);
      const response = await f.get(path, token, { redirect: 'error', signal });
      return { status: response.status, html: await response.text() };
    }

    async function readDesk(lane: Lane, deadline: number, transition: boolean) {
      for (const path of ['/', f.urls.shared, detail]) {
        for (;;) {
          const { status, html } = await get(path, f.tokens.reader, deadline);
          // The real closing scan can withhold a transitioning projection. Do not retry an admitted view or denial.
          const stale = path === '/' ? html.includes('<div id="home-surface" data-state="stale"') :
            html.includes('<h1 tabindex="-1">暂时无法确认最新内容</h1>');
          if (transition && status === 503 && stale) {
            await delay(Math.min(retryMs, remaining(deadline, path)), undefined, { signal: t.signal });
            continue;
          }
          assert.equal(status, 200, `${path}: signed-in Desk did not admit ${lane} read`);
          if (path === '/') {
            assert(html.includes('<div id="home-surface" data-state="ready"') &&
              html.endsWith('<hr hidden id="desk-home-complete-v1">'), 'Home response not complete and admitted');
          }
          if (path === detail) assertDetail(html, title, replyText, lane);
          else assertCard(html, detail, title, lane);
          break;
        }
      }
      remaining(deadline, 'signed-in Desk readback');
    }

    phase = 'explicit release control';
    const { task: control } = await first.tasks.create(channel, `Release control ${nonce}`);
    assert.notEqual(control.id, root.id);
    assert.equal(control.channel, channel);
    const released = await first.tasks.claim(control.id, { lease: oldLease });
    await released.release();
    const controlRead = await observer.thread(control.id, { after: control.id });
    assertTask(controlRead.message, control, released.epoch, null);
    const controlEvents = lifecycle(await readLog(), control.id);
    assert.deepEqual(controlEvents.map(({ type }) => type), ['task.claimed', 'task.released']);
    assertLeaseEvent(controlEvents[1], 'task.released', control, released.epoch);
    t.diagnostic('control: separate root released, independently observed ready without a live claim');

    phase = 'old live claim and same-cookie readback';
    remaining(setupDeadline, phase);
    const claim = await first.tasks.claim(root.id, { lease: oldLease });
    const until = Date.parse(claim.until);
    const liveMs = until - Date.now();
    const claimObserved = performance.now();
    assert(liveMs > 0 && liveMs <= oldLease * 1_000, 'invalid returned old lease deadline');
    const lapse = claimObserved + liveMs;
    const liveDeadline = Math.min(claimObserved + 10_000, lapse);
    const finalDeadline = lapse + 15_000;
    const oldHolder = holder(firstActor, claim);
    const reply = await first.reply(root.id, replyText);
    assert.equal(reply.text, replyText);
    assert.equal(reply.re, root.id); // Direct root reply: re is the parent; replyTo is only for replies to another reply.
    assert.equal(reply.replyTo, null);
    assert.equal(reply.thread, root.thread);
    assert.equal(reply.channel, channel);
    assert.equal(reply.deleted, false);
    assert(reply.author);
    assert.equal(reply.by.actor, firstActor, 'reply Board author is not the first claimant');
    const expectedReply = replyIdentity(reply);

    async function assertThread(reader: Board, epoch: number, expectedHolder: Holder | null) {
      const { message, replies } = await reader.thread(root.id, { after: root.id });
      assertTask(message, root, epoch, expectedHolder);
      assert.deepEqual(replies.map(replyIdentity), [expectedReply]);
    }

    await assertThread(observer, claim.epoch, oldHolder);
    await readDesk('active', liveDeadline, false);
    const denied = await get(detail, undefined, liveDeadline);
    assert.equal(denied.status, 404, 'anonymous detail did not use the privacy-preserving missing response');
    assert(!denied.html.includes(title) && !denied.html.includes(replyText) && !denied.html.includes('工作记录'),
      'anonymous detail exposed protected title or history');
    const liveEvents = lifecycle(await readLog(liveDeadline), root.id);
    assert.deepEqual(liveEvents.map(({ type }) => type), ['task.claimed']);
    assertLeaseEvent(liveEvents[0], 'task.claimed', root, claim.epoch, oldHolder);
    remaining(liveDeadline, phase);
    assert(Date.now() < until, 'old readback finished after the returned lease deadline');
    t.diagnostic('old claim: exact actor and epoch live; signed-in Home, Space and detail active; anonymous detail denied');

    phase = 'lapse and pre-successor evidence';
    const waitStarted = performance.now();
    for (let ms = until - Date.now(); ms > 0; ms = until - Date.now()) {
      await delay(Math.min(ms, remaining(finalDeadline, phase)), undefined, { signal: t.signal });
    }
    const waited = Math.round(performance.now() - waitStarted);
    const readyDeadline = Math.min(performance.now() + 500, finalDeadline);
    for (;;) {
      remaining(readyDeadline, 'observer ready list');
      const ready = await observer.tasks.list({ channel, state: 'ready', limit: 100 });
      if (ready.tasks.some(({ message }) => message.id === root.id && message.channel === channel)) break;
      await delay(Math.min(retryMs, remaining(readyDeadline, 'observer ready list')), undefined, { signal: t.signal });
    }
    const preClaim = lifecycle(await readLog(finalDeadline), root.id);
    const expiry = preClaim.find((event) => event.type === 'task.expired');
    branch = expiry ? 'expiry observed before successor claim' : 'expiry not yet observed';
    t.diagnostic(`lapse: waited ${waited} ms to returned until; exact root/channel ready before successor; ${branch}`);
    if (expiry) {
      assertLeaseEvent(expiry, 'task.expired', root, claim.epoch);
      phase = 'pre-successor queue readback';
      await assertThread(observer, claim.epoch, null);
      await readDesk('queue', finalDeadline, true);
      t.diagnostic('queue: persisted ready/no claim; signed-in Home, Space and detail show ready with unchanged history');
    }

    phase = 'successor claim and readback';
    remaining(finalDeadline, phase);
    const next = await successor.tasks.claim(root.id, { lease: 60 });
    const newHolder = holder(successorActor, next);
    assert(next.epoch > claim.epoch, 'successor did not advance the epoch');
    assertTask(next.task, root, next.epoch, newHolder);
    await assertThread(successor, next.epoch, newHolder);
    const finalEvents = await readLog(finalDeadline);
    const targetEvents = lifecycle(finalEvents, root.id);
    assert.deepEqual(targetEvents.map(({ type }) => type), ['task.claimed', 'task.expired', 'task.claimed']);
    assertLeaseEvent(targetEvents[0], 'task.claimed', root, claim.epoch, oldHolder);
    assertLeaseEvent(targetEvents[1], 'task.expired', root, claim.epoch);
    assertLeaseEvent(targetEvents[2], 'task.claimed', root, next.epoch, newHolder);
    assert.deepEqual(lifecycle(finalEvents, control.id).map(({ type }) => type), ['task.claimed', 'task.released']);
    if (!expiry) branch = 'expiry first observed after successor claim';
    await readDesk('active', finalDeadline, true);
    t.diagnostic(`successor: ${branch}; ordered claim(${claim.epoch}) → expiry(${claim.epoch}) → claim(${next.epoch}); ` +
      `exact reply retained; signed-in Home, Space and detail active; ${Math.round(performance.now() - start)} ms elapsed`);
  } catch (error) {
    t.diagnostic(`failed phase: ${phase}; branch: ${branch}; ${Math.round(performance.now() - start)} ms elapsed`);
    throw error;
  }
});
