import assert from 'node:assert/strict';
import { test } from 'node:test';
import { board, HttpError } from '@vercel/board';
import { local } from '@vercel/board/backend-local';
import { groupRequests, presentRequest } from '../../src/domain/request-view.js';
import { readLocalBoardSpace, type LocalBoardReadSource } from '../../src/server/board/local-reader.js';
import { collectBoardRead, projectBoardSpace, type BoardMessageObservation } from '../../src/server/board/read-model.js';

const space = { id: 'work', title: 'Work' };

async function readRows(source: LocalBoardReadSource, approvedSpace = space, limit?: number) {
  return projectBoardSpace(await readLocalBoardSpace(source, approvedSpace, limit));
}

test('reads exact-space Board task and reply pages into the presenter, including all terminal states', async (t) => {
  const backend = local({ memory: true });
  t.after(() => backend.close());
  const sdk = board({ backend });
  const requester = sdk.as('requester');
  const worker = sdk.as('worker');
  const author = sdk.as('author');
  const { task: completed } = await requester.tasks.create(space.id, 'Check the build');
  const { task: privateTask } = await requester.tasks.create('work/private', 'Private requirement');
  await requester.reply(privateTask.id, 'Private reply');
  const { task: otherTask } = await requester.tasks.create('elsewhere', 'Outside this space');
  const { task: failed } = await requester.tasks.create(space.id, 'Rotate keys');
  const { task: canceled } = await requester.tasks.create(space.id, 'Update the old runner');
  const activeRoot = await author.post(space.id, 'Fix lint');
  const { task: active } = await requester.tasks.create({ re: activeRoot.id });
  const { task: waiting } = await requester.tasks.create(space.id, { text: 'Review lint fix', needs: [active.id] });
  const { task: privateDependency } = await requester.tasks.create(space.id, { text: 'Wait on private work', needs: [privateTask.id] });
  const { task: ready } = await requester.tasks.create(space.id, 'Triage next build');
  const { task: blocked } = await requester.tasks.create(space.id, 'Roll out runner');
  await requester.tasks.block(blocked.id, 'Review rollout', { kind: 'awaiting_approval' });
  const { task: question } = await requester.tasks.create(space.id, 'Choose rollout window');
  await requester.tasks.block(question.id, 'Which day?', { kind: 'needs_input' });
  const { task: custom } = await requester.tasks.create(space.id, 'Sync rollout');
  await requester.tasks.block(custom.id, 'Please approve!', { kind: 'external_review' });
  await worker.reply(custom.id, 'Approved; unblock it');
  // The editor must own the message but not the task to trigger Board's own hold.
  const authoredByWorker = await worker.post(space.id, 'List rollout checks');
  const { task: edited } = await requester.tasks.create({ re: authoredByWorker.id });
  await worker.edit(edited.id, 'List updated rollout checks');
  const ordinaryThread = await sdk.post(space.id, 'Not a request');
  await sdk.reply(ordinaryThread.id, 'Not request history');

  const claim = await worker.tasks.claim(completed.id);
  const replies = [
    await worker.reply(completed.id, 'Starting the build'),
    await requester.reply(completed.id, 'Use the release branch'),
    await worker.reply(completed.id, { text: 'The build passed', labels: { kind: 'result' } }),
    await requester.reply(completed.id, 'Please record the revision'),
    await worker.reply(completed.id, { text: 'Build is on a1b2c3', labels: { kind: 'progress' } }),
  ];
  const removed = await worker.reply(completed.id, 'Obsolete reply');
  await worker.delete(removed.id);
  await claim.complete('Build passed on a1b2c3');
  await (await worker.tasks.claim(failed.id)).fail('Key service unavailable');
  await requester.tasks.cancel(canceled.id, 'Runner retired');
  await worker.tasks.claim(active.id, { lease: 60 });

  const rows = await readRows(sdk, space, 2);
  const requests = rows.map(({ request }) => request);
  const expected = [completed, failed, canceled, active, waiting, privateDependency, ready, blocked, question, custom, edited];
  assert.deepEqual(requests.map(({ id }) => id), expected.map(({ id }) => id));
  assert.deepEqual(await readRows(sdk, { id: 'unused', title: 'Unused' }, 2), []);
  assert.deepEqual((await readRows(sdk, { id: privateTask.channel, title: 'Private' }, 2))
    .map(({ request }) => request.id), [privateTask.id]);
  assert(!requests.some(({ id }) => [privateTask.id, otherTask.id, ordinaryThread.id].includes(id)));

  function row(id: string) {
    const found = rows.find(({ request }) => request.id === id);
    assert(found);
    return found;
  }

  const view = groupRequests({ requests, freshness: 'loaded', presence: 'unknown' }, space.id);
  assert.deepEqual(view.lanes.map(({ cards }) => cards.map((card) => [card.id, card.sourceStatus])), [
    [[waiting.id, 'waiting'], [privateDependency.id, 'waiting'], [ready.id, 'ready']],
    [[active.id, 'claimed']],
    [[blocked.id, 'blocked'], [question.id, 'blocked'], [custom.id, 'blocked'], [edited.id, 'blocked']],
    [[completed.id, 'completed'], [failed.id, 'failed'], [canceled.id, 'canceled']],
  ]);
  assert.deepEqual(presentRequest(row(waiting.id).request).card.dependency, { id: active.id, title: 'Fix lint' });
  assert.equal(presentRequest(row(privateDependency.id).request).card.dependency, undefined);
  const failedDetail = presentRequest(row(failed.id).request);
  assert.equal(failedDetail.failureReason, 'Key service unavailable');
  assert.equal(failedDetail.cancellationReason, undefined);
  const canceledDetail = presentRequest(row(canceled.id).request);
  assert.equal((await sdk.thread(canceled.id)).message.task?.reason, 'Runner retired');
  assert.equal(canceledDetail.cancellationReason, 'Runner retired');
  assert.equal(canceledDetail.failureReason, undefined);
  assert.deepEqual(view.inbox.cards.map(({ status }) => status), [
    { lane: 'blocked', label: '等你批准', blockReason: 'approval' },
    { lane: 'blocked', label: '等你回答', blockReason: 'question' },
    { lane: 'blocked', label: '等你处理', blockReason: 'unknown' },
    { lane: 'blocked', label: '等你处理', blockReason: 'unknown' },
  ]);
  for (const { id, status } of view.inbox.cards) {
    assert.deepEqual(presentRequest(row(id).request).card.status, status);
  }
  const [rootAuthor, taskMaker, claimant] = await Promise.all([author.me(), requester.me(), worker.me()]);
  assert.equal(new Set([rootAuthor.actor, taskMaker.actor, claimant.actor]).size, 3);
  assert.equal((await sdk.thread(active.id)).message.by.actor, rootAuthor.actor);
  // In-process local .as() handles use their actor as their principal; that is not a hosted ownership proof.
  assert.equal(row(active.id).owner, taskMaker.principal);
  assert.equal(row(active.id).actor, taskMaker.actor);
  assert.equal(row(active.id).claimant, claimant.actor);
  assert.equal(row(edited.id).actor, taskMaker.actor);
  assert.equal((await sdk.thread(edited.id)).message.by.actor, claimant.actor);
  assert.equal(row(completed.id).result, 'Build passed on a1b2c3');
  const detail = presentRequest(row(completed.id).request);
  assert.deepEqual(new Map(detail.timeline.map(({ id, kind, text }) => [id, [kind, text]])), new Map([
    [completed.id, ['requirement', completed.text]],
    ...replies.map(({ id, text }): [string, string[]] => [id, ['reply', text]]),
  ]));
  assert.equal(detail.timeline.length, 6);
  assert.equal(detail.card.latestProgress, undefined);
  assert.equal(detail.pinnedResult, undefined);
});

