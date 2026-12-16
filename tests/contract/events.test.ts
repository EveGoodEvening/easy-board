import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { board, BoardError, HttpError, type Board, type BoardEventView, type EventsPage, type MessageView } from '@vercel/board';
import { local } from '@vercel/board/backend-local';
import { presentRequest } from '../../src/domain/request-view.js';
import { reconcileLocalBoard, type LocalBoardRefresh } from '../../src/server/board/events.js';
import { readLocalBoardSpace, type LocalBoardEventSource } from '../../src/server/board/local-reader.js';
import { projectBoardSpace } from '../../src/server/board/read-model.js';

const space = { id: 'work', title: 'Work' };

function localBoard(t: TestContext) {
  const backend = local({ memory: true });
  t.after(() => backend.close());
  return board({ backend });
}

function ready(result: LocalBoardRefresh) {
  assert.equal(result.kind, 'ready', result.kind === 'error' ? result.error.message : undefined);
  return result;
}

function visible(result: LocalBoardRefresh) {
  return projectBoardSpace(ready(result).batch).map(({ request }) => presentRequest(request));
}

function refused(result: LocalBoardRefresh, kind: string, status?: number) {
  assert.equal(result.kind, 'error');
  assert.equal(result.error.kind, kind);
  assert.equal(result.error.status, status);
  assert(!('batch' in result) && !('cursor' in result));
  return result;
}

type PollFault = (page: EventsPage, after: string) => EventsPage;

function traceFeed(source: LocalBoardEventSource, afters: string[], alter?: PollFault): LocalBoardEventSource {
  return {
    tasks: source.tasks, threads: source.threads, thread: source.thread,
    async poll(query) {
      assert.equal(typeof query?.after, 'string');
      const after = query!.after!;
      assert.deepEqual(query, { channel: space.id, after, all: true, wait: 0 });
      afters.push(after);
      const page = await source.poll(query);
      return alter ? alter(page, after) : page;
    },
  };
}

async function fillThrough(sdk: Board, cursor: number, target: number) {
  // One post per index after initial writes; these posts never match Work.
  for (let index = cursor; index < target; index++) await sdk.post('elsewhere', `Filtered ${index}`);
}

const expired = () => new BoardError('cursor_expired', 'injected expiry', 410);

test('[EV06.replay] interrupted local continuation replays real duplicate and reordered events and agrees with a cold traversal', async (t) => {
  const sdk = localBoard(t);
  const { task } = await sdk.tasks.create(space.id, 'Initial requirement');
  const { task: withdrawn } = await sdk.tasks.create(space.id, 'Withdrawn prerequisite');
  const { task: waiting } = await sdk.tasks.create(space.id, { text: 'Wait on prerequisite', needs: [withdrawn.id] });
  const oldReply = await sdk.reply(task.id, 'Withdrawn reply');
  const afters: string[] = [];
  let interrupt = false;
  const source: LocalBoardEventSource = {
    tasks: sdk.tasks,
    threads: sdk.threads,
    async thread(id, range) {
      const page = await sdk.thread(id, range);
      // Inject a transport interruption after consuming one or more real detail pages.
      if (interrupt && id === task.id && range?.after !== task.id) throw new HttpError(503, 'offline', 'private transport diagnostic');
      return page;
    },
    async poll(query) {
      const page = await sdk.poll(query);
      if (page.events.length > 0) {
        // Replay only genuine SDK events, including older live versions after tombstones.
        return { ...page, events: [...page.events.toReversed(), ...page.events] };
      }
      return page;
    },
  };
  const incremental = reconcileLocalBoard(traceFeed(source, afters), space, { pageSize: 1 });
  const initial = ready(await incremental.refresh());
  assert.deepEqual(afters.splice(0), ['0', initial.cursor, initial.cursor]);
  assert.deepEqual(visible(initial).find(({ card }) => card.id === waiting.id)?.card.dependency,
    { id: withdrawn.id, title: 'Withdrawn prerequisite' });
  await sdk.edit(task.id, 'Revised requirement');
  await sdk.tasks.block(task.id, 'Approval needed', { kind: 'awaiting_approval' });
  await sdk.delete(oldReply.id);
  const fresh = await sdk.reply(task.id, 'Current reply');
  await sdk.delete(withdrawn.id);
  await sdk.tasks.create('elsewhere', 'Not in the approved space');

  // The newest-events endpoint attaches a current view, not the posted event's own state.
  const history = await sdk.poll({ last: 50, all: true });
  const posted = history.events.find((event) => event.type === 'message.posted' && event.message?.id === task.id);
  assert.equal(posted?.message?.text, 'Revised requirement');
  assert((posted?.message?.version ?? -1) > task.version);

  interrupt = true;
  const failed = refused(await incremental.refresh(), 'unavailable', 503);
  assert.doesNotMatch(failed.error.message, /private transport diagnostic/);
  interrupt = false;
  const resumed = ready(await incremental.refresh());
  const cold = ready(await reconcileLocalBoard(sdk, space, { pageSize: 1 }).refresh());
  assert.deepEqual(afters, [initial.cursor, resumed.cursor, resumed.cursor, resumed.cursor]);
  assert.equal(resumed.cursor, cold.cursor);
  assert.deepEqual(resumed.batch.records, cold.batch.records);
  assert.deepEqual(visible(resumed), projectBoardSpace(await readLocalBoardSpace(sdk, space, 1))
    .map(({ request }) => presentRequest(request)));
  const resumedViews = visible(resumed);
  assert.deepEqual(resumedViews, visible(cold));
  const [active, dependent] = resumedViews;
  assert.equal(active?.card.title, 'Revised requirement');
  assert.equal(active?.card.id, task.id);
  assert.deepEqual(active?.card.status, { lane: 'blocked', label: '等你批准', blockReason: 'approval' });
  assert(active?.timeline.some(({ id }) => id === fresh.id));
  assert(!active?.timeline.some(({ id }) => id === oldReply.id));
  assert.equal(dependent?.card.id, waiting.id);
  assert.equal(dependent?.card.sourceStatus, 'waiting');
  assert.equal(dependent?.card.dependency, undefined);
  assert(!resumedViews.some(({ card }) => card.id === withdrawn.id));
  assert.equal(resumed.batch.records.get(task.id)?.deleted, false);

  await sdk.tasks.cancel(waiting.id, 'Prerequisite removed');
  const afterCancel = visible(await incremental.refresh());
  assert.deepEqual(afterCancel.find(({ card }) => card.id === waiting.id)?.card.status, { lane: 'ended', label: '已取消' });
  assert.deepEqual(afterCancel, visible(await reconcileLocalBoard(sdk, space, { pageSize: 1 }).refresh()));
});

test('[EV06.replay] bounded stale refreshes use genuine 200-index windows, including filtered pages', async (t) => {
  const sdk = localBoard(t);
  const { task } = await sdk.tasks.create(space.id, 'Before backlog');
  const afters: string[] = [];
  const pages: [string, number][] = [];
  const reader = reconcileLocalBoard(traceFeed(sdk, afters, (page) => {
    pages.push([page.cursor, page.events.length]);
    return page;
  }), space);
  const initial = ready(await reader.refresh());
  afters.length = 0;
  pages.length = 0;
  const start = Number(initial.cursor);
  const bounds = [200, 400, 600, 601].map((offset) => String(start + offset));
  await fillThrough(sdk, start, start + 600);
  await sdk.edit(task.id, 'After backlog');
  assert.deepEqual(await reader.refresh(), { kind: 'stale' });
  assert.deepEqual(afters.splice(0), [initial.cursor, bounds[0], bounds[1]]);
  assert.deepEqual(pages.splice(0), bounds.slice(0, 3).map((cursor) => [cursor, 0]));
  const resumed = ready(await reader.refresh());
  assert.deepEqual(afters, [bounds[2], bounds[3], bounds[3]]);
  assert.deepEqual(pages, [[bounds[3], 1], [bounds[3], 0], [bounds[3], 0]]);
  assert.equal(visible(resumed)[0]?.card.title, 'After backlog');
  assert.deepEqual(visible(resumed), projectBoardSpace(await readLocalBoardSpace(sdk, space))
    .map(({ request }) => presentRequest(request)));
});

