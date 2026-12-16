import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  validateLocalDependencyDraft as validate, type LocalDependencyContext, type LocalDependencyDraft, type LocalDependencyResult,
} from '../../src/server/board/dependency-validation.js';
import {
  collectBoardRead, projectBoardSpace, type BoardReadBatch,
} from '../../src/server/board/read-model.js';
import type { BoardSpaceRights } from '../../src/server/access.js';

const a = 'work/a';
const b = 'work/b';
const hidden = 'work/hidden';
const scope = { tenantId: 'tenant', installationId: 'installation', boardId: 'board' };
const identity = { issuer: 'issuer', subject: 'task-owner' };
const source = { name: 'local' };
const binding = { ...scope, source };
const subject = { tenantId: scope.tenantId, installationId: scope.installationId, identity, teamMember: true };
const spaces = [a, b, hidden].map((id) => ({ id, audience: id === hidden ? [] : [identity], approvers: [identity] }));
const config: LocalDependencyContext['config'] = { ...scope, roster: [{ identity, role: 'member' }], spaces };
const rights = new Map<string, BoardSpaceRights>(spaces.map(({ id }) => [id, { ...scope, spaceId: id, actions: ['read'] }]));
const invalid = { kind: 'invalid-draft' };
const unavailable = { kind: 'unavailable' };
const cyclic = { kind: 'cycle-in-observations' };

type Root = readonly [id: string, needs: readonly string[], state?: string, version?: number];
function batch(channel: string, roots: readonly Root[], options: { tombstones?: readonly string[]; reply?: string } = {}): BoardReadBatch {
  const read = collectBoardRead(source, { id: channel, title: `Title for ${channel}` });
  for (const [id, needs, state = 'waiting', version = 1] of roots) {
    const row = { id, rootId: id, channel, thread: `thread:${id}`, replyTo: null, version };
    read.observe(row, 'selection');
    if (options.tombstones?.includes(id)) {
      read.observe({ ...row, deleted: true }, 'detail');
      continue;
    }
    read.observe({ ...row, deleted: false, fields: {
      text: `Task ${id}`, instant: 1000, attachments: [], task: {
        owner: identity.subject, state, needs, actor: 'actor', claimant: null, blockedKind: 'needs_input',
        result: 'Observed result', reason: 'Observed reason',
      },
    } }, 'detail');
    if (options.reply === id) {
      read.observe({ ...row, id: `reply:${id}`, replyTo: null, deleted: false, fields: {
        text: 'Existing reply', instant: 2000, attachments: [],
      } }, 'detail');
    }
  }
  return read.finish();
}

function context(...batches: BoardReadBatch[]): LocalDependencyContext {
  return { binding, config, subject, rightsBySpace: rights, batches };
}

function draft(needs: string[], target = { spaceId: a, rootId: 'T', version: 1 }) {
  return { target, needs };
}

function observed(spaceId: string, rootId: string, state = 'waiting', version = 1) {
  return { spaceId, rootId, version, state };
}

type Checked = Extract<LocalDependencyResult, { kind: 'checked' }>;

function checked(proposal: LocalDependencyDraft, predecessors: Checked['predecessors'] = [], state = 'waiting'): Checked {
  return { kind: 'checked', scope, target: { ...proposal.target, thread: `thread:${proposal.target.rootId}`, state },
    needs: [...proposal.needs], predecessors };
}

// Boundary-fault fixtures, not SDK observations: the reducer produced the baseline row,
// then the fixture corrupts precisely the input the validator must reject.
function faultRow(read: BoardReadBatch, id: string, patch: object, key = id): BoardReadBatch {
  const row = read.records.get(id)!;
  const records = new Map(read.records);
  records.delete(id);
  records.set(key, { ...row, ...patch });
  return { ...read, records };
}

function faultTask(read: BoardReadBatch, id: string, task: object): BoardReadBatch {
  const row = read.records.get(id)!;
  assert.equal(row.deleted, false);
  return faultRow(read, id, { task: { ...row.task, ...task } });
}

const removedGraph = () => [batch(a, [['T', ['A']], ['B', ['A']]], { reply: 'T' }), batch(hidden, [['A', ['T']]])] as const;