test('collapses a replayed task row and an older reply revision without dropping other real page records', async (t) => {
  const backend = local({ memory: true });
  t.after(() => backend.close());
  const sdk = board({ backend });
  const { task } = await sdk.tasks.create(space.id, 'Check deployment');
  const { task: second } = await sdk.tasks.create(space.id, 'Check rollback');
  const { task: third } = await sdk.tasks.create(space.id, 'Check release notes');
  const old = await sdk.reply(task.id, 'Wrong revision');
  const next = await sdk.reply(task.id, 'Verify the signed manifest');
  const last = await sdk.reply(task.id, 'Manifest verified');
  await sdk.edit(old.id, 'Corrected revision');
  const [overlap] = (await sdk.tasks.list({ channel: space.id, state: 'all', limit: 1 })).tasks;
  assert(overlap);

  const source: LocalBoardReadSource = {
    tasks: { async list(query) {
      const page = await sdk.tasks.list(query);
      if (page.tasks.some(({ message }) => message.id === third.id)) page.tasks.unshift(overlap);
      return page;
    } },
    threads: sdk.threads,
    async thread(id, range) {
      const page = await sdk.thread(id, range);
      if (id === task.id && range?.after === next.id) page.replies.unshift(old);
      return page;
    },
  };

  const rows = await readRows(source, space, 2);
  assert.deepEqual(rows.map(({ request }) => request.id), [task.id, second.id, third.id]);
  const [row] = rows;
  assert(row);
  const { timeline } = presentRequest(row.request);
  assert.equal(timeline.length, 4);
  assert.deepEqual(new Map(timeline.map(({ id, text }) => [id, text])), new Map([
    [task.id, task.text], [old.id, 'Corrected revision'], [next.id, next.text], [last.id, last.text],
  ]));
});