test('[EV06.replay] cold and competing refreshes discard in-flight detail when a real edit/delete crosses the feed checkpoint', async (t) => {
  const sdk = localBoard(t);
  const { task } = await sdk.tasks.create(space.id, 'Old title');
  const reply = await sdk.reply(task.id, 'Old reply');
  const acquired = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const afters: string[] = [];
  let pause = true;
  const source: LocalBoardEventSource = {
    tasks: sdk.tasks,
    threads: sdk.threads,
    poll: sdk.poll,
    async thread(id, range) {
      if (pause) {
        pause = false;
        acquired.resolve();
        await release.promise;
      }
      // Read the real new detail after the concurrent write, not a fabricated future stamp.
      return sdk.thread(id, range);
    },
  };
  const reader = reconcileLocalBoard(traceFeed(source, afters), space);
  const first = reader.refresh();
  assert.equal(await Promise.race([acquired.promise.then(() => 'detail'), first.then((result) => result.kind)]), 'detail');
  let competing: Promise<LocalBoardRefresh>;
  try {
    await sdk.edit(task.id, 'New title');
    await sdk.delete(reply.id);
    await sdk.reply(task.id, 'New reply');
    competing = reader.refresh();
  } finally {
    release.resolve();
  }
  assert.equal(competing, first);
  assert.deepEqual(await first, { kind: 'stale' });
  const [origin, opening, closing] = afters.splice(0);
  assert.equal(origin, '0');
  assert.equal(closing, opening);
  const resumed = ready(await reader.refresh());
  assert.deepEqual(afters, [resumed.cursor, resumed.cursor]);
  const cold = visible(await reconcileLocalBoard(sdk, space).refresh());
  assert.deepEqual(visible(resumed), cold);
  assert.equal(cold[0]?.card.title, 'New title');
  assert(!cold[0]?.timeline.some(({ id }) => id === reply.id));
});

test('an advancing filtered poll discards a completed traversal and its evidence', async (t) => {
  const sdk = localBoard(t);
  const { task } = await sdk.tasks.create(space.id, 'Must revalidate');
  let makeGap = true;
  let detailRead = false;
  let advanced: string | undefined;
  const afters: string[] = [];
  // A consistent but unsupported future version must not survive a rejected traversal.
  const view = (message: MessageView) => makeGap ? { ...message, version: message.version + 1 } : message;
  const source: LocalBoardEventSource = {
    tasks: { async list(query) {
      const page = await sdk.tasks.list(query);
      return { ...page, tasks: page.tasks.map((row) => ({ ...row, message: view(row.message) })) };
    } },
    async threads(query) {
      const page = await sdk.threads(query);
      return { ...page, threads: page.threads.map((row) => ({ ...row, message: view(row.message) })) };
    },
    async thread(id, range) {
      const page = await sdk.thread(id, range);
      detailRead = true;
      return { ...page, message: view(page.message) };
    },
    async poll(query) {
      if (makeGap && detailRead) {
        makeGap = false;
        await sdk.post('elsewhere', 'Filtered write between traversal and poll');
        const page = await sdk.poll(query);
        assert.notEqual(page.cursor, query?.after);
        assert.deepEqual(page.events, []);
        advanced = page.cursor;
        return page;
      }
      return sdk.poll(query);
    },
  };
  const reader = reconcileLocalBoard(traceFeed(source, afters), space);
  assert.deepEqual(await reader.refresh(), { kind: 'stale' });
  const opening = afters[1];
  assert.deepEqual(afters.splice(0), ['0', opening, opening]);
  assert.deepEqual(visible(await reader.refresh()).map(({ card }) => card.id), [task.id]);
  assert.deepEqual(afters, [advanced, advanced]);
});

test('version and tombstone witnesses veto coherently stale SDK pages, including after injected cursor expiry', async (t) => {
  const sdk = localBoard(t);
  const { task } = await sdk.tasks.create(space.id, 'Old live content');
  const tasks = await sdk.tasks.list({ channel: space.id, state: 'all' });
  const threads = await sdk.threads({ channel: space.id });
  const detail = await sdk.thread(task.id, { after: task.id });
  let replayOld = false;
  let expire = false;
  const source: LocalBoardEventSource = {
    tasks: { list: (query) => replayOld && query?.after === undefined ? Promise.resolve(tasks) : sdk.tasks.list(query) },
    threads: async (query) => {
      const genuine = await sdk.threads(query);
      return replayOld ? { ...threads, cursor: genuine.cursor } : genuine;
    },
    thread: (id, range) => replayOld ? Promise.resolve(detail) : sdk.thread(id, range),
    async poll(query) {
      // No local SDK retention/expiry claim: fault at the continuation call only.
      if (expire && query?.after !== undefined) {
        expire = false;
        throw new BoardError('cursor_expired', 'injected expired cursor', 410);
      }
      return sdk.poll(query);
    },
  };
  const reader = reconcileLocalBoard(source, space);
  assert.equal(visible(await reader.refresh())[0]?.card.title, 'Old live content');
  await sdk.edit(task.id, 'Newer live content');
  replayOld = true;
  assert.deepEqual(await reader.refresh(), { kind: 'stale' });
  replayOld = false;
  assert.equal(visible(await reader.refresh())[0]?.card.title, 'Newer live content');
  await sdk.delete(task.id);
  assert.deepEqual(visible(await reader.refresh()), []);

  replayOld = true;
  expire = true;
  assert.deepEqual(await reader.refresh(), { kind: 'stale' });
  // Retained evidence still vetoes the older candidate after a completed replay.
  replayOld = true;
  assert.deepEqual(await reader.refresh(), { kind: 'stale' });
  replayOld = false;
  expire = true;
  // The refused call plus replay plus unchanged opening leaves no closing slot.
  assert.deepEqual(await reader.refresh(), { kind: 'stale' });
  const replacement = await sdk.tasks.create(space.id, 'A different live request');
  assert.deepEqual(visible(await reader.refresh()).map(({ card }) => card.id), [replacement.task.id]);
});

test('cross-refresh identity contradictions fail closed without poisoning a later genuine read', async (t) => {
  const sdk = localBoard(t);
  const { task } = await sdk.tasks.create(space.id, 'Stable identity');
  const tasks = await sdk.tasks.list({ channel: space.id, state: 'all' });
  const threads = await sdk.threads({ channel: space.id });
  const detail = await sdk.thread(task.id, { after: task.id });
  let fault: 'thread' | 'channel' | 'cursor' | 'missing message' | undefined;
  const source: LocalBoardEventSource = {
    tasks: { list: (query) => fault && query?.after === undefined ? Promise.resolve(tasks) : sdk.tasks.list(query) },
    threads: (query) => fault ? Promise.resolve(threads) : sdk.threads(query),
    thread: (id, range) => fault ? Promise.resolve(detail) : sdk.thread(id, range),
    async poll(query) {
      const page = await sdk.poll(query);
      if (fault === 'cursor') return { ...page, cursor: '' };
      if (!fault) return page;
      if (fault === 'missing message') {
        // Only strip the view; cursor and all other event fields are genuine.
        return { ...page, events: page.events.map((event) => {
          const { message, ...rest } = event;
          return message?.id === task.id ? rest : event;
        }) };
      }
      const identity = fault === 'thread' ? { thread: 'wrong-thread' } : { channel: 'work/private' };
      return { ...page, events: page.events.map((event) => event.message?.id === task.id ?
        { ...event, message: { ...event.message, ...identity } } : event) };
    },
  };
  const reader = reconcileLocalBoard(source, space);
  ready(await reader.refresh());
  await sdk.edit(task.id, 'Genuine newer view');
  for (fault of ['thread', 'channel', 'cursor', 'missing message'] as const) refused(await reader.refresh(), 'ambiguous');
  fault = undefined;
  assert.equal(visible(await reader.refresh())[0]?.card.title, 'Genuine newer view');
});

