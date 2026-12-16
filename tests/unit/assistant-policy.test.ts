import assert from 'node:assert/strict';
import { test } from 'node:test';
import { presentLocalOwnAgentGuide } from '../../src/domain/agent-local.js';
import { presentRequest } from '../../src/domain/request-view.js';
import { evaluateAssistantChange, evaluateAssistantWork, presentAssistantPolicy,
  type AssistantChange, type AssistantEvidence, type AssistantWork } from '../../src/server/assistant-policy.js';
import { projectBoardSpace, type BoardReadBatch, type BoardTaskFacts } from '../../src/server/board/read-model.js';

const now = 120;
const window = { observedAt: 115, validUntil: 150 };
const installation = { tenantId: 'team', installationId: 'install' };
const identity = { issuer: 'https://login.example', subject: 'human/a' };
const stranger = { ...identity, subject: 'human/b' };
const subject = { ...installation, identity };
const location = { ...installation, boardId: 'board', realm: 'local/test', source: {} };
const owner = { realm: location.realm, namespace: 'assistant-ownership', id: 'assistant-owner/a' };
const runtime = { realm: location.realm, namespace: 'worker', id: 'worker-principal/a' };
const assistant = { ...location, id: 'assistant/a', incarnation: 'first', owner, runtime };
const boardPublication = { mode: 'local', source: location.source, revision: {}, generation: 10 };
const pairA = { spaceId: 'work/a', repository: { namespace: 'repos', id: 'repo/a' } };
const pairB = { spaceId: 'work/b', repository: { namespace: 'repos', id: 'repo/b' } };
const pairs = [pairA, pairB];
const readyRoot = { rootId: '104', thread: 'thread-104' };
const claimRoot = { rootId: '101', thread: 'thread-101', version: 11 };
const taskOwner = { realm: location.realm, namespace: 'board-owner', id: 'task-owner/a' };
const actor = 'runtime/a';
const operations = ['rename', 'set-scope', 'pause', 'remove'] as const;
const eligibility = 'eligible';
const denial = 'ineligible';

type Pair = typeof pairA;
type Policy = AssistantEvidence['policies'][number];
type Fixture = ReturnType<typeof fixtures>;

function board(pair: Pair, { claimant = actor, rootId = claimRoot.rootId } = {}) {
  const channel = pair.spaceId;
  const base = { owner: taskOwner.id, actor: 'task-actor/a', claimant: null, blockedKind: null,
    result: null, reason: null, needs: [] } satisfies Omit<BoardTaskFacts, 'state'>;
  function root(id: string, version: number, text: string, task: BoardTaskFacts) {
    return { id, rootId: id, version, thread: `thread-${id}`, channel, text, task,
      deleted: false, replyTo: null, instant: 1, attachments: [] } as const;
  }
  const claimed = root(rootId, claimRoot.version, 'Claimed request', { ...base, state: 'claimed', claimant });
  const waiting = root('102', 12, 'Waiting request', { ...base, state: 'waiting', needs: [rootId] });
  const settled = root('103', 13, 'Settled request', { ...base, state: 'completed', result: 'settled outcome' });
  const ready = root('104', 14, 'Ready request', { ...base, state: 'ready' });
  const followUp = { id: '105', rootId: '103', version: 15, thread: 'thread-103', channel,
    text: 'ordinary follow-up', deleted: false, replyTo: '103', instant: 2, attachments: [] } as const;
  const batch: BoardReadBatch = { source: location.source, space: { id: channel, title: channel },
    selectedRootIds: new Set([rootId, '102', '103', '104']),
    records: new Map([claimed, waiting, settled, ready, followUp].map((record) => [record.id, record])) };
  return { batch, ready };
}

