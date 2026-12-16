import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BoardEventView } from '@vercel/board';
import { reconcileLocalBoard } from '../../src/server/board/events.js';
import { deskLoopback } from '../support/desk-loopback.js';

const notice = /上次接单租约已到期/u;

test('D35 release and same-epoch roots do not supply a requeue cause to ordinary reads', async (t) => {
  const { sdk, urls, spaces, tokens, get } = await deskLoopback(t, { replay: true });
  const actor = sdk.as('c8-release-control');
  const { task: released } = await actor.tasks.create(spaces.shared.id, 'Explicit release on this root');
  const { task: claimed } = await actor.tasks.create(spaces.shared.id, 'Same epoch on a different root');
  const claim = await actor.tasks.claim(released.id, { lease: 60 });
  const live = await actor.tasks.claim(claimed.id, { lease: 60 });
  assert.equal(claim.epoch, live.epoch);
  await claim.release();
  const releasePath = `${urls.shared}/requests/${released.id}`;
  for (const path of ['/', '/?view=list', urls.shared, releasePath, `${urls.shared}/requests/${claimed.id}`]) {
    const response = await get(path, tokens.reader, { redirect: 'error', signal: t.signal });
    const html = await response.text();
    assert.equal(response.status, 200, path);
    assert.doesNotMatch(html, notice, path);
    assert.doesNotMatch(html, /c8-release-control/u, path);
    if (path === releasePath) assert.match(html, /没有当前接单者/u);
  }
});

test('D35 invalid lease payloads and late contradictory transitions leave the page unadmitted', async (t) => {
  const { sdk, source, spaces } = await deskLoopback(t, { replay: true });
  const space = spaces.shared;
  const actor = sdk.as('c8-lease-admission');
  const { task } = await actor.tasks.create(space.id, 'Observe the lease of this exact root');
  let fault: 'deadline' | 'duplicate' | 'holder' | 'same-epoch claim' | undefined;
  const afters: (string | undefined)[] = [];
  const reader = reconcileLocalBoard({ ...source, async poll(query) {
    afters.push(query?.after);
    const page = await source.poll(query);
    if (!fault) return page;
    return { ...page, events: page.events.flatMap<BoardEventView>(event => {
      if (event.message?.id !== task.id) return [event];
      if (event.type === 'task.claimed' && fault === 'deadline')
        return [{ ...event, payload: { ...event.payload, until: 'not a deadline' } }];
      if (event.type === 'task.renewed' && fault === 'duplicate')
        return [event, { ...event, payload: { ...event.payload, epoch: event.payload.epoch + 1 } }];
      if (event.type === 'task.renewed' && fault === 'holder') {
        const actor = 'c8-contradictory-holder';
        const { message } = event;
        assert(message.task?.claim);
        return [{ ...event, payload: { ...event.payload, by: { ...event.payload.by, actor } },
          message: { ...message, task: { ...message.task, claim: { ...message.task.claim, actor } } } }];
      }
      if (event.type === 'task.released' && fault === 'same-epoch claim') {
        assert(claimedView?.task?.claim);
        // Fault seam only: an applied second claim cannot reuse the earlier live epoch.
        return [{ ...event, type: 'task.claimed', payload: {
          ...event.payload, by: claimedView.by, until: claimedView.task.claim.until,
        }, message: { ...claimedView, version: event.message.version } }];
      }
      return [event];
    }) };
  } }, space);
  const initial = await reader.refresh(task.id);
  assert.equal(initial.kind, 'ready');
  const claim = await actor.tasks.claim(task.id, { lease: 60 });
  const renewed = await claim.renew(90);
  const claimedView = renewed.task;
  await renewed.release();
  for (fault of ['deadline', 'duplicate', 'holder', 'same-epoch claim'] as const) {
    afters.length = 0;
    const result = await reader.refresh(task.id);
    assert.equal(result.kind, 'error', fault);
    assert.equal(result.error.kind, 'ambiguous', fault);
    assert.deepEqual(afters, [initial.cursor], fault);
  }
  fault = undefined;
  const result = await reader.refresh(task.id);
  assert.equal(result.kind, 'ready');
  assert.equal(result.requeueNotice(space.id, task.id), undefined);
  assert(reader.isCurrent(result));
  assert(!reader.isCurrent(initial));
});