test('a rejected poll page cannot commit a fabricated tombstone or its continuation', async (t) => {
  const sdk = localBoard(t);
  const { task } = await sdk.tasks.create(space.id, 'Before rejected page');
  let fault: 'malformed tail' | 'conflicting tail' | 'invalid cursor' | 'regressing page' | 'lower bound' | 'upper bound' | 'window' | undefined;
  const afters: string[] = [];
  const source: LocalBoardEventSource = {
    tasks: sdk.tasks,
    threads: sdk.threads,
    thread: sdk.thread,
    async poll(query) {
      const page = await sdk.poll(query);
      const first = page.events.find((event) => event.message?.id === task.id);
      if (!fault || !first?.message || query?.after === undefined) return page;
      afters.push(query.after);
      // A valid synthetic deletion prefix; only the independent tail invalidates it.
      const tombstone: BoardEventView = { ...first, type: 'message.deleted',
        payload: { id: first.message.id, thread: first.message.thread } as Extract<BoardEventView, { type: 'message.deleted' }>['payload'],
        message: { ...first.message, deleted: true } };
      if (fault === 'invalid cursor') return { cursor: 'not-a-cursor', events: [tombstone] };
      if (fault === 'regressing page') return { cursor: String(Number(query.after) - 1), events: [] };
      if (fault === 'lower bound') return { ...page, events: [{ ...tombstone, cursor: query.after }] };
      if (fault === 'upper bound') return { ...page, events: [{ ...tombstone, cursor: String(Number(page.cursor) + 1) }] };
      if (fault === 'window') return { cursor: String(Number(query.after) + 201), events: [] };
      const tail = fault === 'malformed tail' ? { ...first, cursor: '' } : first;
      return { ...page, events: [tombstone, tail] };
    },
  };
  const reader = reconcileLocalBoard(source, space);
  const initial = ready(await reader.refresh());
  await sdk.edit(task.id, 'Genuine live continuation');
  const faults = ['malformed tail', 'conflicting tail', 'invalid cursor', 'regressing page', 'lower bound', 'upper bound', 'window'] as const;
  for (fault of faults) refused(await reader.refresh(), 'ambiguous');
  assert.deepEqual(afters, faults.map(() => initial.cursor));
  fault = undefined;
  assert.equal(visible(await reader.refresh())[0]?.card.title, 'Genuine live continuation');
});

test('off-channel summaries cannot bind the durable guard but still participate in D11 joins', async (t) => {
  const sdk = localBoard(t);
  const { task } = await sdk.tasks.create(space.id, 'Selected requirement');
  const ordinary = await sdk.post(space.id, 'Unselected thread');
  let fault: 'relabel' | 'contradiction' | undefined = 'relabel';
  const reader = reconcileLocalBoard({
    tasks: sdk.tasks,
    thread: sdk.thread,
    poll: sdk.poll,
    async threads(query) {
      const page = await sdk.threads(query);
      if (!fault) return page;
      return { ...page, threads: page.threads.flatMap((row) => {
        if (row.message.id !== ordinary.id) return [row];
        assert.equal(row.last, null);
        const offChannel = { ...row, message: { ...row.message, channel: 'work/private' } };
        return fault === 'relabel' ? [offChannel] : [offChannel, row];
      }) };
    },
  }, space);
  const initial = ready(await reader.refresh());
  assert.deepEqual(visible(initial).map(({ card }) => card.id), [task.id]);
  fault = undefined;
  const restored = ready(await reader.refresh());
  assert.equal(restored.cursor, initial.cursor);
  assert.deepEqual(visible(restored), visible(initial));
  fault = 'contradiction';
  refused(await reader.refresh(), 'ambiguous');
  fault = undefined;
  assert.deepEqual(visible(await reader.refresh()), visible(initial));
});

test('omitting a known live non-head reply is stale, not deletion or cached content', async (t) => {
  const sdk = localBoard(t);
  const { task } = await sdk.tasks.create(space.id, 'Selected requirement');
  const earlier = await sdk.reply(task.id, 'Earlier reply');
  const last = await sdk.reply(task.id, 'Head reply');
  let omit: string | undefined = earlier.id;
  let omitRoot = false;
  const reader = reconcileLocalBoard({
    tasks: { async list(query) {
      const page = await sdk.tasks.list(query);
      return omitRoot ? { ...page, tasks: page.tasks.filter(({ message }) => message.id !== task.id) } : page;
    } },
    threads: sdk.threads,
    poll: sdk.poll,
    async thread(id, range) {
      const page = await sdk.thread(id, range);
      return omit ? { ...page, replies: page.replies.filter(({ id }) => id !== omit) } : page;
    },
  }, space);
  assert.deepEqual(await reader.refresh(), { kind: 'stale' }); // Known from cold replay, never from a displayed batch.
  omitRoot = true;
  assert.deepEqual(visible(await reader.refresh()), []); // Missing selected root is exempt, not a deletion.
  omitRoot = false;
  omit = undefined;
  assert(visible(await reader.refresh())[0]?.timeline.some(({ id }) => id === earlier.id));
  await sdk.edit(earlier.id, 'Edited earlier reply');
  const { tasks } = await sdk.tasks.list({ channel: space.id, state: 'all' });
  const { threads } = await sdk.threads({ channel: space.id });
  assert.equal(tasks.find(({ message }) => message.id === task.id)?.last?.id, last.id);
  assert.equal(threads.find(({ message }) => message.id === task.id)?.last?.id, last.id);
  omit = earlier.id;
  assert.deepEqual(await reader.refresh(), { kind: 'stale' });
  omit = undefined;
  const recovered = visible(await reader.refresh());
  assert(recovered[0]?.timeline.some(({ id, text }) => id === earlier.id && text === 'Edited earlier reply'));
  assert.deepEqual(recovered, visible(await reconcileLocalBoard(sdk, space).refresh()));

  await sdk.delete(earlier.id);
  omit = earlier.id;
  assert.deepEqual(visible(await reader.refresh())[0]?.timeline.map(({ id }) => id), [task.id, last.id]);
  await sdk.delete(task.id);
  omit = last.id;
  assert.deepEqual(visible(await reader.refresh()), []);
});

test('a summary from a traversal rejected at reduction cannot set a persistent version floor', async (t) => {
  const sdk = localBoard(t);
  const { task } = await sdk.tasks.create(space.id, 'Genuine title');
  let fault = false;
  const source: LocalBoardEventSource = {
    tasks: sdk.tasks,
    thread: sdk.thread,
    poll: sdk.poll,
    async threads(query) {
      const page = await sdk.threads(query);
      if (!fault) return page;
      return { ...page, threads: page.threads.map(({ message, ...row }) =>
        ({ ...row, message: { ...message, version: message.version + 1 } })) };
    },
  };
  const reader = reconcileLocalBoard(source, space);
  const expected = visible(await reader.refresh());
  assert.equal(expected[0]?.card.id, task.id);
  fault = true;
  refused(await reader.refresh(), 'ambiguous');
  fault = false;
  assert.deepEqual(visible(await reader.refresh()), expected);
});