// Each call supplies independent observations, not edits to a previous publication/sample.
function fixtures(options: { lifecycle?: Policy['lifecycle']; name?: string; revision?: string; pair?: Pair;
  requested?: readonly Pair[]; effective?: readonly Pair[]; batch?: BoardReadBatch } = {}) {
  const { lifecycle = 'active', name = 'Assistant A', revision = 'policy-1', pair = pairA, requested = pairs,
    effective: effectivePairs = pairs } = options;
  const built = board(pair);
  const { ready } = built;
  const batch = options.batch ?? built.batch;
  const bound = { ...window, assistant, policyRevision: revision };
  const viewerBound = { ...bound, subject: identity };
  const policy = { ...bound, name, lifecycle, pairs: requested };
  const effective = { ...bound, authority: {}, pairs: effectivePairs };
  const credential = { ...effective, boundary: 'externally-enforced', manage: false, rawDesk: false } as const;
  const target = { ...boardPublication, actor, fullScope: {} };
  const publication = { ...bound, target, requested, effective };
  const sample = { ...target, state: 'online', observedAt: 118, validUntil: 128 } as const;
  const presence = { target, disclosure: { target, current: [sample] } };
  const workAdmission = { ...viewerBound, publication: boardPublication, spaceId: pair.spaceId, batch, expectedRoot: readyRoot };
  const intake = { ...bound, pair, taskOwner };
  const humanControl = { ...viewerBound, relation: 'owner' } as const;
  const control = operations.map((operation) => ({ ...viewerBound, operation, allowed: true, ceiling: pairs }));
  const claim = { ...viewerBound, publication: boardPublication, spaceId: pair.spaceId, batch, target, expectedRoot: claimRoot };
  const disclosure = { ...viewerBound, fields: ['name', 'lifecycle', 'owner', 'principal', 'profile', 'requestedScope',
    'observedScope', 'presence', 'currentRequest', 'history', 'health'], profile: 'profile-elsewhere',
  pairs, repositories: pairs.map((p) => p.repository) } as const;
  const { boardId } = location;
  const evidence: AssistantEvidence = {
    subject, team: { ...subject, ...window, teamMember: true },
    config: { ...installation, boardId, roster: [{ identity, role: 'admin' }],
      spaces: pairs.map(({ spaceId: id }) => ({ id, audience: [identity], approvers: [identity] })) },
    mapping: { ...location, ...window, publication: boardPublication, taskOwnerNamespace: taskOwner.namespace },
    association: { ...window, assistant }, rights: pairs.map(({ spaceId }) => ({ ...installation, ...window, boardId, spaceId, actions: ['read', 'approve'] })),
    policies: [policy], controlCondition: 'available', humanControl, control,
    repositoryTargets: pairs.map((pair) => ({ ...viewerBound, pair })), effective, credential, workAdmission, intake,
    presenceCondition: 'available', publication, presence, disclosure, claims: [claim], history: [],
  };
  const expected = { id: assistant.id, incarnation: assistant.incarnation, policyRevision: revision };
  const work: AssistantWork = { ...expected, realm: location.realm, source: location.source, pair, rootId: '104', version: 14 };
  return { evidence, policy, bound, viewerBound, expected, effective, credential, presence, sample, publication,
    workAdmission, intake, disclosure, control, humanControl, claim, work, ready };
}

function scope(f: Fixture, pairs: readonly Pair[] = [pairA]): AssistantChange {
  return { ...f.expected, operation: 'set-scope', pairs };
}

function show(e: AssistantEvidence, at = now) {
  const view = presentAssistantPolicy(e, at);
  assert.equal(view.kind, 'admitted');
  return view;
}

function recordAt(f: Fixture, record: BoardReadBatch['records'] extends ReadonlyMap<string, infer R> ? R : never) {
  return { ...f.workAdmission, batch: { ...f.workAdmission.batch, records: new Map(f.workAdmission.batch.records).set('104', record) } };
}

function retained(f: Fixture, observation = 100, confirmation = observation, resolution: number | null = 112) {
  const { target } = f.publication;
  const offline = [...new Set([observation, confirmation])].map((observedAt) => ({ ...target, state: 'offline' as const,
    observedAt, validUntil: observedAt === 112 ? 118 : observedAt + 10 }));
  const incident = { offline, ...(resolution === null ? {} : { resolution: { generation: target.generation, admittedAt: resolution + 1,
    observations: [{ ...target, state: 'online' as const, observedAt: resolution, validUntil: resolution + 10 }] } }) };
  return { ...f.viewerBound, original: f.publication, pairs: [pairA], incidents: [incident] };
}

function assertClaim(view: ReturnType<typeof show>, spaceId = pairA.spaceId, rootId = claimRoot.rootId) {
  const { currentRequest } = view;
  assert.equal(currentRequest.kind, 'observed');
  assert.deepEqual([currentRequest.spaceId, currentRequest.rootId], [spaceId, rootId]);
}

function assertIncident(incident: NonNullable<ReturnType<typeof show>['incidents']>[number][number] | undefined,
  onset: readonly [number, number], last: readonly [number, number], resolution: number | null, until?: number) {
  assert.ok(incident);
  assert.deepEqual([incident.onset.observedAt, incident.onset.validUntil], onset);
  assert.deepEqual([incident.lastConfirmed.observedAt, incident.lastConfirmed.validUntil], last);
  assert.deepEqual([incident.state, incident.resolution?.observedAt ?? null],
    [resolution === null ? 'unresolved' : 'resolved', resolution]);
  if (resolution === null) assert.equal(incident.resolution, null);
  if (until !== undefined) assert.equal(incident.resolution?.validUntil, until);
}

test('[I7a.policy] [EV16.policy] [EV18.runtime-policy] AP01 - requested scope is not effective scope', () => {
  const f = fixtures({ requested: [pairA] });
  assert.equal(evaluateAssistantChange(f.evidence, scope(f), now), eligibility);
  assert.equal(evaluateAssistantWork({ ...f.evidence, effective: undefined }, f.work, now), denial);
  assert.equal(evaluateAssistantWork(f.evidence, f.work, now), eligibility);
  const b = fixtures({ requested: [pairA], pair: pairB });
  assert.equal(evaluateAssistantWork(b.evidence, b.work, now), denial);
  assert.equal(evaluateAssistantWork({ ...f.evidence, credential: { ...f.credential, pairs: [pairA] } }, f.work, now), denial);
  const desiredOnly = fixtures({ effective: [pairB] });
  assert.equal(evaluateAssistantWork(desiredOnly.evidence, desiredOnly.work, now), denial);
  assert.deepEqual(show(f.evidence).observedScope, { kind: 'partial', pairs });
});