void test('V1 replaces old edges, retaining proposal order and observed versions', () => {
  const read = batch(a, [['T', ['A'], 'waiting', 7], ['A', ['T']], ['B', [], 'pending', 8], ['C', [], 'completed', 11]]);
  const before = structuredClone(read);
  const target = { spaceId: a, rootId: 'T', version: 7 };
  const bc = draft(['B', 'C'], target);
  const cb = draft(['C', 'B'], target);
  assert.deepEqual(validate(context(read), bc), checked(bc, [observed(a, 'B', 'pending', 8), observed(a, 'C', 'completed', 11)]));
  assert.deepEqual(validate(context(read), cb), checked(cb, [observed(a, 'C', 'completed', 11), observed(a, 'B', 'pending', 8)]));
  assert.deepEqual(validate(context(read), draft(['B', 'B'], target)), invalid);
  assert.deepEqual(read, before);
  assert.deepEqual(bc, draft(['B', 'C'], { spaceId: a, rootId: 'T', version: 7 }));
});

void test('V2 removal preserves waiting, history and result with denied or absent old prerequisite', () => {
  const [read, denied] = removedGraph();
  const before = structuredClone([read, denied]);
  const beforeProjection = projectBoardSpace(read, 'T');
  const proposal = draft([]);
  assert.deepEqual(validate(context(read, denied), proposal), checked(proposal));
  assert.deepEqual(validate(context(read), proposal), checked(proposal));
  assert.deepEqual(projectBoardSpace(read, 'T'), beforeProjection);
  assert.deepEqual([read, denied], before);

  const row = read.records.get('T')!;
  assert.equal(row.deleted, false);
  const badOldNeeds = faultRow(read, 'T', { task: {
    ...row.task,
    get needs(): never { throw new Error('read discarded target edges'); },
  } });
  assert.deepEqual(validate(context(badOldNeeds, denied), proposal), checked(proposal));
});

void test('V3 resolves complete same-source cross-space observations only with both read grants', () => {
  const reads = context(batch(a, [['T', []], ['C', []]]), batch(b, [['B', ['C'], 'pending', 19]]));
  const proposal = draft(['B']);
  assert.deepEqual(validate(reads, proposal), checked(proposal, [observed(b, 'B', 'pending', 19)]));
  const audienceRemoved = { ...config, spaces: spaces.map((space) => space.id === b ? { ...space, audience: [] } : space) };
  assert.deepEqual(validate({ ...reads, config: audienceRemoved }, proposal), unavailable);
  assert.deepEqual(validate({ ...reads, rightsBySpace: new Map([[a, rights.get(a)!]]) }, proposal), unavailable);
});

void test('V4 detects only reachable cycles, not diamonds or repeated observed edges', () => {
  const proposal = draft(['B']);
  const expected = checked(proposal, [observed(a, 'B')]);
  assert.deepEqual(validate(context(batch(a, [['T', []], ['B', ['C']], ['C', ['D']], ['D', []]])), proposal), expected);
  const diamond: Root[] = [['T', []], ['B', ['C', 'D', 'C']], ['C', ['E']], ['D', ['E']], ['E', []]];
  assert.deepEqual(validate(context(batch(a, diamond)), proposal), expected);
  assert.deepEqual(validate(context(batch(a, [...diamond, ['X', ['Y']], ['Y', ['X']]])), proposal), expected);
  assert.deepEqual(validate(context(batch(a, [['T', ['missing-old']]])), draft(['T'])), cyclic);
  assert.deepEqual(validate(context(batch(a, [['T', []], ['B', ['T']]])), proposal), cyclic);
  assert.deepEqual(validate(context(batch(a, [['T', []], ['D', ['T']]]), batch(b, [['B', ['C']], ['C', ['D']]])), proposal), cyclic);
  assert.deepEqual(validate(context(batch(a, [['T', []], ['B', ['C']], ['C', ['B']]])), proposal), cyclic);
});

void test('V5 requires explicit dense outgoing observations and live selected roots only in the closure', () => {
  const home = batch(a, [['T', []]]);
  const remote = batch(b, [['B', []], ['X', []]], { reply: 'B' });
  const proposal = draft(['B']);
  assert.deepEqual(validate(context(home, faultTask(remote, 'X', { needs: undefined })), proposal), checked(proposal, [observed(b, 'B')]));
  const sparse = new Array<string>(1);
  const inherited = Object.setPrototypeOf(new Array<string>(1), { 0: 'X' });
  for (const needs of [undefined, null, 'X', {}, sparse, inherited, [7], ['']]) {
    assert.deepEqual(validate(context(home, faultTask(remote, 'B', { needs })), proposal), unavailable);
  }
  for (const remoteFault of [
    { ...remote, records: new Map([...remote.records].filter(([id]) => id !== 'B')) },
    { ...remote, selectedRootIds: new Set(['X']) },
    batch(b, [['B', []]], { tombstones: ['B'] }),
    faultRow(remote, 'B', { task: undefined }),
    faultRow(remote, 'B', { task: null }),
    faultRow(remote, 'B', { replyTo: 'X' }),
    faultRow(remote, 'B', { deleted: undefined }),
    faultRow(remote, 'B', { version: Infinity }),
    faultTask(remote, 'B', { owner: '' }),
    faultTask(remote, 'B', { state: 1 }),
  ]) {
    assert.deepEqual(validate(context(home, remoteFault), proposal), unavailable);
  }
  assert.deepEqual(validate(context(home), proposal), unavailable);
  assert.deepEqual(validate(context(home, { ...remote, selectedRootIds: new Set(['B', 'reply:B']) }), draft(['reply:B'])), unavailable);
  assert.deepEqual(validate(context(...removedGraph()), proposal), unavailable);
});