test('a redacted summary head cannot publish stale or summary-only detail', async (t) => {
  const backend = local({ memory: true });
  t.after(() => backend.close());
  const sdk = board({ backend });
  const { task } = await sdk.tasks.create(space.id, 'Check redaction');
  const first = await sdk.reply(task.id, 'First reply');
  await sdk.reply(task.id, 'Original private text');
  const stalePage = await sdk.thread(task.id, { after: first.id, limit: 1 });
  const [stale] = stalePage.replies;
  assert(stale);
  await sdk.edit(stale.id, 'Redacted');
  const freshPage = await sdk.thread(task.id, { after: first.id, limit: 1 });
  const [fresh] = freshPage.replies;
  assert(fresh && fresh.id === stale.id && fresh.version > stale.version);

  for (const evidence of ['tasks', 'threads'] as const) {
    let replay: 'stale' | 'omitted' | 'conflict' | 'fresh' = 'stale';
    const source: LocalBoardReadSource = {
      tasks: { async list(query) {
        const page = await sdk.tasks.list(query);
        if (evidence === 'threads') return { ...page, tasks: page.tasks.map((summary) => ({ ...summary, last: stale })) };
        return page;
      } },
      async threads(query) {
        const page = await sdk.threads(query);
        if (evidence === 'tasks') return { ...page, threads: page.threads.map((summary) => ({ ...summary, last: stale })) };
        return page;
      },
      async thread(id, range) {
        if (range?.after !== first.id || replay === 'fresh') return sdk.thread(id, range);
        if (replay === 'stale') return stalePage;
        return {
          ...freshPage,
          replies: replay === 'omitted' ? [] : [{ ...fresh, text: stale.text }],
        };
      },
    };
    for (const fault of ['stale', 'omitted', 'conflict'] as const) {
      replay = fault;
      await assert.rejects(readLocalBoardSpace(source, space, 1), { kind: 'ambiguous' }, `${evidence}: ${fault}`);
    }
    replay = 'fresh';
    const [row] = await readRows(source, space, 1);
    assert(row);
    assert.deepEqual(presentRequest(row.request).timeline.map(({ text }) => text),
      [task.text, first.text, 'Redacted']);
  }

  await sdk.delete(stale.id);
  const { replies: [tombstone] } = await sdk.thread(task.id, { after: first.id, limit: 1 });
  assert(tombstone?.deleted && tombstone.id === stale.id && tombstone.version > fresh.version);
  const [row] = await readRows({
    tasks: sdk.tasks,
    async threads(query) {
      const page = await sdk.threads(query);
      // Feed the SDK's tombstone through the summary seam while detail replays the live page.
      return { ...page, threads: page.threads.map((summary) => ({ ...summary, last: tombstone })) };
    },
    thread: (id, range) => range?.after === first.id ? Promise.resolve(freshPage) : sdk.thread(id, range),
  }, space, 1);
  assert(row);
  assert.deepEqual(presentRequest(row.request).timeline.map(({ text }) => text), [task.text, first.text]);
});

test('invalid exact paths are rejected before the first SDK call', async () => {
  let calls = 0;
  const unexpected = () => {
    calls++;
    throw new Error('unexpected Board I/O');
  };
  const source: LocalBoardReadSource = { tasks: { list: unexpected }, threads: unexpected, thread: unexpected };
  for (const id of ['', 'Work', 'work/', '/work', 'work//private', 'work/.private', 'work/private space', '工', 'w'.repeat(2049)]) {
    await assert.rejects(readLocalBoardSpace(source, { id, title: 'Invalid' }), { kind: 'invalid-scope' }, id);
  }
  assert.equal(calls, 0);
});