test('accepted root and reply facts veto coherent equal-version changes without hiding genuine recovery', async (t) => {
  const sdk = localBoard(t);
  const { task } = await sdk.tasks.create(space.id, 'Genuine requirement');
  const reply = await sdk.reply(task.id, 'Genuine reply');
  let alter: ((message: MessageView) => MessageView) | undefined;
  const view = (message: MessageView) => alter?.(message) ?? message;
  const summary = <T extends { message: MessageView; last: MessageView | null }>(row: T) =>
    ({ ...row, message: view(row.message), last: row.last && view(row.last) });
  const source: LocalBoardEventSource = {
    tasks: { async list(query) {
      const page = await sdk.tasks.list(query);
      return { ...page, tasks: page.tasks.map(summary) };
    } },
    async threads(query) {
      const page = await sdk.threads(query);
      return { ...page, threads: page.threads.map(summary) };
    },
    async thread(id, range) {
      const page = await sdk.thread(id, range);
      return { ...page, message: view(page.message), replies: page.replies.map(view) };
    },
    poll: sdk.poll,
  };
  const reader = reconcileLocalBoard(source, space);
  const expected = visible(await reader.refresh());
  assert.equal(expected[0]?.card.title, 'Genuine requirement');
  assert(expected[0]?.timeline.some(({ id, text }) => id === reply.id && text === 'Genuine reply'));
  const taskChanges: Record<string, Partial<NonNullable<MessageView['task']>>> = {
    state: { state: 'waiting' },
    owner: { owner: 'wrong-owner' },
    actor: { by: 'wrong-actor' },
    claimant: { claim: { actor: 'wrong-claimant', until: '2099-01-01T00:00:00Z' } },
    block: { blocked: { kind: 'needs_input', reason: 'changed' } },
    result: { result: 'Changed result' },
    reason: { reason: 'Changed reason' },
    dependencies: { needs: [reply.id] },
  };
  const changes: Record<string, (message: MessageView) => MessageView> = {
    title: (message) => message.id === task.id ? { ...message, text: 'Changed title' } : message,
    reply: (message) => message.id === reply.id ? { ...message, text: 'Changed reply' } : message,
    instant: (message) => ({ ...message, createdAt: '2000-01-01T00:00:00Z' }),
    revision: (message) => ({ ...message, revision: message.revision + 1 }),
  };
  for (const [key, change] of Object.entries(taskChanges)) {
    changes[key] = (message) => message.task ? { ...message, task: { ...message.task, ...change } } : message;
  }
  for (const [key, change] of Object.entries(changes)) {
    alter = change;
    const rejected = await reader.refresh();
    assert.equal(rejected.kind, 'error', key);
    refused(rejected, 'ambiguous');
    alter = undefined;
    assert.deepEqual(visible(await reader.refresh()), expected, key);
  }
});

test('malformed successful detail gives typed ambiguity and the same reader recovers', async (t) => {
  const sdk = localBoard(t);
  const { task } = await sdk.tasks.create(space.id, 'Before malformed detail');
  let fault: 'missing message' | 'null replies' | undefined;
  const reader = reconcileLocalBoard({
    tasks: sdk.tasks,
    threads: sdk.threads,
    poll: sdk.poll,
    async thread(id, range) {
      const page = await sdk.thread(id, range);
      if (fault === 'missing message') return { ...page, message: undefined } as unknown as typeof page;
      if (fault === 'null replies') return { ...page, replies: null } as unknown as typeof page;
      return page;
    },
  }, space);
  ready(await reader.refresh());
  await sdk.edit(task.id, 'Genuine detail after recovery');
  for (fault of ['missing message', 'null replies'] as const) refused(await reader.refresh(), 'ambiguous');
  fault = undefined;
  assert.equal(visible(await reader.refresh())[0]?.card.title, 'Genuine detail after recovery');
});

test('[EV06.replay] denied, unreachable and rate-limited refreshes hide previous content; 429 holds calls until Retry-After', async (t) => {
  const sdk = localBoard(t);
  const { task } = await sdk.tasks.create(space.id, 'Previously visible');
  let fault: 'denied' | 'transport' | '429' | 'overflow' | undefined;
  let now = 1000;
  const source: LocalBoardEventSource = {
    tasks: sdk.tasks,
    threads: sdk.threads,
    async thread(id, range) {
      // Typed status faults at the read seam; the local SDK does not prove hosted ACLs/limits.
      if (fault === 'denied') throw new HttpError(403, 'denied', 'injected detail refusal');
      if (fault === '429') throw new BoardError('rate_limited', 'injected throttle', 429, { retryAfter: 2 });
      if (fault === 'overflow') throw new BoardError('rate_limited', 'injected throttle', 429, { retryAfter: Number.MAX_VALUE });
      return sdk.thread(id, range);
    },
    async poll(query) {
      if (fault === 'transport') throw new TypeError('injected connection failure');
      return sdk.poll(query);
    },
  };
  const reader = reconcileLocalBoard(source, space, { now: () => now });
  assert.equal(visible(await reader.refresh())[0]?.card.title, 'Previously visible');
  fault = 'denied';
  refused(await reader.refresh(), 'unavailable', 403);
  fault = 'transport';
  refused(await reader.refresh(), 'unavailable');
  fault = '429';
  const throttled = refused(await reader.refresh(), 'throttled', 429);
  assert.equal(throttled.error.retryAfter, 2);
  assert.equal(throttled.retryAt, 3000);

  fault = undefined;
  await sdk.edit(task.id, 'Visible only after retry');
  now = 2999;
  assert.equal(refused(await reader.refresh(), 'throttled', 429).retryAt, 3000);
  now = 3000;
  assert.equal(visible(await reader.refresh())[0]?.card.title, 'Visible only after retry');

  fault = 'overflow';
  const bounded = refused(await reader.refresh(), 'throttled', 429);
  assert.equal(bounded.error.retryAfter, undefined);
  assert.equal(bounded.retryAt, 4000);
  fault = undefined;
  await sdk.edit(task.id, 'Visible after bounded fallback');
  now = 3999;
  refused(await reader.refresh(), 'throttled', 429);
  now = 4000;
  assert.equal(visible(await reader.refresh())[0]?.card.title, 'Visible after bounded fallback');
});

test('[EV06.replay] empty replay closes at zero, and real task selection waits for the summary projection watermark', async (t) => {
  const sdk = localBoard(t);
  const oldSummary = await sdk.threads({ channel: space.id });
  assert.equal(oldSummary.cursor, '0');
  let mode: 'lag' | 'missing' | 'malformed' | 'caught up' = 'caught up';
  const steps: string[] = [];
  const afters: string[] = [];
  const reader = reconcileLocalBoard(traceFeed({
    poll: sdk.poll,
    async threads(query) {
      steps.push('summary');
      if (mode === 'lag') return oldSummary; // Saved genuine pre-write page; no claim of real projection failure.
      const page = await sdk.threads(query);
      if (mode === 'missing') return { ...page, cursor: undefined } as unknown as typeof page;
      if (mode === 'malformed') return { ...page, cursor: '01' };
      return page;
    },
    tasks: { async list(query) {
      steps.push('tasks');
      const page = await sdk.tasks.list(query);
      steps.push(...page.tasks.map(({ message }) => `selected ${message.id}`));
      return page;
    } },
    async thread(id, range) {
      steps.push(`detail ${id}`);
      return sdk.thread(id, range);
    },
  }, afters), space);
  assert.deepEqual(visible(await reader.refresh()), []);
  assert.deepEqual(afters.splice(0), ['0', '0']);
  steps.length = 0;
  const { task } = await sdk.tasks.create(space.id, 'Projected after catch-up');
  mode = 'lag';
  assert.deepEqual(await reader.refresh(), { kind: 'stale' });
  assert.deepEqual(steps.splice(0), ['summary']);
  const opening = afters[1];
  assert.notEqual(opening, '0');
  assert.deepEqual(afters.splice(0), ['0', opening]);
  for (mode of ['missing', 'malformed'] as const) {
    refused(await reader.refresh(), mode === 'missing' ? 'unsupported' : 'ambiguous');
    assert.deepEqual(steps.splice(0), ['summary']);
  }
  mode = 'caught up';
  const cards = visible(await reader.refresh());
  assert.equal(steps[0], 'summary');
  assert(steps.includes(`selected ${task.id}`) && steps.includes(`detail ${task.id}`));
  assert.deepEqual(cards.map(({ card }) => [card.id, card.title, card.sourceStatus]),
    [[task.id, 'Projected after catch-up', 'ready']]);
});