void test('V5 requires outgoing observations on a live transitive predecessor', () => {
  const home = batch(a, [['T', []]]);
  const remote = batch(b, [['B', ['C']], ['C', []]]);
  const proposal = draft(['B']);
  assert.deepEqual(validate(context(home, remote), proposal), checked(proposal, [observed(b, 'B')]));
  assert.deepEqual(validate(context(home, faultTask(remote, 'C', { needs: undefined })), proposal), unavailable);
});

void test('V5/V7 selected task detail still requires the exact root ID', () => {
  const read = batch(a, [['T', []], ['B', []]], { reply: 'B' });
  const proposal = draft(['B']);
  const rootTarget = draft([], { spaceId: a, rootId: 'B', version: 1 });
  const root = read.records.get('B')!;
  assert.equal(root.deleted, false);
  // Boundary fault: make the reply look like selected task detail without changing its root association.
  const selectedReply = {
    ...faultRow(read, 'reply:B', { task: root.task }),
    selectedRootIds: new Set([...read.selectedRootIds, 'reply:B']),
  };
  const reads = context(selectedReply);
  assert.deepEqual(validate(reads, proposal), checked(proposal, [observed(a, 'B')]));
  assert.deepEqual(validate(reads, rootTarget), checked(rootTarget));
  assert.deepEqual(validate(reads, draft(['reply:B'])), unavailable);
  assert.deepEqual(validate(reads, draft([], { ...rootTarget.target, rootId: 'reply:B' })), unavailable);
});

void test('V5 unavailable takes precedence over self and back edges regardless of branch order', () => {
  const reads = context(batch(a, [['T', []], ['B', ['T']], ['C', []]]));
  for (const visible of ['T', 'B']) {
    for (const unresolved of ['missing', 'C']) {
      const graph = unresolved === 'C' ? context(faultTask(reads.batches[0]!, 'C', { needs: undefined })) : reads;
      assert.deepEqual(validate(graph, draft([visible, unresolved])), unavailable);
      assert.deepEqual(validate(graph, draft([unresolved, visible])), unavailable);
    }
  }
  for (const needs of [['T', 'missing'], ['missing', 'T']]) {
    assert.deepEqual(validate(context(batch(a, [['T', []], ['B', needs]])), draft(['B'])), unavailable);
  }
});

void test('V6 binding and all envelopes precede protected observation access', () => {
  const home = batch(a, [['T', []]]);
  const denied = batch(hidden, [['A', []]]);
  const noContent = {
    source,
    space: { id: a, get title(): never { throw new Error('read title'); } },
    get records(): never { throw new Error('read records before envelope validation'); },
    get selectedRootIds(): never { throw new Error('read selection before envelope validation'); },
  } satisfies BoardReadBatch;
  const proposal = draft([]);
  for (const badEnvelope of [
    { ...denied, source: { ...source } }, { ...denied, space: { ...denied.space, id: '' } },
    { ...denied, space: { ...denied.space, id: 'Not/Canonical' } }, { ...denied, space: null }, null,
  ]) {
    assert.deepEqual(validate(context(noContent, badEnvelope as BoardReadBatch), proposal), unavailable);
  }
  assert.deepEqual(validate(context(noContent, home), proposal), unavailable);
  assert.deepEqual(validate(context(noContent, denied, denied), proposal), unavailable);
  for (const patch of [{ tenantId: 'other' }, { installationId: 'other' }, { boardId: 'other' }, { source: 'local' }]) {
    assert.deepEqual(validate({ ...context(noContent), binding: { ...binding, ...patch } as LocalDependencyContext['binding'] }, proposal), unavailable);
  }
  assert.deepEqual(validate({ ...context(noContent), subject: { ...subject, installationId: 'other' } }, proposal), unavailable);
  assert.deepEqual(validate({ ...context(noContent), subject: { ...subject, tenantId: 'other' } }, proposal), unavailable);
});