test('[I7a.policy] [EV16.policy] [EV18.runtime-policy] AP02 - finite pairs and independent repository targets', () => {
  const f = fixtures();
  const { evidence: e, work } = f;
  assert.equal(evaluateAssistantChange(e, scope(f, pairs), now), eligibility);
  assert.equal(evaluateAssistantWork(e, work, now), eligibility);
  const crossed = { ...pairA, repository: pairB.repository };
  for (const invalid of [crossed, { ...pairA, spaceId: 'work/a/sibling' }, { ...pairA, spaceId: 'work/*' },
    { ...pairA, repository: { ...pairA.repository, id: 'repo/a/sub' } },
    { ...pairA, repository: { ...pairA.repository, id: 'unknown-repo' } }]) {
    assert.equal(evaluateAssistantChange(e, scope(f, [invalid]), now), denial);
    assert.equal(evaluateAssistantWork(e, { ...work, pair: invalid }, now), denial);
  }
  assert.equal(evaluateAssistantChange(e, scope(f, [pairA, { ...pairA }]), now), denial);
  assert.equal(evaluateAssistantChange({ ...e, control: f.control.map((g) => ({ ...g, ceiling: [pairB] })) }, scope(f), now), denial);
  const target = { ...f.viewerBound, pair: pairA };
  for (const repositoryTargets of [[], [{ ...target, subject: stranger }], [{ ...target, pair: crossed }],
    [{ ...target, assistant: { ...assistant, runtime: { ...runtime, id: 'other-runtime' } } }]]) {
    assert.equal(evaluateAssistantChange({ ...e, repositoryTargets }, scope(f), now), denial);
    assert.equal(evaluateAssistantWork({ ...e, repositoryTargets }, work, now), denial);
  }
  const empty = fixtures({ requested: [] });
  assert.equal(evaluateAssistantChange(e, scope(f, []), now), eligibility);
  assert.equal(evaluateAssistantWork(empty.evidence, empty.work, now), denial);
  assert.deepEqual(show(e).currentRequest.kind, 'observed');
});

test('[I7a.policy] [EV16.policy] AP03 - rename proposes display text without replacing identity', () => {
  const f = fixtures();
  const rename = { ...f.expected, operation: 'rename', name: 'Renamed' } as const;
  assert.equal(evaluateAssistantChange(f.evidence, rename, now), eligibility);
  for (const change of [{ ...rename, owner }, { ...rename, runtime }, { ...rename, assistantId: 'other' },
    { ...rename, id: 'other' }, { ...rename, name: ' \t' }, { ...rename, name: '\ud800' }]) {
    assert.equal(evaluateAssistantChange(f.evidence, change, now), denial);
  }
  const successor = fixtures({ name: rename.name, revision: 'policy-2', batch: f.workAdmission.batch });
  assert.equal(evaluateAssistantWork(successor.evidence, successor.work, now), eligibility);
  assert.equal(show(successor.evidence).name, rename.name);
  assertClaim(show(successor.evidence));
  assert.equal(evaluateAssistantWork({ ...successor.evidence, presence: f.presence }, successor.work, now), denial);
});

test('[I7a.policy] [EV16.policy] [EV18.runtime-policy] AP04 - a desired pause is not observed stopped', () => {
  const f = fixtures();
  const pause = { ...f.expected, operation: 'pause' } as const;
  assert.equal(evaluateAssistantChange({ ...f.evidence, effective: undefined, credential: undefined,
    publication: undefined, presenceCondition: 'unavailable' }, pause, now), eligibility);
  const p = fixtures({ lifecycle: 'paused', revision: 'policy-2', batch: f.workAdmission.batch });
  const e = { ...p.evidence, history: [retained(f)] };
  assert.equal(evaluateAssistantChange(e, { ...p.expected, operation: 'pause' }, now), denial);
  assert.equal(evaluateAssistantWork(e, p.work, now), denial);
  const view = show(e);
  assert.equal(view.lifecycle, 'paused');
  assert.equal(view.presence.kind, 'online');
  assertClaim(view);
  assertIncident(view.incidents?.[0]?.[0], [100, 110], [100, 110], 112, 122);
});

