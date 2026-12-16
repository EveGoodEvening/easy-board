import assert from 'node:assert/strict';
import { test } from 'node:test';
import { presentFirstRequest, selectRequests, type RequestFilters } from '../../src/domain/setup.js';

const key = 'EV02.local U.setup';
const submission = {
  sourceId: 'registered-source', tenantId: 'tenant', installationId: 'install', boardId: 'board',
  spaceId: 'work/bugs', submissionId: 'original-submission',
};
const expected = { ...submission, rootId: 'first-root' };
const readId = { acquisitionId: 'read-2', sourceRevision: 'revision-7' };
const read = { ...expected, ...readId, state: 'current' } as const;
const binding = { ...expected, ...readId };
const root = { ...binding, sourceStatus: 'claimed' };
const claim = { ...binding, kind: 'current', sourceStatus: 'claimed', claimantId: 'worker', runId: 'run-2' } as const;
const work = { ...binding, claimRunId: 'run-2' };
const confirmed = { expected, attempt: 'confirmed', read } as const;
const ready = { ...confirmed, root, claim, work };

const unavailable = {
  state: 'unavailable', created: 'unknown', claim: 'unknown', work: 'unknown', homeEligible: false,
};
const created = { ...unavailable, state: 'created', created: 'observed' };
const queued = { ...created, state: 'queued' };
const claimed = { ...created, state: 'claimed', claim: 'observed', homeEligible: true };
const working = { ...claimed, work: 'observed' };

for (const sourceStatus of ['waiting', 'ready']) {
  test(`${key} confirmed live ${sourceStatus} root is created and queued, not claimed`, () => {
    assert.deepEqual(presentFirstRequest({ ...confirmed, root: { ...root, sourceStatus } }), queued);
  });
}

test(`${key} exact current claim opens Home without work or a known run`, () => {
  const currentClaim = { ...binding, kind: 'current', sourceStatus: 'claimed', claimantId: 'worker' } as const;
  assert.deepEqual(presentFirstRequest({ ...confirmed, root, claim: currentClaim }), claimed);
  assert.deepEqual(presentFirstRequest({ ...confirmed, root, claim: currentClaim, work }), claimed);
});

test(`${key} independent work on the exact current run advances only work`, () => {
  assert.deepEqual(presentFirstRequest(ready), working);
  assert.deepEqual(presentFirstRequest({ ...ready, expected: submission }), working);
});

test(`${key} work without a claim is not observed and cannot open Home`, () => {
  assert.deepEqual(presentFirstRequest({ ...confirmed, work }), unavailable);
  assert.deepEqual(presentFirstRequest({ ...confirmed, root, work }), created);
});

test(`${key} claim without a live root never opens Home`, () => {
  assert.deepEqual(presentFirstRequest({ ...confirmed, claim }), { ...unavailable, claim: 'observed' });
  assert.deepEqual(presentFirstRequest({ ...confirmed, expected: submission, claim }), unavailable);
});

test(`${key} a reload can observe a separately verified first claim but cannot infer current work from it`, () => {
  const completed = { ...root, sourceStatus: 'completed' };
  const firstClaim = { ...binding, kind: 'verified-first', claimantId: 'worker' } as const;
  assert.deepEqual(presentFirstRequest({ ...confirmed, root: completed, claim: firstClaim, work }), claimed);
  assert.deepEqual(presentFirstRequest({ ...confirmed, root: completed, work }), created);
});

const bindingFields = [
  'sourceId', 'tenantId', 'installationId', 'boardId', 'spaceId', 'submissionId', 'rootId',
  'acquisitionId', 'sourceRevision',
] as const;
for (const field of bindingFields) {
  test(`${key} a root with only ${field} mismatched cannot establish Created or Home`, () => {
    assert.deepEqual(presentFirstRequest({ ...ready, root: { ...root, [field]: 'other' } }), {
      ...unavailable, claim: 'observed', work: 'observed',
    });
  });
  test(`${key} a claim with only ${field} mismatched cannot establish claim, work or Home`, () => {
    assert.deepEqual(presentFirstRequest({ ...ready, claim: { ...claim, [field]: 'other' } }), created);
  });
  test(`${key} work with only ${field} mismatched adds no work and leaves a valid handoff intact`, () => {
    assert.deepEqual(presentFirstRequest({ ...ready, work: { ...work, [field]: 'other' } }), claimed);
  });
}

