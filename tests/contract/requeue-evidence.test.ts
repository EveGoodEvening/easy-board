import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BoardEventView, MessageView } from '@vercel/board';
import { reconcileLocalBoard, type LocalBoardReady, type LocalBoardRefresh } from '../../src/server/board/events.js';
import { bindLocalBoardReader, type LocalBoardEventSource } from '../../src/server/board/local-reader.js';

// Public read observations only. These contracts test admission, not actual Board expiry or authorization.
const space = { id: 'work', title: 'Work' };
const ref = { id: '1', thread: 'thread-1' };
const holder = { actor: 'holder', principal: 'holder', profile: null };
const writer = { actor: 'writer', principal: 'writer', profile: null };
const createdAt = '2026-01-01T00:00:00.000Z';
const deadline = '2026-01-01T00:00:30.000Z';
const renewedUntil = '2026-01-01T00:00:45.000Z';

type Task = NonNullable<MessageView['task']>;
function root(version: number, epoch: number, claim: Task['claim']): MessageView & { task: Task } {
  return {
    ...ref, channel: space.id, version, revision: 1, re: null, replyTo: null, text: 'Original requirement',
    labels: {}, reactions: {}, by: holder, author: null, noSync: false, origin: null, from: null, createdAt,
    editedAt: null, deleted: false, undelivered: {}, attachments: [], links: [], blocks: [],
    task: { state: claim ? 'claimed' : 'ready', epoch, claim, owner: holder.principal, by: holder.actor,
      for: null, needs: [], blocked: null, result: null, reason: null },
  };
}

function claim(index: number, epoch = 1) {
  return { type: 'task.claimed', cursor: String(index), createdAt,
    payload: { ...ref, epoch, by: holder, until: deadline },
    message: root(index, epoch, { actor: holder.actor, until: deadline }) } satisfies BoardEventView;
}

function renew(index: number, epoch = 1) {
  return { type: 'task.renewed', cursor: String(index), createdAt,
    payload: { ...ref, epoch, by: writer, until: renewedUntil },
    message: root(index, epoch, { actor: holder.actor, until: renewedUntil }) } satisfies BoardEventView;
}

function expire(index: number, epoch = 1) {
  return { type: 'task.expired', cursor: String(index), createdAt, payload: { ...ref, epoch },
    message: root(index, epoch, null) } satisfies BoardEventView;
}

function release(index: number, epoch = 1) {
  return { ...expire(index, epoch), type: 'task.released', payload: { ...ref, epoch, by: writer } } satisfies BoardEventView;
}

function observations(...initial: BoardEventView[]) {
  let events = initial;
  let head = initial.at(-1)!.message!;
  const afters: string[] = [];
  const summary = () => ({ message: head, replies: 0, last: null });
  const cursor = () => events.at(-1)!.cursor;
  const source: LocalBoardEventSource = {
    async poll(query) {
      assert.equal(typeof query?.after, 'string');
      const after = query!.after!;
      assert.deepEqual(query, { channel: space.id, after, all: true, wait: 0 });
      afters.push(after);
      return { cursor: cursor(), events: events.filter((event) => Number(event.cursor) > Number(after)) };
    },
    async threads() { return { cursor: cursor(), threads: [summary()], older: null }; },
    tasks: { async list(query) { return { cursor: ref.id, tasks: query?.after ? [] : [summary()] }; } },
    async thread(id) {
      assert.equal(id, ref.id);
      return { cursor: cursor(), message: head, replies: [] };
    },
  };
  return {
    source, afters,
    set(next: BoardEventView[], fresh = next.at(-1)!.message!) { events = next; head = fresh; },
  };
}

function ready(result: LocalBoardRefresh, cursor: string) {
  assert.equal(result.kind, 'ready', result.kind === 'error' ? result.error.kind : undefined);
  assert.equal(result.cursor, cursor);
  const current = result.batch.records.get(ref.id);
  assert(current && !current.deleted);
  assert.equal(current.text, 'Original requirement');
  return result;
}

function notice(result: LocalBoardReady) {
  return result.requeueNotice(space.id, ref.id);
}

function ambiguous(result: LocalBoardRefresh) {
  assert.equal(result.kind, 'error');
  assert.equal(result.error.kind, 'ambiguous');
  assert(!('cursor' in result) && !('batch' in result));
}

test('[C8.evidence] public lease events distinguish writer, holder and canonical ref', async () => {
  const claimed = claim(2);
  const renewed = renew(3);
  const released = release(4);
  const fixture = observations(claimed, renewed);
  const sourceReader = bindLocalBoardReader(fixture.source, space, 50);
  const page = await sourceReader.continuation(0);
  assert.deepEqual(page.entries[1]?.leaseEvent, { epoch: 1, actor: writer.actor, until: renewedUntil });
  assert.deepEqual(page.entries[1]?.message.fields.lease?.claim, { actor: holder.actor, until: renewedUntil });

  const reader = reconcileLocalBoard(fixture.source, space);
  assert.equal(notice(ready(await reader.refresh(), '3')), undefined);
  fixture.set([claimed, renewed, released]);
  assert.equal(notice(ready(await reader.refresh(), '4')), undefined);

  const faults = [
    { ...claimed, payload: { ...claimed.payload, by: writer } },
    { ...renewed, payload: { ...renewed.payload, until: deadline } },
    { ...renewed, payload: { ...renewed.payload, by: { ...writer, actor: '' } } },
    { ...renewed, payload: { ...renewed.payload, id: Number(ref.id) as unknown as string } },
  ];
  for (const fault of faults) {
    fixture.set([fault]);
    await assert.rejects(sourceReader.continuation(0), { kind: 'ambiguous' });
  }
});