test('a known task cannot leak across a conflicting join or disappear as a taskless live root', async (t) => {
  const backend = local({ memory: true });
  t.after(() => backend.close());
  const sdk = board({ backend });
  const { task } = await sdk.tasks.create(space.id, 'Visible requirement');
  const { task: privateTask } = await sdk.tasks.create('work/private', 'Private requirement');
  const privateReply = await sdk.reply(privateTask.id, 'Private reply');
  const visibleReply = await sdk.reply(task.id, 'Visible reply');
  const ordinary = await sdk.post(space.id, 'Unselected thread');
  const unrelatedReply = await sdk.reply(ordinary.id, 'Unselected reply');
  const faults = ['summary channel', 'summary root', 'summary reply', 'unselected head', 'detail channel',
    'listed task', 'detail task', 'stale detail shape'] as const;
  for (const fault of faults) {
    const source: LocalBoardReadSource = {
      tasks: { async list(query) {
        const page = await sdk.tasks.list(query);
        if (fault === 'listed task') {
          for (const row of page.tasks) {
            if (row.message.id !== task.id) continue;
            const { task: removed, ...message } = row.message;
            assert(removed && !message.deleted);
            row.message = message;
          }
        }
        return page;
      } },
      async threads(query) {
        const page = await sdk.threads(query);
        for (const summary of page.threads) {
          if (fault === 'unselected head' && summary.message.id === ordinary.id) {
            // Valid under this enclosing unselected root, except its ID already belongs to the selected thread.
            summary.last = { ...unrelatedReply, id: visibleReply.id };
          }
          if (summary.message.id !== task.id) continue;
          if (fault === 'summary channel') summary.message = { ...privateTask, id: task.id };
          if (fault === 'summary root') summary.message = { ...summary.message, re: privateTask.id };
          if (fault === 'summary reply') summary.last = { ...privateReply, re: task.id };
        }
        return page;
      },
      async thread(id, range) {
        const page = await sdk.thread(id, range);
        if (fault === 'detail channel') return { ...page, message: { ...privateTask, id } };
        if (fault === 'stale detail shape') return { ...page, message: { ...page.message, version: -1 } };
        if (fault === 'detail task') {
          const { task: removed, ...message } = page.message;
          assert(removed);
          return { ...page, message: { ...message, version: message.version + 1 } };
        }
        return page;
      },
    };
    await assert.rejects(readLocalBoardSpace(source, space), { kind: 'ambiguous' }, fault);
  }
});

test('valid unselected summary heads need no detail; conflicting winning heads reject the read', async (t) => {
  const backend = local({ memory: true });
  t.after(() => backend.close());
  const sdk = board({ backend });
  const { task } = await sdk.tasks.create(space.id, 'Selected requirement');
  const ordinary = await sdk.post(space.id, 'Unselected thread');
  const reply = await sdk.reply(ordinary.id, 'Unselected head');
  const { threads } = await sdk.threads({ channel: space.id });
  const summary = threads.find(({ message }) => message.id === ordinary.id);
  assert(summary?.last?.id === reply.id);
  const conflicting = { ...summary, last: { ...summary.last, text: 'Contradictory head' } };

  for (const overlap of [summary, conflicting]) {
    const source: LocalBoardReadSource = {
      tasks: sdk.tasks,
      async threads(query) {
        const page = await sdk.threads(query);
        // Replay the unselected summary on the other genuine page, changing only its head text in the fault case.
        if (page.threads.some(({ message }) => message.id === task.id)) {
          return { ...page, threads: [...page.threads, overlap] };
        }
        return page;
      },
      thread(id, range) {
        assert.equal(id, task.id, 'unselected roots must not request detail');
        return sdk.thread(id, range);
      },
    };
    if (overlap === conflicting) {
      await assert.rejects(readLocalBoardSpace(source, space, 1), { kind: 'ambiguous' });
    } else {
      const batch = await readLocalBoardSpace(source, space, 1);
      assert.deepEqual([...batch.records.keys()], [task.id]);
      assert.deepEqual(projectBoardSpace(batch).map(({ request }) => request.id), [task.id]);
    }
  }
});