test('[I7a.policy] [EV16.policy] [EV18.runtime-policy] AP05 - removal neither revokes nor completes observed work', () => {
  const active = fixtures();
  for (const lifecycle of ['active', 'paused'] as const) {
    const f = fixtures({ lifecycle });
    assert.equal(evaluateAssistantChange({ ...f.evidence, presenceCondition: 'unknown', effective: undefined },
      { ...f.expected, operation: 'remove' }, now), eligibility);
  }
  const f = fixtures({ lifecycle: 'removed', revision: 'policy-removed', batch: active.workAdmission.batch });
  const e = { ...f.evidence, history: [retained(active)] };
  assert.equal(evaluateAssistantWork(e, f.work, now), denial);
  for (const candidate of [scope(f), { ...f.expected, operation: 'pause' }, { ...f.expected, operation: 'remove' },
    { ...f.expected, operation: 'rename', name: 'New' }] as const) assert.equal(evaluateAssistantChange(e, candidate, now), denial);
  const view = show(e);
  assert.equal(view.lifecycle, 'removed');
  assertClaim(view);
  assertIncident(view.incidents?.[0]?.[0], [100, 110], [100, 110], 112);
  assert.doesNotMatch(JSON.stringify(view), /revoked|completed|cancell?ed/);
});

test('[I7a.policy] [EV16.policy] [EV18.runtime-policy] AP06 - narrowing leaves an independently admitted claim visible', () => {
  const active = fixtures();
  const a = fixtures({ requested: [pairB], revision: 'policy-narrow', batch: active.workAdmission.batch });
  const b = fixtures({ requested: [pairB], revision: 'policy-narrow', pair: pairB });
  assert.equal(evaluateAssistantWork(a.evidence, a.work, now), denial);
  assert.equal(evaluateAssistantWork(b.evidence, b.work, now), eligibility);
  const stale = { ...b.evidence, publication: active.publication, presence: active.presence };
  assert.equal(evaluateAssistantWork(stale, b.work, now), denial);
  assert.equal(show(stale).presence.kind, 'unknown');
  const view = show(a.evidence);
  assertClaim(view);
  assert.deepEqual(view.requestedScope, { kind: 'partial', pairs: [pairB] });
  assert.deepEqual(view.observedScope, { kind: 'partial', pairs });
});

test('[I7a.policy] [EV18.runtime-policy] AP07 - human delegation is not runtime intake authority', () => {
  const f = fixtures();
  assert.equal(evaluateAssistantChange(f.evidence, scope(f), now), eligibility);
  assert.equal(evaluateAssistantChange({ ...f.evidence, humanControl: { ...f.humanControl, relation: 'delegate' } }, scope(f), now), eligibility);
  for (const patch of [
    { humanControl: undefined }, { humanControl: { ...f.humanControl, subject: stranger } },
    { humanControl: { ...f.humanControl, assistant: { ...assistant, owner: { ...owner, namespace: runtime.namespace } } } },
    { control: f.control.filter((grant) => grant.operation !== 'set-scope') },
    { control: f.control.map((grant) => ({ ...grant, assistant: { ...assistant, incarnation: 'replacement' } })) },
    { control: f.control.map((grant) => ({ ...grant, subject: stranger })) },
    { control: [...f.control, { ...f.viewerBound, operation: 'set-scope', allowed: false, ceiling: pairs } as const] },
  ]) {
    assert.equal(evaluateAssistantChange({ ...f.evidence, ...patch }, scope(f), now), denial);
    assert.equal(evaluateAssistantWork({ ...f.evidence, ...patch }, f.work, now), eligibility);
  }
});

test('[I7a.policy] [EV18.runtime-policy] AP08 - ready root and independently admitted thread and owner', () => {
  const f = fixtures();
  const { evidence: e, work, workAdmission: a, ready } = f;
  assert.equal(evaluateAssistantWork(e, work, now), eligibility);
  for (const workAdmission of [undefined, { ...a, expectedRoot: undefined }, { ...a, expectedRoot: { ...readyRoot, rootId: '101' } },
    { ...a, expectedRoot: { ...readyRoot, thread: 'other-expected-thread' } },
    { ...a, subject: stranger }, { ...a, validUntil: now }, { ...a, publication: { ...a.publication, revision: {} } },
    { ...a, assistant: { ...assistant, realm: 'foreign' } },
    { ...a, batch: { ...a.batch, source: {} } }, { ...a, batch: { ...a.batch, records: new Map() } },
    { ...a, batch: { ...a.batch, space: { ...a.batch.space, id: 'work/b' } } },
    { ...a, batch: { ...a.batch, selectedRootIds: new Set(['101']) } },
    recordAt(f, { ...ready, thread: 'other-record-thread' }), recordAt(f, { ...ready, channel: 'work/b' }),
    recordAt(f, { ...ready, id: '103' }), recordAt(f, { ...ready, rootId: '103' }),
    recordAt(f, { ...ready, replyTo: '101' }), recordAt(f, { ...ready, deleted: true }),
    recordAt(f, { ...ready, version: 99 }), recordAt(f, { ...ready, task: { ...ready.task, state: 'claimed' } }),
  ]) assert.equal(evaluateAssistantWork({ ...e, workAdmission }, work, now), denial);
  for (const candidate of [{ ...work, realm: 'foreign' }, { ...work, source: {} }, { ...work, task: ready.task },
    { ...work, thread: ready.thread }, { ...work, owner: taskOwner.id }, { ...work, ready: true }]) {
    assert.equal(evaluateAssistantWork(e, candidate, now), denial);
  }
  const ownerId = 'task-owner/replacement';
  const workAdmission = recordAt(f, { ...ready, task: { ...ready.task, owner: ownerId } });
  assert.equal(evaluateAssistantWork({ ...e, workAdmission }, work, now), denial);
  const intake = { ...f.intake, taskOwner: { ...taskOwner, id: ownerId } };
  assert.equal(evaluateAssistantWork({ ...e, workAdmission, intake }, work, now), eligibility);
  for (const changed of [{ ...intake.taskOwner, namespace: 'other-owner' }, { ...intake.taskOwner, realm: 'other-realm' }]) {
    assert.equal(evaluateAssistantWork({ ...e, workAdmission, intake: { ...intake, taskOwner: changed } }, work, now), denial);
  }
});