test('[C8.evidence] impossible applied epochs cannot replace a held notice or move its checkpoint', async () => {
  const claimed = claim(2, 2);
  const expired = expire(3, 2);
  const fixture = observations(claimed, expired);
  const reader = reconcileLocalBoard(fixture.source, space);
  const held = ready(await reader.refresh(ref.id), '3');
  assert.equal(notice(held), 'ready');
  fixture.afters.length = 0;

  for (const impossible of [claim(4, 2), claim(4, 1), renew(4, 2), renew(4, 1), expire(4, 2), release(4, 1)]) {
    fixture.set([claimed, expired, impossible]);
    ambiguous(await reader.refresh(ref.id));
    assert.deepEqual(fixture.afters.splice(0), ['3']);
    assert(reader.isCurrent(held));
    assert.equal(notice(held), 'ready');
  }

  const successor = claim(4, 3); // An immediate successor need not have a different holder.
  fixture.set([claimed, expired, successor]);
  assert.equal(notice(ready(await reader.refresh(ref.id), '4')), 'reclaimed');
  assert.deepEqual(fixture.afters, ['3', '4', '4']);
  assert(!reader.isCurrent(held));

  fixture.set([claimed, expired, successor, release(5, 3)]);
  assert.equal(notice(ready(await reader.refresh(ref.id), '5')), undefined);
});

test('[C8.evidence] a later contradiction in one page leaves earlier observations uncommitted', async () => {
  const claimed = claim(2);
  const fixture = observations(claimed);
  const reader = reconcileLocalBoard(fixture.source, space);
  const held = ready(await reader.refresh(), '2');
  fixture.afters.length = 0;

  const changedHolder = { ...renew(3), message: root(3, 1, { actor: writer.actor, until: renewedUntil }) };
  const expired = expire(3);
  const noOp = expire(4, 7); // Its index is 4, but the root is still at 3.
  const contradictoryNoOp = { ...noOp, message: root(3, 7, null) };
  for (const badPage of [[claimed, changedHolder], [claimed, claim(3)], [claimed, expired, renew(4)],
    [claimed, expired, contradictoryNoOp]]) {
    fixture.set(badPage);
    ambiguous(await reader.refresh());
    assert.deepEqual(fixture.afters.splice(0), ['2']);
    assert(reader.isCurrent(held));
    assert.equal(notice(held), undefined);
  }

  // Replace the rejected page with a different after-view at index 3. A leaked guard
  // stamp would veto it; a leaked expiry witness would veto the same-epoch renewal.
  fixture.set([claimed, renew(3), expire(4)]);
  assert.equal(notice(ready(await reader.refresh(), '4')), 'ready');
  assert.deepEqual(fixture.afters, ['2', '4', '4']);
});

test('[C8.evidence] lease no-ops and uncovered newer epochs are not contradictions or proof', async () => {
  const claimed = claim(2, 2);
  const expired = expire(3, 2);
  const fixture = observations(claimed, expired);
  const reader = reconcileLocalBoard(fixture.source, space);
  assert.equal(notice(ready(await reader.refresh(), '3')), 'ready');

  const noOp = { ...expire(4, 1), message: expired.message };
  fixture.set([claimed, expired, noOp]);
  assert.equal(notice(ready(await reader.refresh(), '4')), 'ready');

  // No claim was observed for 3. The renewal and end can both be genuine without proving C8.
  const renewed = renew(5, 3);
  fixture.set([claimed, expired, noOp, renewed]);
  assert.equal(notice(ready(await reader.refresh(), '5')), undefined);
  const uncoveredEnd = expire(6, 3);
  fixture.set([claimed, expired, noOp, renewed, uncoveredEnd]);
  assert.equal(notice(ready(await reader.refresh(), '6')), undefined);

  fixture.set([claimed, expire(6, 4)]);
  assert.equal(notice(ready(await reconcileLocalBoard(fixture.source, space).refresh(), '6')), undefined);
  fixture.set([uncoveredEnd]);
  assert.equal(notice(ready(await reconcileLocalBoard(fixture.source, space).refresh(), '6')), undefined);
});

test('[C8.evidence] a same-version unfamiliar fresh state clears the notice without rejecting the read', async () => {
  const claimed = claim(2);
  const expired = expire(3);
  const fixture = observations(claimed, expired);
  const reader = reconcileLocalBoard(fixture.source, space);
  const held = ready(await reader.refresh(), '3');
  assert.equal(notice(held), 'ready');

  fixture.set([claimed, expired], { ...expired.message, task: { ...expired.message.task, state: 'pending' as Task['state'] } });
  const unknown = ready(await reader.refresh(), '3');
  const current = unknown.batch.records.get(ref.id);
  assert(current && !current.deleted);
  assert.equal(current.task?.state, 'pending');
  assert.equal(notice(unknown), undefined);
  assert(!reader.isCurrent(held));

  fixture.set([claimed, expired]);
  assert.equal(notice(ready(await reader.refresh(), '3')), undefined);
});