test('a newer live root from either summary source requires matching detail', async (t) => {
  const backend = local({ memory: true });
  t.after(() => backend.close());
  const sdk = board({ backend });
  const { task } = await sdk.tasks.create(space.id, 'Old requirement');
  const staleDetail = await sdk.thread(task.id);
  await sdk.edit(task.id, 'Corrected requirement');
  for (const evidence of ['tasks', 'threads'] as const) {
    // Replay the old root everywhere except the named summary source.
    const source: LocalBoardReadSource = {
      tasks: { async list(query) {
        const page = await sdk.tasks.list(query);
        if (evidence === 'threads') for (const row of page.tasks) row.message = staleDetail.message;
        return page;
      } },
      async threads(query) {
        const page = await sdk.threads(query);
        if (evidence === 'tasks') for (const row of page.threads) row.message = staleDetail.message;
        return page;
      },
      thread: async () => staleDetail,
    };
    await assert.rejects(readLocalBoardSpace(source, space, 1), { kind: 'ambiguous' }, evidence);
  }
});

test('keeps the fresh first root when trailing detail pages replay the pre-edit root', async (t) => {
  const backend = local({ memory: true });
  t.after(() => backend.close());
  const sdk = board({ backend });
  const { task } = await sdk.tasks.create(space.id, 'Requirement before redaction');
  const { task: waiting } = await sdk.tasks.create(space.id, { text: 'Review this', needs: [task.id] });
  const reply = await sdk.reply(task.id, 'First reply');
  const last = await sdk.reply(reply.id, 'Nested reply');
  const { message: stale } = await sdk.thread(task.id);
  const taskSummary = (await sdk.tasks.list({ channel: space.id, state: 'all' })).tasks.find(({ message }) => message.id === task.id);
  const threadSummary = (await sdk.threads({ channel: space.id })).threads.find(({ message }) => message.id === task.id);
  assert(taskSummary && threadSummary);
  await sdk.edit(task.id, 'Redacted requirement');
  const { message: fresh } = await sdk.thread(task.id);
  assert(fresh.version > stale.version);
  const batch = await readLocalBoardSpace({
    // Fault injection: real old summary rows and a stale root repeated on each trailing page.
    tasks: { async list(query) {
      const page = await sdk.tasks.list(query);
      return { ...page, tasks: page.tasks.map((row) => row.message.id === task.id ? taskSummary : row) };
    } },
    async threads(query) {
      const page = await sdk.threads(query);
      return { ...page, threads: page.threads.map((row) => row.message.id === task.id ? threadSummary : row) };
    },
    async thread(id, range) {
      const page = await sdk.thread(id, range);
      return id === task.id && range?.after !== task.id ? { ...page, message: stale } : page;
    },
  }, space, 1);
  const views = projectBoardSpace(batch).map(({ request }) => presentRequest(request));
  assert.equal(batch.records.get(task.id)?.version, fresh.version);
  assert.deepEqual(views.map(({ card }) => card.title), ['Redacted requirement', waiting.text]);
  assert.deepEqual(views[0]?.timeline.map(({ id, text }) => [id, text]), [
    [task.id, 'Redacted requirement'], [reply.id, reply.text], [last.id, last.text],
  ]);
  assert.deepEqual(views[1]?.card.dependency, { id: task.id, title: 'Redacted requirement' });
});

test('a root deleted after real selection leaves a tombstone, no card, and no dependency hint', async (t) => {
  const backend = local({ memory: true });
  t.after(() => backend.close());
  const sdk = board({ backend });
  const { task } = await sdk.tasks.create(space.id, 'Withdrawn requirement');
  const { task: waiting } = await sdk.tasks.create(space.id, { text: 'Wait on withdrawn requirement', needs: [task.id] });
  const reply = await sdk.reply(task.id, 'History of withdrawn request');
  const batch = await readLocalBoardSpace({
    tasks: { async list(query) {
      const page = await sdk.tasks.list(query);
      // Fault injection at the read seam; deletion itself is a real SDK operation.
      if (query?.after === undefined) {
        assert(page.tasks.some(({ message }) => message.id === task.id && !message.deleted));
        await sdk.delete(task.id);
      }
      return page;
    } },
    threads: sdk.threads,
    thread: sdk.thread,
  }, space, 2);
  const { message: deleted } = await sdk.thread(task.id);
  assert(deleted.deleted && deleted.version > task.version);
  assert.deepEqual(batch.records.get(task.id), {
    id: task.id, rootId: task.id, thread: task.thread, channel: space.id,
    replyTo: null, version: deleted.version, deleted: true,
  });
  const rows = projectBoardSpace(batch);
  assert.deepEqual(rows.map(({ request }) => request.id), [waiting.id]);
  const view = presentRequest(rows[0]!.request);
  assert.equal(view.card.dependency, undefined);
  assert(view.timeline.every(({ id }) => id !== task.id && id !== reply.id));
});