test('[I7a.policy] [EV18.runtime-policy] AP09 - credential metadata covers the whole exact effective set', () => {
  const f = fixtures();
  const { credential: c, evidence: e, work } = f;
  assert.equal(evaluateAssistantWork(e, work, now), eligibility);
  assert.equal(evaluateAssistantWork({ ...e, credential: { ...c, pairs: [pairB, pairA] } }, work, now), eligibility);
  for (const credential of [undefined, { ...c, boundary: 'raw-user' }, { ...c, boundary: 'raw-project' },
    { ...c, boundary: 'profile-only' }, { ...c, boundary: 'unknown' }, { ...c, manage: true }, { ...c, rawDesk: true },
    { ...c, assistant: { ...assistant, runtime: { ...runtime, namespace: 'foreign-worker' } } },
    { ...c, assistant: { ...assistant, source: {} } }, { ...c, assistant: { ...assistant, realm: 'foreign' } },
    { ...c, authority: {} }, { ...c, policyRevision: 'foreign' }, { ...c, pairs: [pairB] }, { ...c, pairs: [pairB, pairB] },
  ] satisfies readonly AssistantEvidence['credential'][]) {
    assert.equal(evaluateAssistantWork({ ...e, credential }, work, now), denial);
  }
  const candidate = { ...work, credential: 'unrecognized credential field' };
  assert.equal(evaluateAssistantWork(e, candidate, now), denial);
  assert.doesNotMatch(JSON.stringify(show(e)), /credential|externally-enforced/);
});

test('[I7a.policy] [EV16.policy] AP10 - first message, online presence and current work are independent', () => {
  const f = fixtures();
  const target = { ...boardPublication, spaceId: 'work/a', rootId: '101', version: 11 };
  const message = { ...target, messageId: '106', messageVersion: 16, deleted: false };
  const live = { ...target, messageId: '101', messageVersion: 11, deleted: false, observedAt: 115,
    task: { owner: taskOwner.id, actor: 'task-actor/a', claimant: actor } };
  const guide = presentLocalOwnAgentGuide({ target, root: live, now, disclosure: { target, firstMessage: {
    actor, messages: [message], observations: [{ ...message, author: actor, observedAt: 116 }],
  } } });
  assert.equal(guide?.firstMessage.kind, 'observed');
  assert.equal(guide?.ownerSelector, "--from 'task-owner/a'");
  const e = { ...f.evidence, presence: { target: f.publication.target, disclosure: { target: f.publication.target } } };
  assert.equal(evaluateAssistantWork(e, f.work, now), denial);
  assert.equal(show(e).presence.kind, 'unknown');
  assertClaim(show(e));
  const noClaim = { ...f.evidence, claims: [] };
  assert.equal(show(noClaim).presence.kind, 'online');
  assert.equal(show(noClaim).currentRequest.kind, 'unknown');
});

test('[I7a.policy] [EV16.policy] AP11 - unavailable acquisition suppresses only fresh presence and resolution', () => {
  const f = fixtures();
  const e = { ...f.evidence, history: [retained(f, 70, 70, 90), retained(f, 100, 112, null)] };
  const available = show(e);
  assert.equal(available.presence.kind, 'online');
  assert.equal(evaluateAssistantWork(e, f.work, now), eligibility);
  assertClaim(available);
  assertIncident(available.incidents?.[0]?.[0], [70, 80], [70, 80], 90, 100);
  assertIncident(available.incidents?.[0]?.[1], [100, 110], [112, 118], 118, 128);
  for (const presenceCondition of ['unavailable', 'unknown'] as const) {
    const original = { ...e, presenceCondition };
    const view = show(original);
    assert.equal(view.presence.kind, 'unknown');
    assert.equal(view.acquisition?.presence, presenceCondition);
    assert.equal(evaluateAssistantWork(original, f.work, now), denial);
    assertClaim(view);
    assertIncident(view.incidents?.[0]?.[0], [70, 80], [70, 80], 90, 100);
    assertIncident(view.incidents?.[0]?.[1], [100, 110], [112, 118], null);
    for (const operation of ['pause', 'remove'] as const) {
      assert.equal(evaluateAssistantChange(original, { ...f.expected, operation }, now), eligibility);
    }
  }
  assert.equal(show(e, 128).presence.kind, 'stale');
  assert.equal(evaluateAssistantWork(e, f.work, 128), denial);
  for (const current of [[], [{ ...f.sample, observedAt: 121 }], [{ ...f.sample, validUntil: Infinity }]]) {
    const changed = { ...e, presence: { ...f.presence, disclosure: { ...f.presence.disclosure, current } } };
    assert.equal(show(changed).presence.kind, 'unknown');
    assert.equal(evaluateAssistantWork(changed, f.work, now), denial);
  }
  const offline = { ...e, presence: { ...f.presence, disclosure: { ...f.presence.disclosure,
    current: [{ ...f.sample, state: 'offline' as const }] } } };
  assert.equal(show(offline).presence.kind, 'offline');
  assert.equal(evaluateAssistantWork(offline, f.work, now), denial);
  assert.equal(evaluateAssistantChange({ ...e, controlCondition: 'unavailable' }, { ...f.expected, operation: 'pause' }, now), denial);
});