test('stable close refuses future selected, unselected and losing observations or inconsistent summary watermarks', async (t) => {
  const sdk = localBoard(t);
  const { task } = await sdk.tasks.create(space.id, 'Selected title');
  const ordinary = await sdk.post(space.id, 'Unselected title');
  const { cursor } = await sdk.poll({ channel: space.id, after: '0', all: true, wait: 0 });
  const head = Number(cursor);
  let fault: 'selected' | 'unselected' | 'losing domain' | 'first watermark' | 'later watermark' | undefined;
  function alter(message: MessageView) {
    if ((fault === 'selected' && message.id === task.id) || (fault === 'unselected' && message.id === ordinary.id)) {
      return { ...message, version: head + 1 };
    }
    return message;
  }
  const reader = reconcileLocalBoard({
    poll: sdk.poll,
    async threads(query) {
      const page = await sdk.threads(query);
      const threads = page.threads.map((row) => ({ ...row, message: alter(row.message) }));
      const row = threads.find(({ message }) => message.id === task.id);
      if (fault === 'losing domain' && row) {
        threads.push({ ...row, message: { ...row.message, revision: Number(row.message.id) - 1, version: Number(row.message.id) } });
      }
      const badWatermark = (fault === 'first watermark' && query?.before === undefined) ||
        (fault === 'later watermark' && query?.before !== undefined);
      return { ...page, threads, cursor: badWatermark ? String(head + 1) : page.cursor };
    },
    tasks: { async list(query) {
      const page = await sdk.tasks.list(query);
      return { ...page, tasks: page.tasks.map((row) => ({ ...row, message: alter(row.message) })) };
    } },
    async thread(id, range) {
      const page = await sdk.thread(id, range);
      return { ...page, message: alter(page.message) };
    },
  }, space, { pageSize: 1 });
  for (fault of ['selected', 'unselected', 'losing domain', 'first watermark', 'later watermark'] as const) {
    refused(await reader.refresh(), 'ambiguous');
    fault = undefined;
    assert.deepEqual(visible(await reader.refresh()).map(({ card }) => card.title), ['Selected title']);
  }
});

test('pre-admission refusal retries the same cursor; mandatory post/edit facts are not after-view hints', async (t) => {
  const sdk = localBoard(t);
  const { task } = await sdk.tasks.create(space.id, 'Genuine post');
  let fault: 'transport' | 'post text' | 'edit text' | 'old edit' | 'future' | 'revision' | 'ID' | 'unknown' | undefined = 'transport';
  const afters: string[] = [];
  const reader = reconcileLocalBoard(traceFeed(sdk, afters, (page) => {
    if (fault === 'transport') throw new HttpError(503, 'offline', 'injected refusal');
    const events = page.events.map((event) => {
      const message = event.message;
      if (!message) return event;
      if (fault === 'post text' && event.type === 'message.posted' || fault === 'edit text' && event.type === 'message.edited') {
        return { ...event, message: { ...message, text: 'Only the attached view changed' } };
      }
      if (event.type !== 'message.edited') return event;
      if (fault === 'old edit') return { ...event, message: { ...message, version: task.version, revision: task.revision } };
      if (fault === 'future') return { ...event, message: { ...message, version: message.version + 1 } };
      if (fault === 'revision') return { ...event, message: { ...message, revision: message.version + 1 } };
      if (fault === 'ID') return { ...event, message: { ...message, id: `0${message.id}` }, payload: { ...event.payload, id: `0${message.id}` } };
      if (fault === 'unknown') return { ...event, type: 'message.unrecognized' } as unknown as BoardEventView;
      return event;
    });
    return { ...page, events };
  }), space);
  refused(await reader.refresh(), 'unavailable', 503);
  fault = 'post text';
  refused(await reader.refresh(), 'ambiguous');
  assert.deepEqual(afters.splice(0), ['0', '0']);
  fault = undefined;
  const origin = ready(await reader.refresh()).cursor;
  await sdk.edit(task.id, 'Genuine edit');
  afters.length = 0;
  const rejected = ['edit text', 'old edit', 'future', 'revision', 'ID', 'unknown'] as const;
  for (fault of rejected) refused(await reader.refresh(), fault === 'unknown' ? 'unsupported' : 'ambiguous');
  assert.deepEqual(afters, rejected.map(() => origin));
  fault = undefined;
  assert.equal(visible(await reader.refresh())[0]?.card.title, 'Genuine edit');
});

test('admitted feed text and revision veto coherent equal-version traversal before any successful batch', async (t) => {
  const sdk = localBoard(t);
  const { task } = await sdk.tasks.create(space.id, 'Earlier title');
  await sdk.edit(task.id, 'Admitted edit');
  let fault: 'text' | 'revision' | undefined = 'text';
  const view = (message: MessageView) => ({
    ...message,
    text: fault === 'text' ? task.text : message.text,
    revision: fault === 'revision' ? task.revision : message.revision,
  });
  const reader = reconcileLocalBoard({
    poll: sdk.poll,
    async threads(query) {
      const page = await sdk.threads(query);
      return { ...page, threads: page.threads.map((row) => ({ ...row, message: view(row.message) })) };
    },
    tasks: { async list(query) {
      const page = await sdk.tasks.list(query);
      return { ...page, tasks: page.tasks.map((row) => ({ ...row, message: view(row.message) })) };
    } },
    async thread(id, range) {
      const page = await sdk.thread(id, range);
      return { ...page, message: view(page.message) };
    },
  }, space);
  refused(await reader.refresh(), 'ambiguous');
  fault = 'revision';
  refused(await reader.refresh(), 'ambiguous');
  fault = undefined;
  assert.equal(visible(await reader.refresh())[0]?.card.title, 'Admitted edit');
});

function fixtureEvent(type: BoardEventView['type'], cursor: string, message: MessageView, text = 'Non-authoritative attempt'): BoardEventView {
  // Source-derived fold fixtures fill only fields consumed by the adapter. These are not SDK writes.
  return { type, cursor, createdAt: message.createdAt,
    payload: { id: message.id, thread: message.thread, text,
      ...(type === 'task.claimed' && { epoch: 1, until: message.createdAt, by: message.by }) }, message } as BoardEventView;
}