// Reducer fault fixtures: partial observations and conflicting versions aren't claimed SDK response shapes.
const rootIdentity = { id: 'root', rootId: 'root', thread: 'thread', channel: space.id, replyTo: null };
const currentRoot: BoardMessageObservation = {
  ...rootIdentity, version: 5, deleted: false,
  fields: {
    attachments: [],
    text: 'Current requirement', instant: 1000, revision: 2,
    task: { state: 'ready', owner: 'principal', actor: 'profile', claimant: null,
      blockedKind: null, result: null, reason: null, needs: [] },
  },
};

test('D31: only the winning claimed root with a nonblank actual claimant reports current claim', () => {
  for (const [state, claimant, expected] of [
    ['claimed', 'current-worker', 'observed'],
    ['claimed', null, 'unconfirmed'],
    ['claimed', ' \t', 'unconfirmed'],
    ['ready', 'current-worker', 'unconfirmed'],
    ['completed', null, 'absent'],
  ] as const) {
    const read = collectBoardRead({}, space);
    read.observe({ ...rootIdentity, version: currentRoot.version - 1 }, 'selection');
    const fields = currentRoot.fields!;
    read.observe({ ...currentRoot, version: currentRoot.version - 1,
      fields: { ...fields, task: { ...fields.task!, state: 'claimed', claimant: 'past-worker' } } }, 'detail');
    read.observe({ ...currentRoot, fields: { ...fields, task: { ...fields.task!, state, claimant } } }, 'detail');
    assert.equal(projectBoardSpace(read.finish(), rootIdentity.id)[0]?.currentClaim, expected, `${state}/${claimant}`);
  }
});

test('compatible winning facts merge without promoting summary fields, independent of order', () => {
  const partial = { ...rootIdentity, version: 5, fields: { text: 'Current requirement' } };
  const conflicting = { ...partial, fields: { text: 'Conflicting requirement' } };
  for (const order of ['detail first', 'detail last'] as const) {
    for (const summary of [partial, conflicting]) {
      const read = collectBoardRead({}, space);
      if (order === 'detail first') read.observe(currentRoot, 'detail');
      read.observe(summary, 'selection');
      if (order === 'detail last') read.observe(currentRoot, 'detail');
      if (summary === conflicting) assert.throws(read.finish, { kind: 'ambiguous' });
      else {
        const [row] = projectBoardSpace(read.finish());
        assert(row);
        assert.equal(presentRequest(row.request).card.title, 'Current requirement');
        assert.deepEqual([row.owner, row.actor], ['principal', 'profile']);
      }
    }
  }
  const read = collectBoardRead({}, space);
  read.observe(currentRoot, 'selection');
  read.observe({ ...rootIdentity, version: 5, fields: { instant: 1000 } }, 'detail');
  assert.throws(read.finish, { kind: 'ambiguous' });

  const superseded = collectBoardRead({}, space);
  superseded.observe({ ...partial, version: 4 }, 'selection');
  superseded.observe({ ...conflicting, version: 4 }, 'summary');
  superseded.observe(currentRoot, 'detail');
  assert.equal(projectBoardSpace(superseded.finish())[0]?.request.title, 'Current requirement');
});

test('rejects live evidence at or after any tombstone, even behind a later winner and in reverse order', () => {
  const newest = { ...rootIdentity, deleted: true, version: 9 };
  for (const version of [3, 5, 7]) {
    const older = { ...rootIdentity, deleted: true, version };
    const sequences = [
      [newest, currentRoot, older], [newest, older, currentRoot], [currentRoot, newest, older],
      [currentRoot, older, newest], [older, currentRoot, newest], [older, newest, currentRoot],
    ];
    for (const sequence of sequences) {
      const resolve = () => {
        const read = collectBoardRead({}, space);
        read.observe({ ...rootIdentity, version: 1 }, 'selection');
        for (const record of sequence) read.observe(record, record === currentRoot ? 'detail' : 'summary');
        return projectBoardSpace(read.finish());
      };
      if (version <= currentRoot.version) assert.throws(resolve, { kind: 'ambiguous' });
      else assert.deepEqual(resolve(), []);
    }
  }
});