test('[I7a.policy] [EV16.policy] AP12 - independently join viewer, assistant, publication and pair disclosure', () => {
  const f = fixtures();
  for (const current of [[f.sample, { ...f.sample, state: 'offline' as const }], [{ ...f.sample, state: 'offline' as const }, f.sample],
    [{ ...f.sample, source: {} }], [{ ...f.sample, revision: {} }], [{ ...f.sample, generation: 9 }],
    [{ ...f.sample, actor: 'profile-elsewhere' }], [{ ...f.sample, fullScope: {} }]]) {
    const e = { ...f.evidence, presence: { ...f.presence, disclosure: { ...f.presence.disclosure, current } } };
    assert.equal(show(e).presence.kind, 'unknown');
    assert.equal(evaluateAssistantWork(e, f.work, now), denial);
    assertClaim(show(e));
  }
  for (const publication of [{ ...f.publication, assistant: { ...assistant, incarnation: 'replacement' } },
    { ...f.publication, policyRevision: 'foreign' }, { ...f.publication, assistant: { ...assistant, runtime: owner } }]) {
    assert.equal(show({ ...f.evidence, publication }).presence.kind, 'unknown');
    assertClaim(show({ ...f.evidence, publication }));
  }
  for (const disclosure of [{ ...f.disclosure, subject: stranger }, { ...f.disclosure, assistant: { ...assistant, id: 'foreign' } }]) {
    assert.deepEqual(presentAssistantPolicy({ ...f.evidence, disclosure }, now), { kind: 'unavailable' });
  }
  const otherClaimant = 'runtime/b';
  for (const claim of [
    { ...f.claim, target: { ...f.claim.target, actor: otherClaimant }, batch: board(pairA, { claimant: otherClaimant }).batch },
    { ...f.claim, target: { ...f.claim.target, fullScope: {} } },
  ]) {
    const e = { ...f.evidence, claims: [claim] };
    const view = show(e);
    assert.equal(view.presence.kind, 'online');
    assert.equal(view.currentRequest.kind, 'unknown');
    const presenceHidden = show({ ...e, disclosure: { ...f.disclosure, fields: ['currentRequest'] } });
    assert.equal(presenceHidden.presence.kind, 'unknown');
    assert.equal(presenceHidden.currentRequest.kind, 'unknown');
    const { presence, ...withoutPresence } = e;
    assert.ok(presence);
    const mismatchedPresence = { ...e, presence: { ...presence, target: { ...presence.target, fullScope: {} } } };
    for (const changed of [withoutPresence, mismatchedPresence]) {
      const unjoined = show(changed);
      assert.equal(unjoined.presence.kind, 'unknown');
      assert.equal(unjoined.currentRequest.kind, 'unknown');
      assert.equal(evaluateAssistantWork(changed, f.work, now), denial);
    }
    const withoutPublication = { ...e, publication: undefined };
    const claimOnly = show(withoutPublication);
    assert.equal(claimOnly.presence.kind, 'unknown');
    assertClaim(claimOnly);
    assert.equal(evaluateAssistantWork(withoutPublication, f.work, now), denial);
  }
  const bRoot = { ...claimRoot, rootId: '201', thread: 'thread-201' };
  const bClaim = { ...f.claim, spaceId: pairB.spaceId, expectedRoot: bRoot, batch: board(pairB, { rootId: bRoot.rootId }).batch };
  const bothClaims = { ...f.evidence, claims: [f.claim, bClaim] };
  const filtered = show({ ...bothClaims, config: { ...bothClaims.config, spaces: bothClaims.config.spaces.map((space) =>
    space.id === pairA.spaceId ? { ...space, audience: [] } : space) } });
  assert.deepEqual(filtered.requestedScope, { kind: 'partial', pairs: [pairB] });
  assert.deepEqual(filtered.observedScope, { kind: 'partial', pairs: [pairB] });
  assertClaim(filtered, pairB.spaceId, bRoot.rootId);
  assert.doesNotMatch(JSON.stringify(filtered), /work\/a|repo\/a|101/);
  const pairLoss = show({ ...f.evidence, disclosure: { ...f.disclosure, pairs: [pairB] } });
  assert.deepEqual(pairLoss.requestedScope, { kind: 'partial', pairs: [pairB] });
  assertClaim(pairLoss);
  const repositoryLoss = show({ ...f.evidence, disclosure: { ...f.disclosure, repositories: [pairB.repository] } });
  assert.deepEqual(repositoryLoss.requestedScope, { kind: 'partial', pairs: [pairB] });
  assert.deepEqual(repositoryLoss.observedScope, { kind: 'partial', pairs: [pairB] });
  assertClaim(repositoryLoss);
  const fieldLoss = show({ ...f.evidence, disclosure: { ...f.disclosure, fields: ['requestedScope'] } });
  assert.deepEqual(fieldLoss.requestedScope, { kind: 'partial', pairs });
  assert.deepEqual([fieldLoss.name, fieldLoss.lifecycle, fieldLoss.owner, fieldLoss.principal, fieldLoss.profile], [null, null, null, null, null]);
  assert.equal(fieldLoss.currentRequest.kind, 'unknown');
  for (const claim of [{ ...f.claim, subject: stranger }, { ...f.claim, expectedRoot: { ...claimRoot, thread: 'foreign' } },
    { ...f.claim, expectedRoot: { ...claimRoot, version: 12 } }, { ...f.claim, target: { ...f.claim.target, actor: 'task-actor/a' } }]) {
    assert.equal(show({ ...f.evidence, claims: [claim] }).currentRequest.kind, 'unknown');
  }
  const independent = show({ ...f.evidence, publication: undefined });
  assert.equal(independent.presence.kind, 'unknown');
  assertClaim(independent);
});