test('the pinned kind partition admits legitimate no-ops and refuses impossible mandatory changes', async (t) => {
  const sdk = localBoard(t);
  const ordinary = await sdk.post(space.id, 'Ordinary unselected message');
  const { task } = await sdk.tasks.create(space.id, 'Task keeps the same revision');
  const readyTask = await sdk.tasks.block(task.id, 'Waiting for input', { kind: 'needs_input' });
  assert.equal(readyTask.revision, task.revision);
  assert(readyTask.version > task.version);
  let mode: 'none' | 'detached creation' | 'detached task' | 'wrong payload' | 'new synthetic' = 'none';
  let extra: BoardEventView | undefined;
  const afters: string[] = [];
  const reader = reconcileLocalBoard(traceFeed(sdk, afters, (page, after) => ({
    ...page,
    events: [
      ...page.events.map((event) => {
        if (!event.message) return event;
        if ((event.type === 'task.created' && mode === 'detached creation') ||
            (event.type === 'task.blocked' && mode === 'detached task')) {
          const { task: removed, ...message } = event.message;
          assert(removed);
          return { ...event, message };
        }
        if (event.type === 'task.blocked' && mode === 'wrong payload') {
          return { ...event, payload: { ...event.payload, id: ordinary.id } };
        }
        return event;
      }),
      ...(mode === 'new synthetic' && extra && Number(extra.cursor) > Number(after) ? [extra] : []),
    ],
  })), space);
  for (mode of ['detached creation', 'detached task', 'wrong payload'] as const) {
    refused(await reader.refresh(), 'ambiguous');
  }
  assert.deepEqual(afters.splice(0), ['0', '0', '0']);
  mode = 'none';
  assert.equal(visible(await reader.refresh())[0]?.card.sourceStatus, 'blocked');

  // Conditional families can repeat an older after-view, even task attempts without a task.
  const noOps = ['reaction.added', 'reaction.removed', 'message.synced', 'message.files_synced',
    'task.created', 'task.claimed'] as const;
  mode = 'new synthetic';
  for (const kind of noOps) {
    const slot = await sdk.post('elsewhere', 'Fixture slot');
    extra = fixtureEvent(kind, slot.id, ordinary);
    assert.equal(ready(await reader.refresh()).cursor, slot.id, kind);
  }
  const slot = await sdk.post('elsewhere', 'Mandatory-change fixture slot');
  for (const kind of ['labels.changed', 'message.linked', 'message.sync_failed'] as const) {
    extra = fixtureEvent(kind, slot.id, ordinary);
    refused(await reader.refresh(), 'ambiguous');
  }
  const changed = { ...ordinary, version: Number(slot.id) };
  extra = fixtureEvent('message.sync_failed', slot.id, { ...changed, deleted: true });
  refused(await reader.refresh(), 'ambiguous'); // A never-edited message cannot become a tombstone by flipping the flag.
  extra = fixtureEvent('message.files_synced', slot.id, changed);
  refused(await reader.refresh(), 'ambiguous');
  extra = fixtureEvent('channel.created', slot.id, ordinary);
  refused(await reader.refresh(), 'ambiguous');
  mode = 'none';
  assert.equal(ready(await reader.refresh()).cursor, slot.id);
});

test('a later tombstone uses its deletion revision as the live-evidence bound and permits older replay', async (t) => {
  const sdk = localBoard(t);
  const { task } = await sdk.tasks.create(space.id, 'Only the selected root is visible');
  const ordinary = await sdk.post(space.id, 'Unselected thread');
  const reply = await sdk.reply(ordinary.id, 'Never recover this withdrawn reply');
  await sdk.reply(ordinary.id, 'Later head');
  await sdk.delete(reply.id);
  const { replies } = await sdk.thread(ordinary.id, { after: ordinary.id });
  const tombstone = replies.find(({ id }) => id === reply.id)!;
  assert(tombstone.deleted);
  const slot = await sdk.post('elsewhere', 'Synthetic sync failure slot');
  const changed = { ...tombstone, version: Number(slot.id) };
  assert(changed.version > changed.revision);
  const noOp = await sdk.post('elsewhere', 'Tombstoned edit fixture slot');
  let inject = true;
  let expose = false;
  let expire = false;
  const afters: string[] = [];
  const reader = reconcileLocalBoard(traceFeed({
    tasks: sdk.tasks, thread: sdk.thread,
    async poll(query) {
      if (expire) {
        expire = false;
        throw expired();
      }
      return sdk.poll(query);
    },
    async threads(query) {
      const page = await sdk.threads(query);
      return !expose ? page : {
        ...page,
        threads: page.threads.map((row) => row.message.id === ordinary.id ?
          { ...row, last: { ...reply, version: tombstone.revision } } : row),
      };
    },
  }, afters, (page, after) => {
    if (!inject || Number(after) >= Number(noOp.id)) return page;
    // A source-derived later sync fold is the only supplied deletion witness.
    // A legal filtered page cannot prove the earlier deletion event was delivered.
    return { ...page, events: [
      ...page.events.filter((event) => event.type !== 'message.deleted'),
      fixtureEvent('message.sync_failed', slot.id, changed),
      fixtureEvent('message.edited', noOp.id, changed),
    ] };
  }), space);
  assert.deepEqual(visible(await reader.refresh()).map(({ card }) => card.id), [task.id]);
  expose = true;
  refused(await reader.refresh(), 'ambiguous');
  expose = false;
  // Genuine older live history is replayable below the retained deletion revision.
  inject = false;
  expire = true;
  afters.length = 0;
  assert.deepEqual(await reader.refresh(), { kind: 'stale' });
  assert.deepEqual(afters.splice(0), [noOp.id, '0', noOp.id]);
  assert.deepEqual(visible(await reader.refresh()).map(({ card }) => card.id), [task.id]);
});

test('changed task folds can carry a tombstoned task, but creation cannot', async (t) => {
  const sdk = localBoard(t);
  const { task } = await sdk.tasks.create(space.id, 'Withdrawn task');
  await sdk.delete(task.id);
  const tombstone = (await sdk.thread(task.id)).message;
  const slot = await sdk.post('elsewhere', 'Source-derived later task fold slot');
  const changed = { ...tombstone, version: Number(slot.id) };
  let kind: 'task.created' | 'task.assigned' = 'task.created';
  const afters: string[] = [];
  const reader = reconcileLocalBoard(traceFeed({
    tasks: sdk.tasks,
    thread: sdk.thread,
    poll: sdk.poll,
    async threads(query) {
      const page = await sdk.threads(query);
      return { ...page, threads: page.threads.map((row) => row.message.id === task.id ? { ...row, message: changed } : row) };
    },
  }, afters, (page, after) => Number(after) < changed.version ?
    { ...page, events: [...page.events, fixtureEvent(kind, slot.id, changed)] } : page), space);
  refused(await reader.refresh(), 'ambiguous');
  assert.deepEqual(afters.splice(0), ['0']);
  kind = 'task.assigned';
  const admitted = await reader.refresh();
  assert.deepEqual(afters, ['0', slot.id, slot.id]);
  assert.deepEqual(visible(admitted), []);
});

test('event-index chronology rejects regressions in a page and after a retained 200-index admission', async (t) => {
  const sdk = localBoard(t);
  const { task } = await sdk.tasks.create(space.id, 'Initial title');
  const other = await sdk.post(space.id, 'Must survive rollback');
  await sdk.edit(task.id, 'Before page boundary');
  const before = (await sdk.thread(task.id)).message;
  const repeat = await sdk.post('elsewhere', 'No-op within the first window');
  await fillThrough(sdk, Number(repeat.id), 200);
  const slot = await sdk.post('elsewhere', 'Rollback prefix slot');
  await sdk.edit(task.id, 'After page boundary');
  const current = (await sdk.thread(task.id)).message;
  let fault: 'in page' | 'version' | 'revision' | undefined = 'in page';
  const afters: string[] = [];
  const reader = reconcileLocalBoard(traceFeed(sdk, afters, (page, after) => {
    if (after === '0') {
      const noOp = fixtureEvent('message.files_synced', repeat.id, fault === 'in page' ? task : before);
      return { ...page, events: [noOp, ...page.events.toReversed(), noOp] };
    }
    if (after !== '200' || !fault) return page;
    const deleted = { ...other, version: Number(slot.id), revision: Number(slot.id), deleted: true };
    const regression = fault === 'version' ? task : { ...current, revision: task.revision };
    return { ...page, events: [
      fixtureEvent('message.deleted', slot.id, deleted),
      fixtureEvent('message.synced', String(current.version), regression),
    ] };
  }), space);
  refused(await reader.refresh(), 'ambiguous');
  assert.deepEqual(afters.splice(0), ['0']);
  fault = 'version';
  refused(await reader.refresh(), 'ambiguous');
  assert.deepEqual(afters.splice(0), ['0', '200']);
  fault = 'revision';
  refused(await reader.refresh(), 'ambiguous');
  assert.deepEqual(afters.splice(0), ['200']);
  fault = undefined;
  const result = ready(await reader.refresh());
  assert.equal(visible(result)[0]?.card.title, 'After page boundary');
  assert.deepEqual(afters, ['200', result.cursor, result.cursor]);
});