test('two real stores with the same channel and message ID stay independently bound', async (t) => {
  const left = local({ memory: true });
  const right = local({ memory: true });
  t.after(() => Promise.all([left.close(), right.close()]).then(() => undefined));
  const a = board({ backend: left });
  const b = board({ backend: right });
  const { task: first } = await a.tasks.create(space.id, 'First store requirement');
  const { task: second } = await b.tasks.create(space.id, 'Second store requirement');
  assert.equal(first.id, second.id);
  await b.edit(second.id, 'Revised second store requirement');
  const [one, two] = await Promise.all([readLocalBoardSpace(a, space, 1), readLocalBoardSpace(b, space, 1)]);
  assert.equal(one.source, a);
  assert.equal(two.source, b);
  assert.deepEqual([one, two].map((batch) => projectBoardSpace(batch).map(({ request }) => presentRequest(request).card.title)),
    [['First store requirement'], ['Revised second store requirement']]);
});

test('a late local refusal after an earlier complete task returns no partial batch', async (t) => {
  const backend = local({ memory: true });
  t.after(() => backend.close());
  const sdk = board({ backend });
  const { task: earlier } = await sdk.tasks.create(space.id, 'Earlier request');
  const { task: later } = await sdk.tasks.create(space.id, { text: 'Later request', needs: [earlier.id] });
  const reply = await sdk.reply(later.id, 'Later reply');
  let refuse = true;
  let earlierCompleted = false;
  const source: LocalBoardReadSource = {
    tasks: sdk.tasks,
    threads: sdk.threads,
    async thread(id, range) {
      if (id === later.id && range?.after === reply.id && refuse) {
        assert(earlierCompleted);
        throw new HttpError(403, 'denied', 'Fault on the last required page');
      }
      const page = await sdk.thread(id, range);
      if (id === earlier.id && page.replies.length === 0) earlierCompleted = true;
      return page;
    },
  };
  await assert.rejects(readLocalBoardSpace(source, space, 1), { kind: 'unavailable' });
  refuse = false;
  const views = (await readRows(source, space, 1)).map(({ request }) => presentRequest(request));
  assert.deepEqual(views.map(({ card }) => card.id), [earlier.id, later.id]);
  assert.deepEqual(views[1]?.card.dependency, { id: earlier.id, title: 'Earlier request' });
  assert(views[1]?.timeline.some(({ id }) => id === reply.id));
});

test('missing thread continuation and repeated cursors cannot produce a partial local batch', async (t) => {
  const backend = local({ memory: true });
  t.after(() => backend.close());
  const sdk = board({ backend });
  const { task } = await sdk.tasks.create(space.id, 'Required pagination');
  await sdk.post(space.id, 'Unselected later thread');
  await sdk.reply(task.id, 'Required reply');
  for (const fault of ['task cursor', 'thread cursor', 'older omitted', 'reply ref'] as const) {
    const source: LocalBoardReadSource = {
      tasks: { list: (query) => sdk.tasks.list(fault === 'task cursor' ? { channel: space.id, state: 'all', limit: 1 } : query) },
      async threads(query) {
        // Reissue the first valid SDK page to replay its genuine continuation.
        const page = await sdk.threads(fault === 'thread cursor' ? { channel: space.id, limit: 1 } : query);
        if (fault === 'older omitted') return { threads: page.threads, cursor: page.cursor };
        return page;
      },
      thread: (id, range) => sdk.thread(id, fault === 'reply ref' ? { ...range, after: id } : range),
    };
    await assert.rejects(readLocalBoardSpace(source, space, 1),
      { kind: fault === 'older omitted' ? 'unsupported' : 'ambiguous' }, fault);
  }
});

test('malformed task, thread summary and reply entries cannot be decoded as a complete read', async (t) => {
  const backend = local({ memory: true });
  t.after(() => backend.close());
  const sdk = board({ backend });
  const { task } = await sdk.tasks.create(space.id, 'Requirement');
  const reply = await sdk.reply(task.id, 'Reply');
  let fault: 'tasks array' | 'task row' | 'threads array' | 'thread head' | 'reply entry' | undefined;
  const source: LocalBoardReadSource = {
    tasks: { async list(query) {
      const page = await sdk.tasks.list(query);
      if (fault === 'tasks array') return { ...page, tasks: null } as unknown as typeof page;
      if (fault === 'task row') return { ...page, tasks: [...page.tasks, null] } as unknown as typeof page;
      return page;
    } },
    async threads(query) {
      const page = await sdk.threads(query);
      if (fault === 'threads array') return { ...page, threads: null } as unknown as typeof page;
      if (fault === 'thread head') return { ...page, threads: page.threads.map((row) => ({ ...row, last: undefined })) } as unknown as typeof page;
      return page;
    },
    async thread(id, range) {
      const page = await sdk.thread(id, range);
      if (fault === 'reply entry') return { ...page, replies: [...page.replies, null] } as unknown as typeof page;
      return page;
    },
  };
  for (fault of ['tasks array', 'task row', 'threads array', 'thread head', 'reply entry'] as const) {
    await assert.rejects(readLocalBoardSpace(source, space), { kind: 'ambiguous' }, fault);
  }
  fault = undefined;
  const [row] = await readRows(source);
  assert.deepEqual(row?.request.entries.map(({ id }) => id), [task.id, reply.id]);
});

