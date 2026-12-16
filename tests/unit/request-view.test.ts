import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupRequests, presentRequest, type RequestSnapshot, type TimelineEntry } from '../../src/domain/request-view.js';
import { detailPage } from '../../src/server/desk-html.js';

const bugs = { id: 'work', title: '修 bug' };
const webBugs = { id: 'work/web', title: '修 bug' };

function request(id: string, sourceStatus: string, observations: Partial<RequestSnapshot> = {}): RequestSnapshot {
  return { id, title: id, space: bugs, sourceStatus, entries: [], ...observations };
}

function entry(id: string, kind: TimelineEntry['kind'], instant: number, text = id): TimelineEntry {
  return { id, kind, instant, text };
}

function ids(records: readonly { id: string }[]) {
  return records.map(({ id }) => id);
}

test('classifies visible requests into four ordered lanes and keeps unsupported statuses visible', () => {
  const requests = [
    request('started', 'claimed'),
    request('prerequisite', 'waiting'),
    request('approval', 'blocked', { blockKind: 'approval' }),
    request('new', 'ready'),
    request('other-status', 'future-status'),
    request('question', 'blocked', { blockKind: 'question' }),
    request('done', 'completed'),
    request('other-block', 'blocked', { blockKind: 'future-kind' }),
    request('no-kind', 'blocked', { entries: [entry('reply', 'reply', 3, '请批准这次更改')] }),
    request('failure', 'failed'),
    request('canceled', 'canceled'),
  ];
  const board = groupRequests({ requests, freshness: 'loaded', presence: 'online' });

  assert.deepEqual(board.lanes.map(({ label, count, cards }) => [label, count, ids(cards)]), [
    ['待接单', 2, ['prerequisite', 'new']],
    ['进行中', 1, ['started']],
    ['等人', 4, ['approval', 'question', 'other-block', 'no-kind']],
    ['已结束', 3, ['done', 'failure', 'canceled']],
  ]);
  assert.deepEqual(board.lanes.flatMap(({ cards }) => cards.map(({ status }) => status.label)), [
    '排队中', '待接单', '进行中', '等你批准', '等你回答', '等你处理', '等你处理',
    '已完成', '没做成', '已取消',
  ]);
  assert.equal(board.inbox.count, 4);
  assert.equal(board.isInboxEmpty, false);
  assert.deepEqual(board.inbox.cards.map(({ id, status, sourceStatus }) => [
    id, status.lane === 'blocked' ? status.blockReason : undefined, sourceStatus,
  ]), [
    ['approval', 'approval', 'blocked'],
    ['question', 'question', 'blocked'],
    ['other-block', 'unknown', 'blocked'],
    ['no-kind', 'unknown', 'blocked'],
  ]);
  assert.deepEqual(board.unclassified.map(({ id, status, sourceStatus }) => [id, status.lane, sourceStatus]), [
    ['other-status', null, 'future-status'],
  ]);
  const [unsupported] = board.unclassified;
  assert.ok(unsupported?.status.label);
  assert.notEqual(unsupported.status.label, unsupported.sourceStatus);
  assert.notEqual(unsupported.status.label, '待接单');
  assert.equal(board.total, 11);
  assert.equal(board.total, board.lanes.reduce((sum, lane) => sum + lane.count, 0) + board.unclassified.length);
});

test('scopes lane, inbox, and unclassified counts by exact space ID, not title or prefix', () => {
  const observation = {
    freshness: 'loaded', presence: 'unknown',
    requests: [
      request('root-started', 'claimed'),
      request('child-blocked', 'blocked', { space: webBugs }),
      request('child-unknown', 'future-status', { space: webBugs }),
    ],
  } as const;
  const all = groupRequests(observation);
  const root = groupRequests(observation, bugs.id);
  const child = groupRequests(observation, webBugs.id);
  const empty = groupRequests(observation, 'work/empty');

  assert.equal(all.total, 3);
  assert.equal(all.isBoardEmpty, false);
  assert.equal(root.total, 1);
  assert.deepEqual(root.lanes.flatMap(({ cards }) => ids(cards)), ['root-started']);
  assert.equal(root.inbox.count, 0);
  assert.equal(root.isInboxEmpty, true);
  assert.equal(root.isBoardEmpty, false);
  assert.equal(root.unclassified.length, 0);
  assert.equal(child.total, 2);
  assert.deepEqual(ids(child.inbox.cards), ['child-blocked']);
  assert.deepEqual(ids(child.unclassified), ['child-unknown']);
  assert.equal(empty.total, 0);
  assert.equal(empty.isBoardEmpty, true);
  assert.equal(empty.isInboxEmpty, true);

  const onlyUnsupported = groupRequests({ ...observation, requests: [request('future', 'future-status')] });
  assert.equal(onlyUnsupported.isBoardEmpty, false);
  assert.equal(onlyUnsupported.isInboxEmpty, true);
});