test('forward chronology refuses backdated stamps before traversal and retries the genuine continuation', async (t) => {
  const sdk = localBoard(t);
  const { task } = await sdk.tasks.create(space.id, 'Needs review');
  // Removing an absent reaction appends a real event without changing the message stamps.
  await sdk.react(task.id, 'thumbsup', { remove: true });
  let fault: 'version' | 'revision' | undefined;
  let summaries = 0;
  const afters: string[] = [];
  const reader = reconcileLocalBoard(traceFeed({
    poll: sdk.poll, tasks: sdk.tasks, thread: sdk.thread,
    async threads(query) {
      summaries++;
      return sdk.threads(query);
    },
  }, afters, (page, after) => {
    const noOp = page.events.find(({ type }) => type === 'reaction.removed');
    if (after === '0') {
      assert(noOp?.message);
      assert.equal(noOp.cursor, page.cursor);
      assert.equal(noOp.message.version, task.version);
      assert(noOp.message.version < Number(noOp.cursor));
    }
    if (!fault) return page;
    const block = page.events.find(({ type }) => type === 'task.blocked');
    assert(noOp?.message && block?.message);
    assert.equal(noOp.message.version, task.version);
    assert.equal(block.message.revision, task.revision);
    assert(Number(after) < Number(noOp.cursor) && Number(noOp.cursor) < block.message.version);
    return { ...page, events: page.events.map((event) => {
      if (fault === 'version' && event === noOp) {
        return { ...event, message: { ...noOp.message!, version: Number(after) } };
      }
      if (fault === 'revision' && event === block) {
        return { ...event, message: { ...block.message!, revision: Number(noOp.cursor) } };
      }
      return event;
    }) };
  }), space);

  const initial = ready(await reader.refresh());
  assert.equal(visible(initial)[0]?.card.sourceStatus, 'ready');
  assert.deepEqual(afters.splice(0), ['0', initial.cursor, initial.cursor]);
  const initialSummaries = summaries;
  await sdk.react(task.id, 'thumbsup', { remove: true });
  const blocked = await sdk.tasks.block(task.id, 'Waiting for review', { kind: 'awaiting_approval' });

  for (fault of ['version', 'revision'] as const) {
    refused(await reader.refresh(), 'ambiguous');
    assert.equal(summaries, initialSummaries);
    assert.deepEqual(afters.splice(0), [initial.cursor]);
  }
  fault = undefined;
  const recovered = ready(await reader.refresh());
  assert.equal(recovered.cursor, String(blocked.version));
  assert.deepEqual(afters, [initial.cursor, recovered.cursor, recovered.cursor]);
  assert.equal(visible(recovered)[0]?.card.sourceStatus, 'blocked');
});

test('[EV06.replay] expiry keeps the prior accepted scanned high-water across caps, read errors and throttles', async (t) => {
  const sdk = localBoard(t);
  const { task } = await sdk.tasks.create(space.id, 'Known before filtered high-water');
  await fillThrough(sdk, task.version, 1000);
  let mode: 'expired' | 'short log' | 'offline' | 'throttled' | 'genuine' = 'genuine';
  let now = 100;
  let selections = 0;
  const afters: string[] = [];
  const reader = reconcileLocalBoard(traceFeed({
    threads: sdk.threads, thread: sdk.thread,
    tasks: { async list(query) { selections++; return sdk.tasks.list(query); } },
    async poll(query) {
      if (mode === 'expired') { mode = 'short log'; throw expired(); }
      if (mode === 'offline') throw new HttpError(503, 'offline', 'injected replay failure');
      if (mode === 'throttled') throw new BoardError('rate_limited', 'injected replay throttle', 429, { retryAfter: 1 });
      const page = await sdk.poll(query);
      // Fault emulates a shortened retained history; all actually admitted original pages are genuine.
      if (mode === 'short log' && Number(page.cursor) > 500) return { cursor: '500', events: [] };
      return page;
    },
  }, afters), space, { now: () => now });
  assert.deepEqual(await reader.refresh(), { kind: 'stale' });
  assert.deepEqual(afters.splice(0), ['0', '200', '400']);
  assert.deepEqual(await reader.refresh(), { kind: 'stale' });
  assert.deepEqual(afters.splice(0), ['600', '800', '1000']);
  mode = 'expired';
  assert.deepEqual(await reader.refresh(), { kind: 'stale' });
  assert.deepEqual(afters.splice(0), ['1000', '0', '200']);
  mode = 'offline';
  refused(await reader.refresh(), 'unavailable', 503);
  mode = 'throttled';
  assert.equal(refused(await reader.refresh(), 'throttled', 429).retryAt, 1100);
  mode = 'short log';
  refused(await reader.refresh(), 'throttled', 429);
  assert.deepEqual(afters.splice(0), ['400', '400']);
  now = 1100;
  refused(await reader.refresh(), 'cursor-expired');
  assert.deepEqual(afters.splice(0), ['400', '500']);
  assert.equal(selections, 0);
  mode = 'genuine';
  assert.deepEqual(await reader.refresh(), { kind: 'stale' });
  assert.deepEqual(afters.splice(0), ['500', '700', '900']);
  assert.equal(selections, 0);
  const restored = ready(await reader.refresh());
  assert.deepEqual(afters, ['1000', '1000']);
  assert.equal(visible(restored)[0]?.card.title, 'Known before filtered high-water');
});

test('feed expiry at zero, closing, the last slot and twice in one invocation follows the exact budget', async (t) => {
  const sdk = localBoard(t);
  await sdk.tasks.create(space.id, 'Same-reader recovery');
  const afters: string[] = [];
  let expiredCalls: number[] = [1];
  const reader = reconcileLocalBoard(traceFeed({
    tasks: sdk.tasks, threads: sdk.threads, thread: sdk.thread,
    poll(query) {
      if (expiredCalls.includes(afters.length)) throw expired();
      return sdk.poll(query);
    },
  }, afters), space);
  refused(await reader.refresh(), 'cursor-expired', 410);
  assert.deepEqual(afters.splice(0), ['0']);
  // Cold closing uses the final slot; a permitted rewind must persist without a hidden fourth call.
  expiredCalls = [3];
  assert.deepEqual(await reader.refresh(), { kind: 'stale' });
  const head = afters[1];
  assert.deepEqual(afters.splice(0), ['0', head, head]);
  expiredCalls = [];
  assert.equal(visible(await reader.refresh())[0]?.card.title, 'Same-reader recovery');
  assert.deepEqual(afters.splice(0), ['0', head, head]);

  expiredCalls = [1, 3];
  refused(await reader.refresh(), 'cursor-expired', 410);
  assert.deepEqual(afters.splice(0), [head, '0', head]);
  expiredCalls = [2];
  assert.deepEqual(await reader.refresh(), { kind: 'stale' });
  assert.deepEqual(afters.splice(0), [head, head, '0']);
  expiredCalls = [];
  assert.equal(visible(await reader.refresh())[0]?.card.title, 'Same-reader recovery');
  assert.deepEqual(afters, [head, head]);
});