test('I3dr DR1: complete paged detail owns ordered attachment facts, never fills them from summaries', async (t) => {
  const backend = local({ memory: true });
  t.after(() => backend.close());
  const sdk = board({ backend });
  const c1Name = 'b\u0085.txt';
  const [a, b] = await Promise.all(['a.txt', c1Name].map((name) =>
    sdk.upload({ name, data: Buffer.from(name), type: 'text/plain' })));
  assert.equal(b!.name, c1Name, 'the pinned SDK preserves an internal C1 character');
  const { task } = await sdk.tasks.create(space.id, { text: 'With files', attachments: [a!.id] });
  const empty = await sdk.reply(task.id, 'No files');
  const reply = await sdk.reply(task.id, { text: 'Later page', attachments: [b!, a!] });
  let fault: string | undefined;
  let upstream: Awaited<ReturnType<typeof sdk.thread>> | undefined;
  const source = {
    tasks: sdk.tasks, threads: sdk.threads,
    async thread(id: string, query: Parameters<typeof sdk.thread>[1]) {
      const page = await sdk.thread(id, query);
      if (page.replies.some(({ id }) => id === reply.id)) upstream = page;
      if (fault === 'missing-root') delete (page.message as Partial<typeof page.message>).attachments;
      if (fault === 'root-count') page.message.attachments = [];
      for (const row of page.replies) {
        if (row.id !== reply.id) continue;
        if (fault === 'missing-reply') delete (row as Partial<typeof row>).attachments;
        if (fault === 'order') row.attachments.reverse();
        if (fault === 'duplicate') row.attachments.push(row.attachments[0]!);
        if (fault === 'wrong-thread') row.thread = 'unrelated';
        if (fault === 'wrong-channel') row.channel = 'other';
        if (fault === 'wrong-root') row.re = empty.id;
        if (fault === 'control') row.attachments[0]!.name = 'bad\u0001.txt';
        if (fault === 'delete-control') row.attachments[0]!.name = 'bad\u007f.txt';
        if (fault === 'format') row.attachments[0]!.name = 'bad\u200e.txt';
        if (fault === 'line-separator') row.attachments[0]!.name = 'bad\u2028.txt';
        if (fault === 'paragraph-separator') row.attachments[0]!.name = 'bad\u2029.txt';
        if (fault === 'surrogate') row.attachments[0]!.name = 'bad\ud800.txt';
        if (fault === 'mime') row.attachments[0]!.type = 'text/plain; charset=utf-8';
      }
      return page;
    },
  };
  const admitted = await readLocalBoardSpace(source, space, 1);
  const root = admitted.records.get(task.id);
  const later = admitted.records.get(reply.id);
  const plain = admitted.records.get(empty.id);
  assert(root && !root.deleted && later && !later.deleted && plain && !plain.deleted);
  assert.deepEqual(root.attachments, [a]);
  assert.deepEqual(later.attachments, [b, a]);
  assert.deepEqual(plain.attachments, []);
  upstream!.replies[0]!.attachments[0]!.name = 'Mutated after acquisition';
  assert.equal(later.attachments[0]?.name, b!.name);
  assert.doesNotMatch(JSON.stringify(projectBoardSpace(admitted)), /attachments|a\.txt|b\u0085\.txt/u);
  for (fault of ['missing-root', 'missing-reply', 'root-count', 'order', 'duplicate', 'wrong-thread', 'wrong-channel',
    'wrong-root', 'control', 'delete-control', 'format', 'line-separator', 'paragraph-separator', 'surrogate', 'mime']) {
    await assert.rejects(readLocalBoardSpace(source, space, 1), { kind: 'ambiguous' }, fault);
  }
  fault = undefined;
  await sdk.delete(reply.id);
  const closed = await readLocalBoardSpace(source, space, 1);
  assert.equal(closed.records.get(reply.id)?.deleted, true);
  assert(!('attachments' in closed.records.get(reply.id)!));
});