test(`${key} an independently verified root cannot be paired with a competing root when initially unknown`, () => {
  assert.deepEqual(presentFirstRequest({
    ...ready, expected: submission, claim: { ...claim, rootId: 'competing-root' },
  }), created);
  assert.deepEqual(presentFirstRequest({
    ...ready, expected: submission, work: { ...work, rootId: 'competing-root' },
  }), claimed);
});

test(`${key} conflicting current state for the exact root suppresses claim and Home`, () => {
  assert.deepEqual(presentFirstRequest({ ...ready, root: { ...root, sourceStatus: 'ready' } }), {
    ...created, state: 'conflicted',
  });
});

for (const claimantId of [null, '', '   ']) {
  test(`${key} claimed state with claimant ${JSON.stringify(claimantId)} is not a positive claim`, () => {
    assert.deepEqual(presentFirstRequest({ ...ready, claim: { ...claim, claimantId } }), created);
  });
}

for (const sourceStatus of ['blocked', 'completed', 'failed', 'canceled']) {
  test(`${key} ${sourceStatus} with an identified actor is not a current claim`, () => {
    assert.deepEqual(presentFirstRequest({
      ...ready, root: { ...root, sourceStatus }, claim: { ...claim, sourceStatus },
    }), created);
  });
}

test(`${key} reclaim by the same actor does not carry work forward from an old run`, () => {
  assert.deepEqual(presentFirstRequest({ ...ready, work: { ...work, claimRunId: 'run-1' } }), claimed);
});

for (const field of ['sourceId', 'tenantId', 'installationId', 'boardId', 'spaceId', 'submissionId', 'rootId'] as const) {
  test(`${key} current read with only ${field} mismatched suppresses exact evidence and Home`, () => {
    assert.deepEqual(presentFirstRequest(ready), working);
    assert.deepEqual(presentFirstRequest({ ...ready, read: { ...read, [field]: 'other' } }), unavailable);
  });
  test(`${key} current read and matching facts with only ${field} differing from expected cannot establish milestones or Home`, () => {
    const mismatch = { [field]: 'other' };
    assert.deepEqual(presentFirstRequest(ready), working);
    assert.deepEqual(presentFirstRequest({
      ...ready,
      read: { ...read, ...mismatch },
      root: { ...root, ...mismatch },
      claim: { ...claim, ...mismatch },
      work: { ...work, ...mismatch },
    }), unavailable);
  });
}

const readWithoutRoot = { ...submission, ...readId, state: 'current' } as const;
const discovered = { ...ready, expected: submission, read: readWithoutRoot };

test(`${key} with no expected root, a live root can bind only within the current read target`, () => {
  const discovering = { ...ready, expected: submission };
  assert.deepEqual(presentFirstRequest(discovering), working);
  assert.deepEqual(presentFirstRequest(discovered), working);
  assert.deepEqual(presentFirstRequest({
    ...discovering, read: { ...read, rootId: 'other-root' },
  }), unavailable);
  assert.deepEqual(presentFirstRequest({ ...confirmed, expected: submission, claim, work }), unavailable);
});

test(`${key} a discovered live root cannot be paired with a competing claim`, () => {
  assert.deepEqual(presentFirstRequest({
    ...discovered, claim: { ...claim, rootId: 'competing-root' },
  }), created);
});

test(`${key} a discovered live root cannot be paired with competing work on the same run`, () => {
  assert.deepEqual(presentFirstRequest({
    ...discovered, work: { ...work, rootId: 'competing-root' },
  }), claimed);
});