test('separates loading and stale snapshots from loaded emptiness and observed assistant absence', () => {
  const states = [
    ['loading', 'unknown', false],
    ['stale', 'stale', false],
    ['loaded', 'online', true],
  ] as const;
  for (const [freshness, presence, isEmpty] of states) {
    const board = groupRequests({ requests: [], freshness, presence });
    assert.equal(board.freshness, freshness);
    assert.equal(board.presence, presence);
    assert.equal(board.isBoardEmpty, isEmpty);
    assert.equal(board.isInboxEmpty, isEmpty);
    assert.equal(board.warnNoOnlineAssistants, false);
  }

  const requests = [request('in-progress', 'claimed')];
  const stale = groupRequests({ requests, freshness: 'stale', presence: 'stale' });
  const absent = groupRequests({ requests, freshness: 'loaded', presence: 'none-online' });
  assert.equal(stale.warnNoOnlineAssistants, false);
  assert.equal(stale.isInboxEmpty, false);
  assert.equal(absent.warnNoOnlineAssistants, true);
  assert.equal(absent.isInboxEmpty, true);
  for (const board of [stale, absent]) {
    assert.equal(board.total, 1);
    assert.deepEqual(board.lanes.map(({ cards }) => cards.map(({ id, sourceStatus }) => [id, sourceStatus])), [
      [], [['in-progress', 'claimed']], [], [],
    ]);
  }
});

test('orders immutable history by instant, sequence, and stable ID; only progress updates the card', () => {
  const shuffled = [
    entry('note-last', 'work-note', 8),
    entry('later-plan', 'plan', 4),
    { ...entry('a-progress-later', 'progress', 2), sequence: 20 },
    entry('result', 'result', 7),
    entry('a-reply', 'reply', 2),
    entry('note-first', 'work-note', 3),
    entry('requirement', 'requirement', 1),
    { ...entry('z-progress-earlier', 'progress', 2), sequence: 10 },
    entry('z-reply', 'reply', 2),
    entry('later-reply', 'reply', 6, 'Preferred assistant: reviewer'),
  ].map((item) => Object.freeze(item));
  const assistant = Object.freeze({ id: 'actual-assistant', name: 'fixer' });
  const expectedTimeline = [
    'requirement', 'z-progress-earlier', 'a-progress-later', 'a-reply', 'z-reply', 'later-plan', 'later-reply', 'result',
  ];
  for (const entries of [Object.freeze(shuffled), Object.freeze(shuffled.toReversed())]) {
    const original = ids(entries);
    const snapshot = Object.freeze(request('work', 'completed', { entries, currentResultId: 'result', assistant }));
    const detail = presentRequest(snapshot);
    assert.deepEqual(ids(detail.timeline), expectedTimeline);
    assert.deepEqual(ids(detail.workNotes.entries), ['note-first', 'note-last']);
    assert.equal(detail.workNotes.count, 2);
    assert.equal(detail.workNotes.initiallyCollapsed, true);
    assert.equal(detail.pinnedResult?.id, 'result');
    assert.strictEqual(detail.pinnedResult, detail.timeline.find(({ id }) => id === 'result'));
    assert.deepEqual(detail.card.assistant, assistant);
    assert.equal(detail.card.latestProgress?.id, 'a-progress-later');

    const board = groupRequests({ requests: [snapshot], freshness: 'loaded', presence: 'online' });
    const card = board.lanes.find(({ label }) => label === '已结束')?.cards[0];
    assert.deepEqual(card?.assistant, assistant);
    assert.equal(card?.latestProgress?.id, 'a-progress-later');
    assert.deepEqual(ids(snapshot.entries), original);
  }

  const noAttribution = presentRequest(request('unattributed', 'claimed', {
    entries: [entry('z-progress', 'progress', 1, 'reviewer: started'), entry('a-progress', 'progress', 1)],
  }));
  assert.equal(noAttribution.card.assistant, undefined);
  assert.equal(noAttribution.card.latestProgress?.id, 'z-progress');
});