test('[I7a.policy] [EV16.policy] [EV18.runtime-policy] AP13 - current independent authorities veto only their own decisions', () => {
  const f = fixtures();
  const e = f.evidence;
  assert.equal(evaluateAssistantChange(e, scope(f), now), eligibility);
  assert.equal(evaluateAssistantWork(e, f.work, now), eligibility);
  for (const [patch, control, work] of [
    [{ team: undefined }, denial, denial], [{ config: { ...e.config, roster: [] } }, denial, denial],
    [{ rights: e.rights.filter((right) => right.spaceId !== pairA.spaceId) }, denial, denial],
    [{ repositoryTargets: [] }, denial, denial], [{ control: [] }, denial, eligibility], [{ intake: undefined }, eligibility, denial],
  ] as const) {
    assert.equal(evaluateAssistantChange({ ...e, ...patch }, scope(f), now), control);
    assert.equal(evaluateAssistantWork({ ...e, ...patch }, f.work, now), work);
  }
  assert.equal(presentAssistantPolicy({ ...e, team: undefined }, now).kind, 'unavailable');
  assert.deepEqual(show({ ...e, repositoryTargets: [] }).requestedScope, { kind: 'partial', pairs });
  const lost = { ...e, rights: e.rights.filter((right) => right.spaceId !== pairA.spaceId) };
  assert.deepEqual(show(lost).requestedScope, { kind: 'partial', pairs: [pairB] });
  for (const operation of ['pause', 'remove'] as const) {
    assert.equal(evaluateAssistantChange(lost, { ...f.expected, operation }, now), eligibility);
  }
  const changed = fixtures({ revision: 'policy-2', requested: [pairB] });
  assert.equal(evaluateAssistantWork(changed.evidence, f.work, now), denial);
  assert.equal(evaluateAssistantWork(changed.evidence, changed.work, now), denial);
  assert.equal(evaluateAssistantChange(changed.evidence, scope(f), now), denial);
});

test('[I7a.policy] [EV16.policy] AP14 - historical groups retain their original association and need readmission', () => {
  const old = fixtures();
  const history = [retained(old, 70, 70, 90), retained(old, 100, 112, null)];
  const variants = [{ name: 'New name' }, { lifecycle: 'paused' }, { lifecycle: 'removed' }, { requested: [pairB] }] as const;
  for (const variant of variants) {
    const next = fixtures({ ...variant, revision: 'different-policy', batch: old.workAdmission.batch });
    const e = { ...next.evidence, history };
    for (const presenceCondition of ['available', 'unavailable', 'unknown'] as const) {
      const view = show({ ...e, presenceCondition });
      assertIncident(view.incidents?.[0]?.[0], [70, 80], [70, 80], 90, 100);
      assertIncident(view.incidents?.[0]?.[1], [100, 110], [112, 118], null);
    }
    const separate = show({ ...e, history: [...history, retained(next, 100, 112, null)] });
    assert.equal(separate.incidents?.length, 2);
    assertIncident(separate.incidents?.[0]?.[1], [100, 110], [112, 118], null);
    assertIncident(separate.incidents?.[1]?.[0], [100, 110], [112, 118], 118, 128);
    assert.equal(presentAssistantPolicy({ ...e, disclosure: undefined }, now).kind, 'unavailable');
    assert.deepEqual(show({ ...e, history: [] }).incidents, []);
    assert.deepEqual(show({ ...e, history: history.map((entry) => ({ ...entry, subject: stranger })) }).incidents, []);
    assert.deepEqual(show({ ...e, disclosure: { ...next.disclosure, repositories: [pairB.repository] } }).incidents, []);
  }
});