test(`${key} a pinned expected root requires its ID in the current read`, () => {
  assert.deepEqual(presentFirstRequest({ ...ready, read: readWithoutRoot }), unavailable);
});

for (const state of ['stale', 'rebuilding', 'conflicted', 'unavailable', 'revoked'] as const) {
  test(`${key} ${state} read suppresses otherwise exact positive evidence and handoff`, () => {
    assert.deepEqual(presentFirstRequest({ ...ready, read: { state } }), { ...unavailable, state });
  });
}

test(`${key} a confirmed send or posted receipt alone does not prove a live root`, () => {
  const posted = { ...confirmed, receipt: { rootId: expected.rootId, title: 'Same title' } };
  assert.deepEqual(presentFirstRequest(posted), unavailable);
  assert.deepEqual(presentFirstRequest({ expected, attempt: 'confirmed', root, claim, work }), unavailable);
});

test(`${key} a live scenario example with matching copy is not the first submission`, () => {
  const example = { ...root, title: 'Same title', submissionId: 'scenario-example' };
  assert.deepEqual(presentFirstRequest({ ...confirmed, root: example }), unavailable);
  assert.deepEqual(presentFirstRequest({ ...confirmed, root: { ...example, submissionId: expected.submissionId } }), created);
});

for (const attempt of ['draft', 'uncertain', 'no-write'] as const) {
  test(`${key} ${attempt} is distinct and does not become a confirmed attempt from stray facts`, () => {
    assert.deepEqual(presentFirstRequest({ expected, attempt }), { ...unavailable, state: attempt });
    assert.deepEqual(presentFirstRequest({ ...ready, attempt }), { ...unavailable, state: attempt });
  });
}

test(`${key} role, progress prose, byline, labels, presence and timer are not claim or work`, () => {
  const description = {
    role: 'progress', text: 'Work started', byline: 'worker', owner: 'worker', labels: ['work'],
    expectedAssistant: 'worker', presence: 'online', elapsedMs: 100_000, resultId: 'unassociated',
  };
  assert.deepEqual(presentFirstRequest({ ...confirmed, root: { ...root, ...description } }), created);
  const describedClaim = { ...confirmed, root, claim, ...description };
  assert.deepEqual(presentFirstRequest(describedClaim), claimed);
});

test(`${key} back, skip and elapsed time do not advance the normal handoff`, () => {
  const waiting = { ...confirmed, root: { ...root, sourceStatus: 'waiting' } };
  for (const action of ['back', 'skip']) {
    const navigation = { ...waiting, action, elapsedMs: 100_000 };
    assert.deepEqual(presentFirstRequest(navigation), queued);
  }
  assert.deepEqual(presentFirstRequest(ready), working);
});

const space = { id: 'work/bugs', title: 'Same title' };
const assistant = { id: 'worker', name: 'Same assistant' };
const viewer = { issuer: 'issuer', subject: 'subject', name: 'Same viewer' };
const creator = { issuer: 'issuer', subject: 'subject' };
const base = { space, assistant, creator, sourceStatus: 'claimed' };
const presentation = { byline: viewer.name, owner: viewer.subject, labels: [viewer.name] };
const rows = Object.freeze([
  { space, assistant, sourceStatus: 'claimed', ...presentation, id: 'spoofed-unknown' },
  { ...base, id: 'wrong-space', space: { ...space, id: 'work/bugs/mobile' } },
  { ...base, ...presentation, id: 'verified-spoof-twin' },
  { ...base, id: 'wrong-issuer', creator: { ...creator, issuer: 'other' } },
  { ...base, id: 'wrong-assistant', assistant: { ...assistant, id: 'worker-other' } },
  { ...base, id: 'wrong-subject', creator: { ...creator, subject: 'other' } },
  { ...base, id: 'wrong-state', sourceStatus: 'ready' },
  { space, creator, sourceStatus: 'claimed', id: 'unmapped' },
  { ...base, id: 'completed', sourceStatus: 'completed' },
]);