test('pins only an explicit current completed result and keeps failure and cancellation reasons separate', () => {
  const entries = [
    entry('selected', 'result', 1),
    entry('not-selected', 'result', 2),
    entry('reply', 'reply', 3, 'Failure: missing credentials'),
  ];
  const completed = presentRequest(request('done', 'completed', { entries, currentResultId: 'selected' }));
  assert.equal(completed.pinnedResult?.id, 'selected');
  assert.deepEqual(ids(completed.timeline), ['selected', 'not-selected', 'reply']);

  const missing = presentRequest(request('no-result', 'completed'));
  assert.equal(missing.card.status.label, '已完成');
  assert.equal(missing.pinnedResult, undefined);
  const historical = presentRequest(request('ambiguous', 'completed', { entries }));
  assert.equal(historical.pinnedResult, undefined);
  const mismatched = presentRequest(request('not-a-result', 'completed', { entries, currentResultId: 'reply' }));
  assert.equal(mismatched.pinnedResult, undefined);

  const failed = presentRequest(request('failed', 'failed', {
    entries, currentResultId: 'selected', failureReason: 'Build timed out', cancellationReason: 'Not a cancellation',
  }));
  assert.equal(failed.failureReason, 'Build timed out');
  assert.equal(failed.cancellationReason, undefined);
  assert.equal(failed.pinnedResult, undefined);
  assert.deepEqual(ids(failed.timeline), ['selected', 'not-selected', 'reply']);
  const unknownFailure = presentRequest(request('unknown-failure', 'failed', { entries }));
  assert.equal(unknownFailure.card.status.label, '没做成');
  assert.equal(unknownFailure.failureReason, undefined);

  const canceled = presentRequest(request('canceled', 'canceled', {
    entries, currentResultId: 'selected', failureReason: 'Old failure', cancellationReason: '工作已移交',
  }));
  assert.equal(canceled.card.status.label, '已取消');
  assert.equal(canceled.failureReason, undefined);
  assert.equal(canceled.cancellationReason, '工作已移交');
  assert.equal(canceled.pinnedResult, undefined);
  assert.deepEqual(ids(canceled.timeline), ['selected', 'not-selected', 'reply']);
});

test('shows an unknown cancellation reason without inventing progress from ordinary replies', () => {
  const snapshot = request('canceled', 'canceled', {
    failureReason: '旧失败原因',
    entries: [entry('reply', 'reply', 3, '我已经说明原因')],
  });
  for (const input of [snapshot, { ...snapshot, cancellationReason: ' \t\n' }]) {
    const { body } = detailPage([bugs], presentRequest(input), {
      currentClaim: 'absent', result: '旧结果说明', blockedReason: '旧等待原因', dependencies: [],
    });
    assert.match(body, /<h2 id="cancellation-heading">取消原因<\/h2><p class="copy">没有记录取消原因。<\/p>/);
    assert.doesNotMatch(body, /最近记录的进度|旧失败原因|旧结果说明|旧等待原因|<h2>没做成<\/h2>/);
    assert.match(body, /<strong>回复<\/strong>.*\s*<p class="copy">我已经说明原因<\/p>/);
  }
});

test('only waiting requests get an observed dependency hint; otherwise waiting stays generic', () => {
  const dependency = { id: 'upgrade-sdk', title: '升级支付 SDK' };
  const waiting = presentRequest(request('waiting', 'waiting', { dependency }));
  assert.equal(waiting.card.status.label, '排队中');
  assert.deepEqual(waiting.card.dependency, dependency);

  const generic = presentRequest(request('generic', 'waiting'));
  assert.equal(generic.card.status.label, '排队中');
  assert.equal(generic.card.dependency, undefined);

  const ready = presentRequest(request('ready', 'ready', { dependency }));
  assert.equal(ready.card.status.label, '待接单');
  assert.equal(ready.card.dependency, undefined);
});