test('typed SDK refusals stay at their seam; traversal expiry cannot rewind the feed', async (t) => {
  const sdk = localBoard(t);
  await sdk.tasks.create(space.id, 'Restored after typed failures');
  let seam: 'poll' | 'tasks' | 'summary' | 'detail' | undefined;
  let error: BoardError | HttpError;
  const afters: string[] = [];
  const reader = reconcileLocalBoard(traceFeed({
    tasks: { list(query) {
      if (seam === 'tasks') throw error;
      return sdk.tasks.list(query);
    } },
    threads(query) {
      if (seam === 'summary') throw error;
      return sdk.threads(query);
    },
    thread(id, range) {
      if (seam === 'detail') throw error;
      return sdk.thread(id, range);
    },
    poll(query) {
      if (seam === 'poll') throw error;
      return sdk.poll(query);
    },
  }, afters), space);
  let held = ready(await reader.refresh());
  const { cursor } = held;
  for (const [target, status, code, kind] of [
    ['poll', 401, 'unauthorized', 'not-visible'],
    ['tasks', 404, 'missing', 'not-visible'],
    ['summary', 501, 'unsupported', 'unsupported'],
    ['detail', 403, 'denied', 'unavailable'],
    ['tasks', 410, 'cursor_expired', 'cursor-expired'],
    ['summary', 410, 'cursor_expired', 'cursor-expired'],
    ['detail', 410, 'cursor_expired', 'cursor-expired'],
    ['poll', 410, 'other_gone', 'unavailable'],
  ] as const) {
    afters.length = 0;
    seam = target;
    error = new HttpError(status, code, 'Unavailable private diagnostic');
    const failed = refused(await reader.refresh(), kind, status);
    assert.doesNotMatch(failed.error.message, /private diagnostic/);
    const authoritative = code === 'unauthorized' || code === 'missing' || code === 'denied';
    assert.equal(reader.isCurrent(held), !authoritative);
    assert.equal(reader.isCurrent(failed), authoritative);
    assert.deepEqual(afters.splice(0), [cursor]);
    seam = undefined;
    held = ready(await reader.refresh());
    assert.equal(visible(held)[0]?.card.title, 'Restored after typed failures');
    assert.deepEqual(afters, [cursor, cursor]);
  }
});

test('[EV06.replay] scope copies and independent readers keep equivalent local IDs separate', async (t) => {
  const left = localBoard(t);
  const right = localBoard(t);
  const { task } = await left.tasks.create(space.id, 'First store');
  const other = await right.tasks.create(space.id, 'Second store');
  assert.equal(task.id, other.task.id);
  await left.tasks.create('work/private', 'Adjacent space');
  const grant = { ...space };
  const first = reconcileLocalBoard(left, grant);
  grant.id = 'work/private';
  const adjacent = reconcileLocalBoard(left, grant);
  const second = reconcileLocalBoard(right, space);
  const invalid = reconcileLocalBoard({
    tasks: right.tasks, threads: right.threads, thread: right.thread,
    poll() { assert.fail('invalid scope called the SDK'); },
  }, { ...space, id: 'work/' });
  refused(await invalid.refresh(), 'invalid-scope');
  const results = await Promise.all([first.refresh(), adjacent.refresh(), second.refresh()]);
  assert.deepEqual(results.map((result) => visible(result).map(({ card }) => card.title)),
    [['First store'], ['Adjacent space'], ['Second store']]);
});

test('a summary accepted earlier in traversal cannot promote equal-version facts after a later page refuses', async (t) => {
  const sdk = localBoard(t);
  const { task } = await sdk.tasks.create(space.id, 'Genuine after refusal');
  await sdk.post(space.id, 'Older-page boundary');
  let fault = true;
  let faultedFirst = false;
  const reader = reconcileLocalBoard({
    tasks: sdk.tasks, thread: sdk.thread, poll: sdk.poll,
    async threads(query) {
      const page = await sdk.threads(query);
      if (!fault) return page;
      if (query?.before !== undefined) throw new HttpError(503, 'offline', 'injected later summary refusal');
      return { ...page, threads: page.threads.map((row) => {
        if (row.message.id !== task.id) return row;
        faultedFirst = true;
        return { ...row, message: { ...row.message, text: 'Never admitted' } };
      }) };
    },
  }, space, { pageSize: 1 });
  // Make the task the first, most recent summary, at a task fold with no corroborated body.
  await sdk.reply(task.id, 'Latest activity');
  refused(await reader.refresh(), 'unavailable', 503);
  assert(faultedFirst);
  fault = false;
  assert.equal(visible(await reader.refresh())[0]?.card.title, 'Genuine after refusal');
});

test('I3dr DR5: guarded single flight cannot join either way or checkpoint an interrupted feed page', async (t) => {
  const sdk = localBoard(t);
  const { task } = await sdk.tasks.create(space.id, 'Before guarded read');
  const afters: string[] = [];
  const pollHold: { pause?: () => Promise<void> } = {};
  const reader = reconcileLocalBoard({
    tasks: sdk.tasks, threads: sdk.threads, thread: sdk.thread,
    async poll(query) {
      afters.push(query?.after ?? '');
      const page = await sdk.poll(query);
      await pollHold.pause?.();
      return page;
    },
  }, space);
  const admitted = ready(await reader.refresh(task.id));
  await sdk.edit(task.id, 'After guarded read');
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const stop = new Error('private stop');
  const guarded = reader.refresh(task.id, async (read) => {
    await read();
    entered.resolve();
    await release.promise;
    throw stop;
  });
  await entered.promise;
  const waiting = reader.refresh(task.id);
  release.resolve();
  await assert.rejects(guarded, (error: unknown) => error === stop);
  assert.deepEqual(await waiting, { kind: 'retry' });
  assert(reader.isCurrent(admitted));
  const checkpoint = afters.length;
  const pollEntered = Promise.withResolvers<void>();
  const continuePoll = Promise.withResolvers<void>();
  pollHold.pause = async () => {
    pollEntered.resolve();
    await continuePoll.promise;
  };
  const ordinary = reader.refresh(task.id);
  await pollEntered.promise;
  let reads = 0;
  const guardedAgain = reader.refresh(task.id, async (read) => { reads++; return read(); });
  continuePoll.resolve();
  assert.equal(visible(await ordinary)[0]?.card.title, 'After guarded read');
  assert.equal(afters[checkpoint], admitted.cursor);
  assert.deepEqual(await guardedAgain, { kind: 'retry' });
  assert.equal(reads, 0);
  assert.equal(visible(await reader.refresh(task.id, async (read) => { reads++; return read(); }))[0]?.card.title, 'After guarded read');
  assert(reads > 1);
});

test('I3dr DR1: file evidence vetoes equal-version replacement and survives feed rewind after genuine version changes and deletion', async (t) => {
  const sdk = localBoard(t);
  const { task } = await sdk.tasks.create(space.id, 'Root');
  const file = await sdk.upload({ name: 'actual.txt', data: Buffer.from('actual'), type: 'text/plain' });
  const reply = await sdk.reply(task.id, { text: 'File', attachments: [file] });
  await sdk.reply(task.id, 'Newer summary head');
  let fault: 'metadata' | 'omission' | 'replay' | undefined;
  let rewind = false;
  const original = await sdk.thread(task.id, { after: task.id });
  const reader = reconcileLocalBoard({
    tasks: sdk.tasks, threads: sdk.threads,
    async thread(id, query) {
      const page = await sdk.thread(id, query);
      if (fault === 'replay') return original;
      if (fault === 'omission') return { ...page, replies: page.replies.filter(({ id }) => id !== reply.id) };
      if (fault !== 'metadata') return page;
      return { ...page, replies: page.replies.map((row) => row.id === reply.id
        ? { ...row, attachments: [{ ...file, name: 'forged.txt' }] } : row) };
    },
    poll(query) {
      if (rewind) { rewind = false; throw expired(); }
      return sdk.poll(query);
    },
  }, space);
  const old = ready(await reader.refresh()).batch.records.get(reply.id)!;
  assert(!old.deleted);
  assert.deepEqual(old.attachments, [file]);
  fault = 'metadata';
  refused(await reader.refresh(), 'ambiguous');
  fault = 'omission';
  assert.equal((await reader.refresh()).kind, 'stale');
  fault = undefined;
  await sdk.react(reply.id, '👍');
  const changed = ready(await reader.refresh()).batch.records.get(reply.id)!;
  assert(!changed.deleted && changed.version > old.version);
  assert.deepEqual(changed.attachments, [file]);
  await sdk.delete(reply.id);
  assert.equal(ready(await reader.refresh()).batch.records.get(reply.id)?.deleted, true);
  rewind = true;
  fault = 'replay';
  const obsolete = await reader.refresh();
  assert(obsolete.kind === 'stale' || obsolete.kind === 'error');
  fault = undefined;
  assert.equal(ready(await reader.refresh()).batch.records.get(reply.id)?.deleted, true);
});