test('[I7a.policy] [EV16.policy] [EV18.runtime-policy] AP15 - conflicting current facts select no winner', () => {
  const f = fixtures();
  const e = { ...f.evidence, history: [retained(f)] };
  const request = { ...f.expected, operation: 'pause' } as const;
  assert.equal(evaluateAssistantChange(e, request, now), 'eligible');
  assert.equal(evaluateAssistantWork(e, f.work, now), 'eligible');
  assert.equal(show(e).lifecycle, 'active');
  const agreed = { ...e, policies: [f.policy, { ...f.policy, pairs: [pairB, pairA] }] };
  assert.equal(evaluateAssistantChange(agreed, request, now), eligibility);
  assert.equal(evaluateAssistantWork(agreed, f.work, now), eligibility);
  for (const other of [{ ...f.policy, name: 'Different name' }, { ...f.policy, policyRevision: 'other-revision' },
    { ...f.policy, pairs: [pairA] }, { ...f.policy, pairs: [pairA, pairA] }, { ...f.policy, validUntil: now }]) {
    for (const policies of [[f.policy, other], [other, f.policy]]) {
      const conflict = { ...e, policies };
      assert.equal(evaluateAssistantChange(conflict, request, now), denial);
      assert.equal(evaluateAssistantWork(conflict, f.work, now), denial);
      const view = show(conflict);
      assert.deepEqual([view.name, view.lifecycle, view.requestedScope, view.observedScope], [null, null, null, null]);
      assert.equal(view.presence.kind, 'unknown');
      assertClaim(view);
      assertIncident(view.incidents?.[0]?.[0], [100, 110], [100, 110], 112);
    }
  }
  const paused = fixtures({ lifecycle: 'paused', revision: 'next-policy' });
  assert.equal(evaluateAssistantWork(paused.evidence, paused.work, now), denial);
  assert.equal(show(paused.evidence).presence.kind, 'online');
  const separate = fixtures({ name: 'Different name' });
  assert.equal(evaluateAssistantWork(separate.evidence, separate.work, now), eligibility);
  assert.equal(show(separate.evidence).name, 'Different name');
  assert.equal(show(e).name, 'Assistant A');
});

test('[I7a.policy] [EV16.policy] AP16 - same admitted batch retains claims, dependencies and settlement', () => {
  const { batch } = board(pairA);
  const original = fixtures({ batch });
  const history = [retained(original)];
  for (const [lifecycle, presenceCondition, eligibility] of [['active', 'available', 'eligible'], ['paused', 'available', 'ineligible'],
    ['removed', 'available', 'ineligible'], ['active', 'unavailable', 'ineligible']] as const) {
    const f = lifecycle === 'active' ? original : fixtures({ lifecycle, revision: `policy-${lifecycle}`, batch });
    const e = { ...f.evidence, history, presenceCondition };
    assert.equal(evaluateAssistantWork(e, f.work, now), eligibility);
    assert.equal(evaluateAssistantChange(e, { ...f.expected, operation: 'remove' }, now), lifecycle === 'removed' ? 'ineligible' : 'eligible');
    const view = show(e);
    assertClaim(view);
    assertIncident(view.incidents?.[0]?.[0], [100, 110], [100, 110], 112, 122);
    assert.deepEqual([...batch.selectedRootIds], ['101', '102', '103', '104']);
    assert.deepEqual([...batch.records.keys()], ['101', '102', '103', '104', '105']);
    const [claimed, waiting, completed, ready] = projectBoardSpace(batch);
    assert.ok(claimed && waiting && completed && ready);
    assert.deepEqual([claimed.request.id, claimed.request.sourceStatus, claimed.owner, claimed.actor, claimed.claimant],
      ['101', 'claimed', 'task-owner/a', 'task-actor/a', 'runtime/a']);
    assert.deepEqual([waiting.request.sourceStatus, waiting.request.dependency], ['waiting', { id: '101', title: 'Claimed request' }]);
    assert.deepEqual([completed.request.sourceStatus, completed.result], ['completed', 'settled outcome']);
    assert.equal(ready.request.sourceStatus, 'ready');
    const detail = presentRequest(completed.request);
    assert.equal(detail.pinnedResult, undefined);
    assert.deepEqual(detail.timeline.find((entry) => entry.id === '105'), { id: '105', kind: 'reply', instant: 2, text: 'ordinary follow-up' });
  }
});