void test('V6 malformed and conflicting admitted identities fail even outside the closure; denied contents never count', () => {
  const home = batch(a, [['T', []], ['X', []]], { reply: 'X' });
  const remote = batch(b, [['Y', []], ['Z', []]], { reply: 'Y' });
  const proposal = draft([]);
  assert.deepEqual(validate(context(home, remote), proposal), checked(proposal));
  for (const conflict of [
    faultRow(remote, 'Y', {}, 'wrong-key'), faultRow(remote, 'Y', { id: '' }, ''),
    faultRow(remote, 'Y', { channel: a }), faultRow(remote, 'Y', { rootId: '' }),
    faultRow(remote, 'Y', { thread: '' }), faultRow(remote, 'Y', { thread: 'thread:X' }),
    faultRow(remote, 'reply:Y', { rootId: 'X', thread: 'thread:X' }), // same root and thread, different channels
    faultRow(remote, 'reply:Y', { rootId: 'X', thread: 'other-thread' }), // same root, different thread and channel
    faultRow(remote, 'reply:Y', { id: 'reply:X' }, 'reply:X'), // conflicting reply ID with no conflicting root/thread
    { ...remote, records: null } as unknown as BoardReadBatch,
    { ...remote, selectedRootIds: null } as unknown as BoardReadBatch,
  ]) {
    assert.deepEqual(validate(context(home, conflict), proposal), unavailable);
  }
  const denied = batch(hidden, [['X', []]]);
  assert.deepEqual(validate(context(home, denied), proposal), checked(proposal));
  const authorizeHidden = { ...config, spaces: spaces.map((space) => ({ ...space, audience: [identity] })) };
  assert.deepEqual(validate({ ...context(home, denied), config: authorizeHidden }, proposal), unavailable);
  assert.deepEqual(validate(context(home, {
    source, space: { id: hidden, get title(): never { throw new Error('read denied title'); } },
    get records(): never { throw new Error('read denied records'); },
    get selectedRootIds(): never { throw new Error('read denied selection'); },
  }), proposal), checked(proposal));
});

void test('V6 a same-channel reply with a conflicting thread fails outside the closure', () => {
  const read = batch(a, [['T', []], ['X', []]], { reply: 'X' });
  const proposal = draft([]);
  assert.deepEqual(validate(context(read), proposal), checked(proposal));
  assert.deepEqual(validate(context(faultRow(read, 'reply:X', { thread: 'thread:unclaimed' })), proposal), unavailable);
});

void test('V7 malformed drafts fail before observations; syntactically valid unmatched targets are unavailable', () => {
  const proposal = draft([]);
  const { target } = proposal;
  const read = batch(a, [['T', []]], { reply: 'T' });
  const noRead = { ...context(read), get batches(): never { throw new Error('read observation for invalid draft'); } };
  const badTargets = [
    null, [], 'T', {}, { rootId: 'T', version: 1 }, { spaceId: a, version: 1 }, { spaceId: a, rootId: 'T' },
    { ...target, extra: true }, { ...target, spaceId: '' }, { ...target, spaceId: 7 },
    { ...target, rootId: '' }, { ...target, rootId: null },
    ...[-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '1'].map((version) => ({ ...target, version })),
  ];
  for (const malformed of [
    null, [], 1, {}, { target }, { needs: [] }, { ...proposal, extra: true }, { ...proposal, [Symbol()]: true },
    ...badTargets.map((candidate) => ({ ...proposal, target: candidate })),
    ...[null, 'B', {}, new Array<string>(1), [1], [''], ['B', 'B']].map((needs) => ({ ...proposal, needs })),
  ]) {
    assert.deepEqual(validate(noRead, malformed), invalid);
  }
  assert.deepEqual(validate(context(read), proposal), checked(proposal));
  const zero = draft([], { ...target, version: 0 });
  assert.deepEqual(validate(context(batch(a, [['T', [], 'waiting', 0]])), zero), checked(zero));
  for (const candidate of [{ ...target, spaceId: b }, { ...target, rootId: 'T ' }, { ...target, rootId: 'reply:T' }, { ...target, version: 2 }]) {
    assert.deepEqual(validate(context(read), draft([], candidate)), unavailable);
  }
  assert.deepEqual(validate(context(batch(a, [['T', []]], { tombstones: ['T'] })), proposal), unavailable);
  assert.deepEqual(validate(context({ ...read, selectedRootIds: new Set() }), proposal), unavailable);
});