const rowIds = (result: readonly { id: string }[]) => result.map(({ id }) => id);

test(`${key} four exact predicates intersect and each toggle only restores its isolated near misses`, () => {
  const selected = { spaceId: space.id, assistantId: assistant.id, state: 'claimed', mine: true } as const;
  const { spaceId, assistantId, state, mine } = selected;
  const cases = [
    [selected, ['verified-spoof-twin']],
    [{ assistantId, state, mine }, ['wrong-space', 'verified-spoof-twin']],
    [{ spaceId, state, mine }, ['verified-spoof-twin', 'wrong-assistant', 'unmapped']],
    [{ spaceId, assistantId, mine }, ['verified-spoof-twin', 'wrong-state', 'completed']],
    [{ spaceId, assistantId, state, mine: false }, ['spoofed-unknown', 'verified-spoof-twin', 'wrong-issuer', 'wrong-subject']],
    [{}, ['spoofed-unknown', 'wrong-space', 'verified-spoof-twin', 'wrong-issuer', 'wrong-assistant', 'wrong-subject', 'wrong-state', 'unmapped', 'completed']],
  ] as const satisfies readonly (readonly [RequestFilters, readonly string[]])[];
  for (const [filters, ids] of cases) {
    const result = selectRequests(rows, viewer, filters);
    assert.deepEqual(rowIds(result), ids);
    for (const row of result) assert.equal(row, rows.find(({ id }) => id === row.id));
  }
});

test(`${key} open and unknown partition raw states without using I0 labels or case folding`, () => {
  const states = [
    { id: 'failed', sourceStatus: 'failed' },
    { id: 'blocked', sourceStatus: 'blocked' },
    { id: 'capitalized', sourceStatus: 'Claimed' },
    { id: 'completed', sourceStatus: 'completed' },
    { id: 'ready', sourceStatus: 'ready' },
    { id: 'lane-copy', sourceStatus: '进行中' },
    { id: 'claimed', sourceStatus: 'claimed' },
    { id: 'canceled', sourceStatus: 'canceled' },
    { id: 'waiting', sourceStatus: 'waiting' },
    { id: 'padded', sourceStatus: 'claimed ' },
    { id: 'future', sourceStatus: 'future-state' },
  ].map((row) => ({ ...row, space }));
  assert.deepEqual(rowIds(selectRequests(states, viewer)), [
    'failed', 'blocked', 'capitalized', 'completed', 'ready', 'lane-copy', 'claimed', 'canceled', 'waiting', 'padded', 'future',
  ]);
  assert.deepEqual(rowIds(selectRequests(states, viewer, { state: 'open' })), ['blocked', 'ready', 'claimed', 'waiting']);
  assert.deepEqual(rowIds(selectRequests(states, viewer, { state: 'unknown' })), ['capitalized', 'lane-copy', 'padded', 'future']);
  for (const state of ['waiting', 'ready', 'claimed', 'blocked', 'completed', 'failed', 'canceled'] as const) {
    assert.deepEqual(rowIds(selectRequests(states, viewer, { state })), [state]);
  }
});

test(`${key} a different canonical viewer gets their own exact mine set`, () => {
  assert.deepEqual(rowIds(selectRequests(rows, { ...viewer, issuer: 'other' }, { mine: true })), ['wrong-issuer']);
  assert.deepEqual(rowIds(selectRequests(rows, { ...viewer, subject: 'other' }, { mine: true })), ['wrong-subject']);
});

test(`${key} a ready empty batch or unmatched exact filter yields no rows`, () => {
  assert.deepEqual(selectRequests([], viewer, { mine: true }), []);
  assert.deepEqual(selectRequests(rows, viewer, { assistantId: 'work' }), []);
  assert.deepEqual(selectRequests(rows, viewer, { spaceId: space.title }), []);
});