void test('V8 preserves terminal, unfamiliar and pending states without deriving readiness', () => {
  const states = ['pending', 'failed', 'canceled', 'completed', 'unknown-to-Desk'];
  const edges = states.map((_, index) => `edge${index}`);
  for (const state of states) {
    const roots: Root[] = states.map((value, index) => [edges[index]!, [], value, index + 2]);
    const read = batch(a, [['T', ['edge0'], state], ...roots], { reply: 'T' });
    const proposal = draft(edges);
    const before = structuredClone(read);
    const projection = projectBoardSpace(read);
    assert.deepEqual(validate(context(read), proposal), checked(proposal,
      states.map((value, index) => observed(a, edges[index]!, value, index + 2)), state));
    assert.deepEqual(validate(context(read), draft([])), checked(draft([]), [], state));
    assert.deepEqual(read, before);
    assert.deepEqual(projectBoardSpace(read), projection);
  }
});

void test('V9 joins exact local eligibility, roster, audience and Board rights without role shortcuts', () => {
  const read = batch(a, [['T', []]]);
  const initial = context(read);
  const proposal = draft([]);
  assert.deepEqual(validate(initial, proposal), checked(proposal));
  const admin = { ...config, roster: [{ identity, role: 'admin' }] } satisfies typeof config;
  for (const denied of [
    { ...initial, config: { ...config, roster: [] } },
    { ...initial, subject: { ...subject, teamMember: false } },
    { ...initial, subject: { ...subject, identity: { ...identity, issuer: 'wrong' } } },
    { ...initial, subject: { ...subject, identity: { ...identity, subject: 'wrong' } } },
    { ...initial, config: { ...admin, spaces: spaces.map((space) => ({ ...space, audience: [] })) } },
  ]) assert.deepEqual(validate(denied, proposal), unavailable);
  const right = rights.get(a)!;
  const wrongRights: BoardSpaceRights[] = [
    { ...right, boardId: 'wrong' }, { ...right, spaceId: b }, { ...right, installationId: 'wrong' },
    { ...right, tenantId: 'wrong' }, { ...right, actions: ['create'] }, { ...right, actions: ['approve'] },
  ];
  for (const wrong of wrongRights) {
    assert.deepEqual(validate({ ...initial, config: admin, rightsBySpace: new Map([[a, wrong]]) }, proposal), unavailable);
  }
});

void test('V10 checked results expose frozen scalar copies only, not future admission', () => {
  const home = batch(a, [['T', ['old']]]);
  const remote = batch(b, [['B', ['C'], 'pending', 4], ['C', [], 'failed', 9]]);
  const reads = context(home, remote);
  const proposed = draft(['B']);
  const before = structuredClone(reads.batches);
  const baseline = checked(proposed, [observed(b, 'B', 'pending', 4)]);
  const result = validate(reads, proposed);
  assert.deepEqual(result, baseline);
  assert.equal(result.kind, 'checked');
  for (const value of [result, result.scope, result.target, result.needs, result.predecessors, ...result.predecessors]) {
    assert.ok(Object.isFrozen(value));
  }
  assert.deepEqual(proposed, draft(['B']));
  assert.deepEqual(reads.batches, before);
  proposed.target.spaceId = b;
  proposed.target.rootId = 'B';
  proposed.target.version = 4;
  proposed.needs.splice(0, 1, 'C');
  assert.deepEqual(result, baseline);
  assert.deepEqual(validate({ ...reads, binding: { ...binding, source: { ...source } } }, draft(['B'])), unavailable);
  assert.deepEqual(validate({ ...reads, rightsBySpace: new Map([[a, rights.get(a)!]]) }, draft(['B'])), unavailable);
  for (const failure of [validate(reads, null), validate(reads, draft(['missing'])), validate(reads, draft(['T']))]) {
    assert.ok(Object.isFrozen(failure));
  }
});

void test('A deep reachable chain and a proposal larger than the creation limit are checked without truncation', () => {
  const count = 12_000;
  const ids = Array.from({ length: count }, (_, i) => `D${i}`);
  const read = batch(a, [['T', []], ...ids.map((id, i): Root => [id, i + 1 < count ? [ids[i + 1]!] : []])]);
  const proposal = draft(ids.slice(0, 21).reverse());
  assert.deepEqual(validate(context(read), proposal), checked(proposal, proposal.needs.map((id) => observed(a, id))));
});
