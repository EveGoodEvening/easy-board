import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  presentLocalAgentPresence, presentLocalOwnAgentGuide, presentLocalTechnicalDetails,
} from '../../src/domain/agent-local.js';
import { groupRequests, presentRequest, type RequestSnapshot } from '../../src/domain/request-view.js';
import {
  commandBindingDigest, evaluateCommandPolicy,
  type CancellationBinding, type CancellationSnapshot, type CommandCandidate, type CommandPolicyEvidence,
  type DecisionBinding, type RequestBinding, type ReviewedAction,
} from '../../src/server/command-policy.js';

type DecisionEvidence = NonNullable<CommandPolicyEvidence['decision']>;
type CancellationEvidence = NonNullable<CommandPolicyEvidence['cancellation']>;
type CurrentRequest = DecisionEvidence['current']['value'];
type Confirmation = NonNullable<DecisionEvidence['confirmation']>;
type Mutation = NonNullable<CommandPolicyEvidence['mutation']>;
type DecisionCandidate = Extract<CommandCandidate, { readonly link: unknown }>;
type CancelCandidate = Exclude<CommandCandidate, DecisionCandidate>;
type ActionReview = Extract<RequestBinding['review'], { kind: 'action' }>;
type QuestionReview = Extract<RequestBinding['review'], { kind: 'question' }>;

const now = 110;
const window = { observedAt: 100, validUntil: 150 } as const;
const alice = { issuer: 'https://id.example', subject: 'alice' } as const;
const admin = { ...alice, subject: 'admin' } as const;
const deployment = { sourceId: 'source', environment: 'loopback', writer: { namespace: 'board-writer', id: 'writer' } } as const;
const scope = { tenantId: 'tenant', installationId: 'install', boardId: 'board', spaceId: 'work/review' } as const;
const target = { ...scope, deployment, taskId: 'task', rootId: 'root', ownerId: 'owner' } as const;
const sessionRef = 'opaque-auth-owner-session';
const coordinates = { recoveryEpoch: '9', policyRevision: '12' } as const;
const cutoff = { revision: '5', disposition: 'clear' } as const;
const direct = { kind: 'not-applicable' } as const;
const applicable = { kind: 'applicable', id: 'link', revision: '4', subject: alice, principal: deployment.writer } as const;
const hashA = 'a'.repeat(64);
const hashB = 'b'.repeat(64);
const absent = { state: 'absent' } as const;
const unknown = { state: 'unknown' } as const;
const conflicting = { state: 'conflicting' } as const;
const claimant = { id: 'claim-instance', evidenceId: 'claim-proof', principal: { namespace: 'claim', id: 'claimer' } } as const;
const holdClaim = { hold: { id: 'hold-instance', evidenceId: 'hold-proof' }, claimant } as const;
const approve = { kind: 'approve', text: 'Read; proceed with this exact review.\r\n' } as const;
const deny = { kind: 'deny', text: 'Not this change.' } as const;
const answer = { kind: 'answer', text: 'Approved as wording only: cafe\u0301 🚀\r\n' } as const;
const initial = { kind: 'initial', challengeId: null } as const;
const impact = { resources: ['resource-𐀀', 'resource-\uE000'], environment: { kind: 'named', id: 'test' },
  audience: ['users', 'reviewers'], text: 'Displayed impact, not a grant.\r\n' } as const;
const ordinary = { kind: 'plan-review', impact, nonExecuting: true, plan: 'Review this plan; do not execute.' } as const;
const merge = { kind: 'merge', impact, repository: 'repo', change: 'change', sourceCommit: 'a'.repeat(40),
  targetRef: 'refs/heads/main', targetCommit: 'b'.repeat(40), method: 'squash' } as const;
const deploy = { kind: 'deploy', impact, project: 'project', target: 'test-app', environment: 'test', artifact: 'app-build',
  artifactDigest: hashA, configDigest: hashB, expectedVersion: 'deploy-21' } as const;
const publish = { kind: 'publish', impact, registry: 'registry', namespace: 'packages', package: 'module', version: '2.4.0',
  artifactDigest: hashA, channel: 'preview', expected: { kind: 'absent', evidenceId: 'version-absence' } } as const;
const release = { kind: 'release', impact, project: 'project', tag: 'v2.4.0', artifactDigest: hashA, contentDigest: hashB,
  expected: { kind: 'version', version: 'release-11' } } as const;
const migrate = { kind: 'migrate', impact, database: 'database', environment: 'test', bundleDigest: hashA,
  sourceVersion: 'v3', destinationVersion: 'v4', direction: 'up' } as const;

function present<T>(value: T) {
  return { state: 'present', value } as const;
}

function patch<T extends object>(original: T, fields: Partial<T>): T {
  return { ...original, ...fields };
}

// Deliberately malformed runtime values at the typed evidence/candidate boundary.
function malformed<T extends object>(original: T, key: keyof T, value: unknown): T {
  return { ...original, [key]: value };
}

function source(messageId: string): ActionReview['proposalSource'] {
  return { messageId, version: '9007199254740993', revision: '9007199254740995', content: `Full source: ${messageId}\r\n`,
    contentDigest: hashA, decoding: 'lossless', proposer: { namespace: 'verified-proposer', id: 'proposer' } };
}

const reviewContext = { root: source('root'), context: [
  { role: 'prerequisite', source: source('context-𐀀'), text: 'First: cafe\u0301 🚀\r\n' },
  { role: 'constraint', source: source('context-\uE000'), text: 'Second: exact constraint.' },
] } as const;

function actionReview(action: ReviewedAction): ActionReview {
  return { ...reviewContext, kind: 'action', proposalSource: source('proposal'), action };
}

const question: QuestionReview = {
  ...reviewContext, kind: 'question', questionSource: source('question'), question: 'Is cafe\u0301 the exact title? 🚀\r\n',
};

function digest(binding: Parameters<typeof commandBindingDigest>[0]): string {
  const value = commandBindingDigest(binding);
  assert.ok(value, 'fixture has a canonical binding');
  return value;
}

// Snapshots are conditional evidence: auth owner, roster owner, rights source and link owner are
// independently assumed to have attested the supplied values. No issuer/adapter runs in these tests.
function common(step: Mutation['step'], checkedAction: Mutation['checkedAction'], identity = alice as typeof alice | typeof admin) {
  const mutation = { ...window, state: 'live', subject: { ...scope, identity, teamMember: true }, sessionRef, step, checkedAction } as const;
  const policy = { ...window, revision: coordinates.policyRevision, classifierVersion: 'classifier-1', config: {
    ...scope, roster: [{ identity: alice, role: 'member' }, { identity: admin, role: 'admin' }],
    spaces: [{ id: scope.spaceId, audience: [alice, admin], approvers: [alice] }],
  } } as const;
  const rights = { ...window, deployment, grant: { ...scope, actions: ['read', 'approve'] } } as const;
  const link = { ...window, value: { state: 'current', binding: direct } } as const;
  return { mutation, policy, rights, link, channel: 'desk' } as const satisfies CommandPolicyEvidence;
}

function request(review: RequestBinding['review'], expiresAt = 140): RequestBinding {
  const association = review.kind === 'action'
    ? { ...holdClaim, evidenceId: 'association-proof', role: 'proposal', source: review.proposalSource } as const
    : { ...holdClaim, evidenceId: 'association-proof', role: 'question', source: review.questionSource } as const;
  return { ...coordinates, kind: 'request', schema: '1', target, requestId: 'issued-request', generation: '3',
    issuanceRevision: '6', cutoffRevision: cutoff.revision, classifierVersion: 'classifier-1',
    review, association, issuedAt: 101, expiresAt };
}

function issuance(issued: RequestBinding) {
  return { requestId: issued.requestId, generation: issued.generation, issuanceRevision: issued.issuanceRevision,
    requestDigest: digest(issued), status: 'active' } as const;
}

function decisionFixture(issued: RequestBinding, command: DecisionCandidate['command'], intent: Mutation['checkedAction']) {
  const base = common('initial', intent);
  const current: CurrentRequest = structuredClone({ ...coordinates, target, status: 'held', review: present(issued.review),
    holdClaim: present(holdClaim), association: present(issued.association), issuance: present(issuance(issued)),
    cutoff, invalidation: 'none', winner: absent });
  const decision: DecisionEvidence = { issued, current: { ...window, value: current } };
  const candidate: DecisionCandidate = { actor: alice, submissionId: 'submission', command, step: initial, link: direct,
    expected: { target: issued.target, requestId: issued.requestId, generation: issued.generation, requestDigest: digest(issued) } };
  return { base, decision, current, candidate };
}

function boundDecision(candidate: DecisionCandidate, purpose: DecisionBinding['purpose']): DecisionBinding {
  return { ...coordinates, kind: 'decision', submissionId: candidate.submissionId, subject: alice, sessionRef, channel: 'desk',
    request: candidate.expected, command: candidate.command, link: candidate.link, classifierVersion: 'classifier-1',
    cutoffRevision: cutoff.revision, purpose };
}

function protectedFixture(kind: 'approve' | 'deny', action: ReviewedAction = merge, expiresAt = 140) {
  // Explicit first and second auth-owner observations, with independently supplied immutable record.
  const first = decisionFixture(request(actionReview(action), expiresAt), kind === 'approve' ? approve : deny, `decision-initial:${kind}`);
  const decisionDigest = digest(boundDecision(first.candidate, 'protected-decision-confirm'));
  const confirmation: Confirmation = { ...coordinates, id: 'challenge-1', requestId: first.candidate.expected.requestId,
    generation: first.candidate.expected.generation, requestDigest: first.candidate.expected.requestDigest, decisionDigest,
    submissionId: first.candidate.submissionId, subject: alice, sessionRef, channel: 'desk', purpose: 'protected-decision-confirm',
    expectedAction: `decision-confirm:${kind}`, cutoffRevision: cutoff.revision, classifierVersion: 'classifier-1', link: direct,
    issuedAt: 103, expiresAt: 125, availability: 'available' };
  const initialEvidence = { ...first.base, decision: { ...first.decision, frozenDigest: decisionDigest } };
  const second = common('confirm', `decision-confirm:${kind}`);
  const confirmCandidate: DecisionCandidate = { ...first.candidate, step: { kind: 'confirm', challengeId: 'challenge-1' } };
  const confirmEvidence = { ...second, decision: { ...first.decision, confirmation, frozenDigest: decisionDigest } };
  return { ...first, second, initialEvidence, confirmCandidate, confirmEvidence, confirmation, decisionDigest };
}

function refused(evidence: CommandPolicyEvidence, candidate: CommandCandidate, label: string, clock = now) {
  assert.equal(evaluateCommandPolicy(evidence, candidate, clock), 'ineligible', label);
}

function ordinaryFixture() {
  return decisionFixture(request(actionReview(ordinary)), approve, 'decision-initial:approve');
}

const accepted = present({ requestId: 'issued-request', generation: '3', winnerId: 'winner', revision: '7', decisionDigest: hashB });
const issued = present(issuance(request(actionReview(ordinary))));

function cancelFixture(fields: Partial<CancellationSnapshot> = {}, identity: typeof alice | typeof admin = alice) {
  const base = common('cancel', 'task-cancel', identity);
  const snapshot: CancellationSnapshot = { ...coordinates, target, taskVersion: '21', taskRevision: '24', status: 'active',
    proposal: absent, question: absent, holdClaim: absent, issuance: absent, winner: absent, cutoff, link: direct, ...fields };
  const creator = { ...window, value: { target, subject: alice, origin: 'authenticated-desk', evidenceId: 'creation-proof' } } as const;
  const authority = { ...window, value: { target, taskVersion: snapshot.taskVersion, taskRevision: snapshot.taskRevision,
    via: 'owner', evidenceId: 'task-rights-proof' } } as const;
  const cancellation: CancellationEvidence = { current: { ...window, value: structuredClone(snapshot) }, creator, authority };
  const candidate: CancelCandidate = { command: { kind: 'cancel', reason: ' Stop this exact task.\r\n ' }, expected: snapshot,
    actor: identity, submissionId: 'cancel-submission', step: { kind: 'cancel', challengeId: null } };
  return { base, cancellation, candidate, snapshot, creator, authority };
}

function cancelBinding(candidate: CancelCandidate): CancellationBinding {
  return { kind: 'cancellation', expected: candidate.expected, command: candidate.command, checkedAction: 'task-cancel',
    subject: alice, sessionRef, channel: 'desk', submissionId: candidate.submissionId };
}

test('[EV18.policy] current team subject, space approver and independently scoped rights decide an ordinary review', () => {
  const { base, decision, candidate } = ordinaryFixture();
  const evidence: CommandPolicyEvidence = { ...base, decision };
  assert.equal(evaluateCommandPolicy(evidence, candidate, now), 'eligible');
  const { mutation, policy, rights } = base;
  const { config } = policy;
  const space = config.spaces[0];
  for (const [label, fields] of Object.entries<Partial<CommandPolicyEvidence>>({
    issuer: { mutation: { ...mutation, subject: { ...mutation.subject, identity: { ...alice, issuer: 'https://other.example' } } } },
    subject: { mutation: { ...mutation, subject: { ...mutation.subject, identity: { ...alice, subject: 'somebody' } } } },
    tenant: { mutation: { ...mutation, subject: { ...mutation.subject, tenantId: 'other' } } },
    installation: { mutation: { ...mutation, subject: { ...mutation.subject, installationId: 'other' } } },
    expired: { mutation: { ...mutation, validUntil: now } },
    future: { mutation: { ...mutation, observedAt: now + 1 } },
    revoked: { mutation: { ...mutation, state: 'revoked' } },
    'not team eligible': { mutation: { ...mutation, subject: { ...mutation.subject, teamMember: false } } },
    'not in roster': { policy: { ...policy, config: { ...config, roster: [] } } },
    'not in audience': { policy: { ...policy, config: { ...config, spaces: [{ ...space, audience: [admin] }] } } },
    'not an approver': { policy: { ...policy, config: { ...config, spaces: [{ ...space, approvers: [] }] } } },
    'stale policy revision': { policy: { ...policy, revision: '13' } },
    'different classifier': { policy: { ...policy, classifierVersion: 'classifier-2' } },
    'expired policy': { policy: { ...policy, validUntil: now } },
    'read only': { rights: { ...rights, grant: { ...rights.grant, actions: ['read'] } } },
    'create only': { rights: { ...rights, grant: { ...rights.grant, actions: ['create'] } } },
    'reply only': { rights: { ...rights, grant: { ...rights.grant, actions: ['reply'] } } },
  })) refused({ ...evidence, ...fields }, candidate, label);
  refused({ policy, rights, link: base.link, channel: 'desk', decision }, candidate, 'no mutation context');

  const adminBase = common('initial', 'decision-initial:approve', admin);
  const adminCandidate = { ...candidate, actor: admin };
  assert.equal(evaluateCommandPolicy({ ...adminBase, decision, policy: { ...policy, config: {
    ...config, spaces: [{ ...space, approvers: [admin] }],
  } } }, adminCandidate, now), 'eligible');
  refused({ ...adminBase, decision }, adminCandidate, 'admin is not implicitly approver');
  const { cancellation } = cancelFixture();
  refused({ ...evidence, cancellation, policy: { ...policy, config: { ...config, spaces: [{ ...space, approvers: [] }] } } },
    candidate, 'creator provenance is not approval entitlement');
});

test('[EV18.policy] Board grant is for the exact named deployment, principal, Board and space', () => {
  const { base, decision, candidate, current } = ordinaryFixture();
  const { rights } = base;
  const evidence = { ...base, decision };
  assert.equal(evaluateCommandPolicy(evidence, candidate, now), 'eligible');
  refused({ ...evidence, rights: { ...rights, grant: malformed(rights.grant, 'actions', 'not-approve') } },
    candidate, 'Board approval requires an action array, not a string');
  for (const changed of [
    patch<NonNullable<CommandPolicyEvidence['rights']>>(rights, { validUntil: now }),
    { ...rights, deployment: { ...deployment, sourceId: 'same names elsewhere' } },
    { ...rights, deployment: { ...deployment, environment: 'hosted' } },
    { ...rights, grant: { ...rights.grant, boardId: 'same Board name; other ID' } },
    { ...rights, grant: { ...rights.grant, spaceId: 'other space' } },
    ...[target.ownerId, 'by', 'profile', claimant.principal.id].map((id) =>
      ({ ...rights, deployment: { ...deployment, writer: { ...deployment.writer, id } } })),
    { ...rights, deployment: { ...deployment, writer: { ...deployment.writer, namespace: 'other' } } },
  ]) refused({ ...evidence, rights: changed }, candidate, 'independent rights binding changed');
  refused({ channel: base.channel, mutation: base.mutation, policy: base.policy, link: base.link, decision }, candidate, 'no rights');
  refused(evidence, { ...candidate, actor: admin }, 'claimed actor cannot supply attribution');
  refused({ ...evidence, decision: { ...decision, current: { ...decision.current, value: {
    ...current, target: { ...target, ownerId: deployment.writer.id },
  } } } }, candidate, 'owner cannot be inferred from writer');
});

test('[EV08.policy] [EV18.policy] exact role-bound current target, source, hold and establishing claimant', () => {
  const review = actionReview(deploy);
  const { base, decision, current, candidate } = decisionFixture(request(review), approve, 'decision-initial:approve');
  const evidence = { ...base, decision };
  assert.equal(evaluateCommandPolicy(evidence, candidate, now), 'requires-desk-confirmation');
  const { proposalSource } = review;
  const contextEntry = reviewContext.context[0];
  for (const [label, fields] of Object.entries<Partial<CurrentRequest>>({
    task: { target: { ...target, taskId: 'different task' } },
    root: { target: { ...target, rootId: 'different root' } },
    owner: { target: { ...target, ownerId: 'different owner' } },
    source: { target: { ...target, deployment: { ...deployment, sourceId: 'different source' } } },
    'proposal ID': { review: present({ ...review, proposalSource: { ...proposalSource, messageId: 'other' } }) },
    'proposal content': { review: present({ ...review, proposalSource: { ...proposalSource, content: 'edited' } }) },
    'proposal version': { review: present({ ...review, proposalSource: { ...proposalSource, version: '9007199254740992' } }) },
    'proposal revision': { review: present({ ...review, proposalSource: { ...proposalSource, revision: '9007199254740996' } }) },
    'proposal digest': { review: present({ ...review, proposalSource: { ...proposalSource, contentDigest: hashB } }) },
    'proposer principal': { review: present({ ...review, proposalSource: { ...proposalSource, proposer: claimant.principal } }) },
    'root source version': { review: present({ ...review, root: { ...review.root, version: '99' } }) },
    'context source version': { review: present({ ...review, context: [
      { ...contextEntry, source: { ...contextEntry.source, version: '99' } }, reviewContext.context[1],
    ] }) },
    'proposal/context swap with same entries': { review: present({ ...review, proposalSource: contextEntry.source,
      context: [{ ...contextEntry, source: proposalSource }, reviewContext.context[1]],
    }) },
    'artifact': { review: present({ ...review, action: { ...deploy, artifactDigest: hashB } }) },
    'target': { review: present({ ...review, action: { ...deploy, target: 'other target' } }) },
    'configuration arguments': { review: present({ ...review, action: { ...deploy, configDigest: hashA } }) },
    'impact': { review: present({ ...review, action: { ...deploy, impact: { ...impact, text: 'different' } } }) },
    'hold replacement': { holdClaim: present({ ...holdClaim, hold: { ...holdClaim.hold, id: 'same prose, new hold' } }) },
    'claim replacement': { holdClaim: present({ ...holdClaim, claimant: { ...claimant, id: 'new claim' } }) },
    'claimant identity': { holdClaim: present({ ...holdClaim, claimant: { ...claimant, principal: deployment.writer } }) },
    'association proof': { association: present({ ...decision.issued.association, evidenceId: 'other proof' }) },
    'association role': { association: present({ ...decision.issued.association, role: 'question' }) },
    'issued request identity': { issuance: present({ ...issuance(decision.issued), requestId: 'other request' }) },
    'issued generation': { issuance: present({ ...issuance(decision.issued), generation: '4' }) },
    'issuance revision': { issuance: present({ ...issuance(decision.issued), issuanceRevision: '7' }) },
    'restored recovery epoch': { recoveryEpoch: '8' },
  })) refused({ ...evidence, decision: { ...decision, current: { ...decision.current, value: { ...current, ...fields } } } }, candidate, label);

  const { issued: original } = decision;
  for (const [label, association] of [
    ['role', { ...original.association, role: 'question' }],
    ['source', { ...original.association, source: contextEntry.source }],
  ] as const) {
    // Rebind both observations and the candidate to the same mismatched association.
    const rebound = decisionFixture({ ...original, association }, approve, 'decision-initial:approve');
    refused({ ...rebound.base, decision: rebound.decision }, rebound.candidate, `association ${label} must match the primary`);
  }

  for (const changed of [
    { ...decision.issued, expiresAt: decision.issued.expiresAt + 1 },
    { ...decision.issued, review: { ...review, action: { ...deploy, expectedVersion: 'deploy-22' } } },
    { ...decision.issued, review: { ...review, action: { ...deploy, impact: { ...impact, audience: ['other readers'] } } } },
  ]) refused({ ...evidence, decision: { ...decision, issued: changed } }, {
    ...candidate, expected: { ...candidate.expected, requestDigest: digest(changed) },
  }, 'recomputed candidate binding cannot replace current evidence');
  refused(evidence, { ...candidate, expected: { ...candidate.expected, requestDigest: hashB } }, 'candidate digest alone');
});

test('[EV08.policy] current issued generation, hold association, invalidation and known no-winner state', () => {
  const { base, decision, current, candidate } = ordinaryFixture();
  assert.equal(evaluateCommandPolicy({ ...base, decision }, candidate, now), 'eligible');
  for (const [label, fields] of Object.entries<Partial<CurrentRequest>>({
    'unassociated post': { association: absent }, 'unknown association': { association: unknown },
    'no current hold': { holdClaim: absent }, 'no claimant after loss': { holdClaim: unknown },
    'not held': { status: 'not-held' }, 'task deleted': { status: 'deleted' }, 'terminal task': { status: 'terminal' },
    'source deleted': { review: absent }, 'conflicting source': { review: conflicting },
    'not issued': { issuance: absent }, 'unknown issuance': { issuance: unknown },
    superseded: { issuance: present({ ...issuance(decision.issued), status: 'superseded' }) },
    invalidated: { invalidation: 'intervened' }, 'unknown invalidation': { invalidation: 'unknown' },
    'existing winner (same submission is not retry)': { winner: accepted }, 'unknown winner': { winner: unknown },
  })) refused({ ...base, decision: { ...decision, current: { ...decision.current, value: { ...current, ...fields } } } }, candidate, label);
  refused({ ...base, decision }, candidate, 'expired request', decision.issued.expiresAt);
  refused({ ...base, decision: { ...decision, current: { ...decision.current, validUntil: now } } }, candidate, 'expired observation');
});

test('[EV08.policy] [EV18.policy] cutoff and link are independently current; direct Desk never inherits another link', () => {
  const { base, decision, current, candidate } = ordinaryFixture();
  assert.equal(evaluateCommandPolicy({ ...base, decision }, candidate, now), 'eligible');
  for (const changed of [{ ...cutoff, revision: '6' }, { ...cutoff, disposition: 'pending' },
    { ...cutoff, disposition: 'unknown' }, { ...cutoff, disposition: 'established' }] as const) {
    refused({ ...base, decision: { ...decision, current: { ...decision.current, value: { ...current, cutoff: changed } } } },
      candidate, 'separate cutoff coordinate');
  }
  const evidence: CommandPolicyEvidence = { ...base, decision };
  refused(malformed(evidence, 'link', undefined), candidate, 'missing link observation');
  refused({ ...evidence, link: { ...window, value: { state: 'unknown' } } }, candidate, 'unknown link applicability');
  const linked = { ...candidate, link: applicable };
  refused(evidence, linked, 'expected applicable link cannot borrow current Desk non-applicability');
  for (const link of [
    { state: 'current', binding: applicable },
    { state: 'current', binding: { ...applicable, revision: '5' } },
    { state: 'current', binding: { ...applicable, subject: admin } },
    { state: 'current', binding: { ...applicable, principal: claimant.principal } },
    { state: 'revoked' }, { state: 'unknown' },
  ] as const) refused({ ...evidence, link: { ...window, value: link } }, linked, 'applicable link has no local ingress');
});

test('[EV08.policy] [EV18.policy] exact lossless sequence/text, ordered context and canonical UTF-8 sets', () => {
  const { base, decision, current, candidate } = decisionFixture(request(question), answer, 'decision-initial:answer');
  assert.equal(evaluateCommandPolicy({ ...base, decision }, candidate, now), 'eligible');
  const entry = question.questionSource;
  for (const [key, value] of [
    ['version', Number.MAX_SAFE_INTEGER + 2], ['revision', 2], ['version', '01'], ['revision', '4\n'],
    ['version', '-1'], ['revision', '9007199254740996'], ['version', '9007199254740992'],
    ['messageId', '\ud800'], ['content', '\ud800'], ['decoding', 'lossy'],
  ] as const) {
    const changed = { ...question, questionSource: malformed(entry, key, value) };
    refused({ ...base, decision: { ...decision, current: { ...decision.current, value: { ...current, review: present(changed) } } } },
      candidate, `exact source ${key}: ${String(value)}`);
  }
  const neighbor = request({ ...question, questionSource: { ...entry, version: '9007199254740992' } });
  assert.notEqual(digest(neighbor), digest(decision.issued));
  const next = decisionFixture(neighbor, answer, 'decision-initial:answer');
  assert.equal(evaluateCommandPolicy({ ...next.base, decision: next.decision }, next.candidate, now), 'eligible');
  for (const changed of [
    { ...question, question: question.question.normalize('NFC') },
    { ...question, question: question.question.replace('\r\n', '\n') },
    { ...question, context: [...question.context].reverse() },
    { ...question, question: '\udc00' },
    { ...question, context: [{ ...reviewContext.context[0], text: '\ud800' }, reviewContext.context[1]] },
  ]) refused({ ...base, decision: { ...decision, current: { ...decision.current, value: { ...current, review: present(changed) } } } },
    candidate, 'reviewed scalar sequence and context order must be exact');
  refused({ ...base, decision }, { ...candidate, command: { ...answer, text: '\ud800' } }, 'ill-formed answer');

  const ordinaryDecision = ordinaryFixture();
  // SHA-256 of the independently encoded v1 JSON tuple: U+E000 precedes U+10000
  // in the source table and resource set, but the semantic context stays in fixture order.
  assert.equal(digest(ordinaryDecision.decision.issued), '55296b20aa4a7680d47e93435329f7380fc66b591248d33ad68ac31b9adef974');
  const ordered = actionReview({ ...ordinary, impact: { ...impact, resources: [...impact.resources].reverse(), audience: [...impact.audience].reverse() } });
  assert.equal(digest(request(ordered)), digest(ordinaryDecision.decision.issued), 'sets, not context, sort canonically');
  assert.equal(evaluateCommandPolicy({ ...ordinaryDecision.base, decision: { ...ordinaryDecision.decision, current: {
    ...ordinaryDecision.decision.current, value: { ...ordinaryDecision.current, review: present(ordered) },
  } } }, ordinaryDecision.candidate, now), 'eligible');
  for (const value of ['\ud800', impact.resources[0]]) {
    const malformedReview = actionReview({ ...ordinary, impact: { ...impact, resources: [...impact.resources, value] } });
    refused({ ...ordinaryDecision.base, decision: { ...ordinaryDecision.decision, current: {
      ...ordinaryDecision.decision.current, value: { ...ordinaryDecision.current, review: present(malformedReview) },
    } } }, ordinaryDecision.candidate, 'set IDs must be well-formed and unique');
  }
});

test('[EV08.policy] every admitted protected kind requires confirmation for approve and deny', () => {
  for (const action of [merge, deploy, publish, release, migrate]) {
    for (const kind of ['approve', 'deny'] as const) {
      const { initialEvidence, candidate } = protectedFixture(kind, action);
      assert.equal(evaluateCommandPolicy(initialEvidence, candidate, now), 'requires-desk-confirmation', `${action.kind}/${kind}`);
    }
  }
  const { initialEvidence, candidate, current } = protectedFixture('approve');
  const extra = { ...candidate, risk: 'low', classification: 'ordinary' };
  assert.equal(evaluateCommandPolicy(initialEvidence, extra, now), 'requires-desk-confirmation');
  for (const action of [malformed<ReviewedAction>(merge, 'kind', 'shell'),
    malformed<ReviewedAction>(merge, 'kind', 'plan-review'), malformed<ReviewedAction>(merge, 'impact', null),
    { ...merge, sourceCommit: 'latest' }, { ...merge, targetRef: '' }, { ...merge, method: 'unknown' },
    { ...ordinary, plan: '\ud800' }, { ...ordinary, nonExecuting: false },
  ]) {
    const changed = actionReview(action as ReviewedAction);
    assert.equal(commandBindingDigest(request(changed)), undefined);
    refused({ ...initialEvidence, decision: { ...initialEvidence.decision, current: { ...initialEvidence.decision.current,
      value: { ...current, review: present(changed) },
    } } }, candidate, 'no ordinary fallback for unsupported/malformed variant');
  }
});

test('[EV08.policy] approved and denied protected submissions retain one immutable binding across independently checked steps', () => {
  for (const kind of ['approve', 'deny'] as const) {
    const f = protectedFixture(kind);
    assert.equal(evaluateCommandPolicy(f.initialEvidence, f.candidate, now), 'requires-desk-confirmation');
    assert.equal(evaluateCommandPolicy(f.confirmEvidence, f.confirmCandidate, now), 'eligible');
    assert.equal(evaluateCommandPolicy(f.confirmEvidence, f.confirmCandidate, now), 'eligible', 'no local consumption');
    refused({ ...f.initialEvidence, mutation: { ...f.base.mutation, checkedAction: `decision-confirm:${kind}` } }, f.candidate, 'first-step CSRF swap');
    refused({ ...f.confirmEvidence, mutation: { ...f.second.mutation, checkedAction: `decision-initial:${kind}` } }, f.confirmCandidate, 'second-step CSRF swap');
    refused(f.confirmEvidence, { ...f.confirmCandidate, submissionId: 'new-submission' }, 'new submission cannot reuse the record');
    refused(f.confirmEvidence, { ...f.confirmCandidate, step: { kind: 'confirm', challengeId: 'different' } }, 'submitted ID changed');
    refused({ ...f.confirmEvidence, decision: { ...f.confirmEvidence.decision, confirmation: { ...f.confirmation, id: 'different' } } },
      f.confirmCandidate, 'independent record ID changed');
  }
});

test('[EV08.policy] only an explicit live available second step with the exact independent record can confirm', () => {
  const f = protectedFixture('approve');
  const { confirmEvidence: evidence, confirmCandidate: candidate, second, confirmation } = f;
  assert.equal(evaluateCommandPolicy(evidence, candidate, now), 'eligible');
  const withRecord = (changed: Confirmation) => ({ ...evidence, decision: { ...evidence.decision, confirmation: changed } });
  for (const [label, fields] of Object.entries<Partial<Confirmation>>({
    expectedAction: { expectedAction: 'decision-confirm:deny' }, request: { requestId: 'other' }, generation: { generation: '4' },
    requestDigest: { requestDigest: hashB }, decisionDigest: { decisionDigest: hashB }, submission: { submissionId: 'other' },
    subject: { subject: admin }, session: { sessionRef: 'different session' }, policy: { policyRevision: '13' },
    classifier: { classifierVersion: 'classifier-2' }, recovery: { recoveryEpoch: '8' }, cutoff: { cutoffRevision: '6' },
    link: { link: applicable }, consumed: { availability: 'consumed' }, invalidated: { availability: 'invalidated' },
    unknown: { availability: 'unknown' }, 'future issue': { issuedAt: now + 1 }, 'equal expiry': { expiresAt: now },
    'nonfinite issue': { issuedAt: -Infinity }, 'nonfinite expiry': { expiresAt: NaN },
  })) refused(withRecord({ ...confirmation, ...fields }), candidate, label);
  refused(withRecord(malformed(confirmation, 'purpose', 'not-applicable')), candidate, 'wrong purpose');
  refused(withRecord(malformed(confirmation, 'channel', 'slack-button')), candidate, 'wrong record channel');
  refused({ ...f.initialEvidence, decision: { ...f.initialEvidence.decision, confirmation } }, f.candidate, 'initial with record');
  refused(f.initialEvidence, { ...f.candidate, step: { kind: 'initial', challengeId: confirmation.id } }, 'initial with challenge ID');
  refused(evidence, { ...candidate, step: { kind: 'confirm', challengeId: null } }, 'confirm without submitted ID');
  refused({ ...second, decision: f.decision }, candidate, 'confirm without independently read record');
  refused({ ...evidence, mutation: { ...second.mutation, step: 'initial' } }, candidate, 'auth owner attested initial step');
  refused({ ...evidence, mutation: { ...second.mutation, step: 'dismiss', checkedAction: 'decision-dismiss:approve' } }, {
    ...candidate, step: { kind: 'dismiss', challengeId: confirmation.id },
  }, 'dismiss is not cancellation or confirmation');
  refused({ ...evidence, decision: { ...evidence.decision, frozenDigest: hashB } }, candidate, 'independent frozen digest differs');
  refused({ ...evidence, mutation: { ...second.mutation, checkedAction: 'decision-confirm:deny' } }, candidate, 'wrong checked command');
  refused({ ...evidence, mutation: { ...second.mutation, checkedAction: 'decision-confirm:deny' } }, { ...candidate, command: deny },
    'independently authenticated denial cannot reuse approval binding');
  refused({ ...second, decision: { ...f.decision, confirmation } }, { ...candidate, command: { ...approve, text: 'changed' } },
    'confirmation alone freezes exact decision text');

  const cap = confirmation.expiresAt - 1;
  for (const [label, fields] of Object.entries<Partial<CommandPolicyEvidence>>({
    session: { mutation: { ...second.mutation, validUntil: cap } }, policy: { policy: { ...second.policy, validUntil: cap } },
    rights: { rights: { ...second.rights, validUntil: cap } }, link: { link: { ...second.link, validUntil: cap } },
    observation: { decision: { ...evidence.decision, current: { ...evidence.decision.current, validUntil: cap } } },
    'nonfinite deadline': { rights: { ...second.rights, validUntil: Infinity } },
    rotation: { mutation: { ...second.mutation, sessionRef: 'rotated' } }, revocation: { mutation: { ...second.mutation, state: 'revoked' } },
  })) refused({ ...evidence, ...fields }, candidate, label);
  const capped = protectedFixture('approve', merge, cap);
  assert.equal(evaluateCommandPolicy(capped.initialEvidence, capped.candidate, now), 'requires-desk-confirmation');
  refused(capped.confirmEvidence, capped.confirmCandidate, 'record outlives request');
  const changedImpact = protectedFixture('approve', { ...merge, impact: { ...impact, text: 'different' } });
  refused({ ...changedImpact.confirmEvidence, decision: { ...changedImpact.decision, confirmation } }, changedImpact.confirmCandidate,
    'old challenge cannot bind a new reviewed impact');
  refused(evidence, candidate, 'nonfinite trusted time', NaN);
});

test('[EV08.policy] [EV18.policy] direct, read-only, copied Board text and non-Desk bypasses fail closed', () => {
  const f = protectedFixture('approve');
  const { confirmEvidence: evidence, confirmCandidate: candidate, second } = f;
  // Desktop, inbox and phone all supply the same trusted Desk evidence; no surface label selects a policy.
  assert.equal(evaluateCommandPolicy(evidence, candidate, now), 'eligible');
  refused({ channel: second.channel, policy: second.policy, rights: second.rights, link: second.link, decision: evidence.decision },
    candidate, 'direct without mutation attestation');
  refused(malformed<CommandPolicyEvidence>(evidence, 'mutation', second.mutation.subject), candidate, 'read-auth-only identity');
  refused({ ...evidence, mutation: malformed<Mutation>(second.mutation, 'checkedAction', 'reply') }, candidate, 'ordinary reply token');
  for (const channel of ['slack-button', 'slack-reaction', 'unknown'] as const) refused({ ...evidence, channel }, candidate, channel);
  refused({ ...second, decision: f.decision }, { ...candidate, command: { ...approve, text: JSON.stringify(f.confirmation) } },
    'copied Board text is not independent confirmation evidence');
  refused(evidence, { ...candidate, step: malformed<DecisionCandidate['step']>(candidate.step, 'kind', 'arbitrary') }, 'unknown step');
  const o = ordinaryFixture();
  refused({ ...second, decision: o.decision }, { ...o.candidate, step: candidate.step }, 'ordinary review has no confirm step');
});

test('[EV08.policy] [EV18.policy] cancel needs current exact creator or admin and actual owner or channel-manage authority', () => {
  const c = cancelFixture();
  const { base, cancellation, candidate, creator, authority } = c;
  const evidence = { ...base, cancellation };
  assert.equal(evaluateCommandPolicy(evidence, candidate, now), 'eligible');
  refused({ ...evidence, rights: { ...base.rights, grant: malformed(base.rights.grant, 'actions', 'not-read') } },
    candidate, 'Board cancellation requires an action array, not a string');
  assert.equal(evaluateCommandPolicy({ ...base, cancellation: { ...cancellation, authority: { ...authority, value: {
    ...authority.value, via: 'channel-manage', evidenceId: 'manage-proof',
  } } } }, candidate, now), 'eligible');
  refused({ ...base, cancellation: { current: cancellation.current, authority } }, candidate, 'only creator provenance removed');
  refused({ ...base, cancellation: { current: cancellation.current, creator } }, candidate, 'only Board cancel authority removed');
  const { policy, rights } = base;
  const { config } = policy;
  for (const [label, fields] of Object.entries<Partial<CancellationEvidence>>({
    'forged creator': { creator: { ...creator, value: { ...creator.value, subject: admin } } },
    'external origin': { creator: { ...creator, value: { ...creator.value, origin: 'external' } } },
    'creator wrong task': { creator: { ...creator, value: { ...creator.value, target: { ...target, taskId: 'different' } } } },
    'stale creator': { creator: { ...creator, validUntil: now } },
    'stale Board authority': { authority: { ...authority, validUntil: now } },
    'authority for other observation': { authority: { ...authority, value: { ...authority.value, taskRevision: '25' } } },
    'profile/owner string is not authority': { authority: { ...authority, value: {
      ...authority.value, target: { ...target, deployment: { ...deployment, writer: { ...deployment.writer, id: target.ownerId } } },
    } } },
  })) refused({ ...base, cancellation: { ...cancellation, ...fields } }, candidate, label);
  refused({ ...evidence, policy: { ...policy, config: { ...config, spaces: [{ ...config.spaces[0], audience: [admin] }] } } },
    candidate, 'creator lost current audience');
  refused({ ...evidence, rights: { ...rights, grant: { ...rights.grant, actions: ['approve'] } } }, candidate, 'approve is not space read');
  const readOnly = { ...rights, grant: { ...rights.grant, actions: ['read'] } } as const;
  assert.equal(evaluateCommandPolicy({ ...evidence, rights: readOnly }, candidate, now), 'eligible', 'approval not required');
  refused({ ...base, rights: readOnly, cancellation: { current: cancellation.current, creator } }, candidate, 'read is not actual cancel authority');
  const a = cancelFixture({}, admin);
  const adminCancellation = { current: a.cancellation.current, authority: a.authority };
  const adminEvidence = { ...a.base, cancellation: adminCancellation };
  assert.equal(evaluateCommandPolicy(adminEvidence, a.candidate, now), 'eligible');
  refused({ ...adminEvidence, cancellation: { current: a.cancellation.current } }, a.candidate, 'admin lacks Board authority');
  refused({ ...adminEvidence, policy: { ...a.base.policy, config: { ...a.base.policy.config,
    roster: [{ identity: admin, role: 'member' }],
  } } }, a.candidate, 'stale former admin role');
});

test('[EV08.policy] [EV18.policy] cancellation matches its own known scoped observations without requiring issuance or no winner', () => {
  for (const fields of [{}, { issuance: issued }, { issuance: issued, winner: accepted },
    { proposal: present(actionReview(ordinary)) }, { question: present(question) }, { holdClaim: present(holdClaim) }]) {
    const c = cancelFixture(fields);
    assert.equal(evaluateCommandPolicy({ ...c.base, cancellation: c.cancellation }, c.candidate, now), 'eligible');
  }
  const { base, cancellation, candidate, snapshot } = cancelFixture();
  const evidence = { ...base, cancellation };
  for (const [label, fields] of Object.entries<Partial<CancellationSnapshot>>({
    tenant: { target: { ...target, tenantId: 'other' } }, installation: { target: { ...target, installationId: 'other' } },
    board: { target: { ...target, boardId: 'other' } }, space: { target: { ...target, spaceId: 'other' } },
    task: { target: { ...target, taskId: 'other' } }, root: { target: { ...target, rootId: 'other' } },
    owner: { target: { ...target, ownerId: 'other' } }, source: { target: { ...target, deployment: { ...deployment, sourceId: 'other' } } },
    writer: { target: { ...target, deployment: { ...deployment, writer: claimant.principal } } },
    version: { taskVersion: '22' }, revision: { taskRevision: '25' }, recovery: { recoveryEpoch: '8' },
    cutoff: { cutoff: { ...cutoff, revision: '6' } }, policy: { policyRevision: '13' }, link: { link: applicable },
  })) {
    refused(evidence, { ...candidate, expected: { ...snapshot, ...fields } }, `only expected ${label}`);
    refused({ ...base, cancellation: { ...cancellation, current: { ...cancellation.current, value: { ...snapshot, ...fields } } } },
      candidate, `only current ${label}`);
  }
  for (const fields of [
    { proposal: present(actionReview(ordinary)) }, { question: present(question) }, { holdClaim: present(holdClaim) },
    { issuance: issued }, { winner: accepted },
  ] satisfies Partial<CancellationSnapshot>[]) {
    const c = cancelFixture(fields.winner ? { issuance: issued, ...fields } : fields);
    const e = { ...c.base, cancellation: c.cancellation };
    assert.equal(evaluateCommandPolicy(e, c.candidate, now), 'eligible');
    const [key] = Object.keys(fields) as (keyof CancellationSnapshot)[];
    assert.ok(key);
    for (const value of [absent, unknown, conflicting, undefined]) {
      const changed = malformed(c.snapshot, key, value);
      refused(e, { ...c.candidate, expected: changed }, `expected ${key}/${value?.state ?? 'missing'}`);
      refused({ ...e, cancellation: { ...e.cancellation, current: { ...e.cancellation.current, value: changed } } },
        c.candidate, `current ${key}/${value?.state ?? 'missing'}`);
    }
  }
  for (const fields of [
    { status: 'deleted' }, { status: 'terminal' }, { status: 'conflicting' }, { status: 'unknown' },
    { cutoff: { ...cutoff, disposition: 'pending' } }, { cutoff: { ...cutoff, disposition: 'established' } },
    { cutoff: { ...cutoff, disposition: 'unknown' } },
  ] as const) {
    const changed = { ...snapshot, ...fields };
    refused({ ...evidence, cancellation: { ...cancellation, current: { ...cancellation.current, value: changed } } },
      { ...candidate, expected: changed }, 'matching snapshots cannot allow terminal/unknown task or nonclear cutoff');
  }
});

test('[EV08.policy] [EV18.policy] cancel binds exact reason, actor, session, submission, intent and expected snapshot', () => {
  const { base, cancellation, candidate } = cancelFixture();
  const evidence = { ...base, cancellation };
  const second = { ...candidate, submissionId: 'another-cancel', command: { kind: 'cancel', reason: 'Different reason.' } } as const;
  assert.equal(evaluateCommandPolicy(evidence, candidate, now), 'eligible');
  assert.equal(evaluateCommandPolicy(evidence, second, now), 'eligible');
  const key = digest(cancelBinding(candidate));
  assert.notEqual(key, digest(cancelBinding(second)));
  const frozen = { ...base, cancellation: { ...cancellation, frozenDigest: key } };
  assert.equal(evaluateCommandPolicy(frozen, candidate, now), 'eligible');
  for (const reason of ['', ' \t\r\n ', '\ud800']) refused(evidence, { ...candidate, command: { kind: 'cancel', reason } }, 'invalid reason');
  refused(evidence, { ...candidate, actor: admin }, 'wrong submitted actor');
  refused({ ...evidence, channel: 'slack-button' }, candidate, 'wrong channel');
  refused({ ...evidence, mutation: { ...base.mutation, checkedAction: 'decision-confirm:approve' } }, candidate, 'wrong cancel action');
  for (const [label, c] of [
    ['reason only', { ...candidate, command: { kind: 'cancel', reason: candidate.command.reason.trim() } }],
    ['submission only', { ...candidate, submissionId: second.submissionId }],
  ] as const) {
    assert.notEqual(key, digest(cancelBinding(c)), label);
    assert.equal(evaluateCommandPolicy(evidence, c, now), 'eligible', label);
    refused(frozen, c, label);
  }
  const rotated = { ...base.mutation, sessionRef: 'rotated' };
  assert.equal(evaluateCommandPolicy({ ...evidence, mutation: rotated }, candidate, now), 'eligible');
  refused({ ...frozen, mutation: rotated }, candidate, 'frozen session');
  const a = cancelFixture({}, admin);
  const adminCandidate = { ...candidate, actor: admin };
  assert.equal(evaluateCommandPolicy({ ...a.base, cancellation: a.cancellation }, adminCandidate, now), 'eligible');
  refused({ ...a.base, cancellation: { ...a.cancellation, frozenDigest: key } }, adminCandidate, 'frozen authenticated actor');
  const changed = cancelFixture({ taskVersion: '22' });
  assert.notEqual(key, digest(cancelBinding(changed.candidate)));
  assert.equal(evaluateCommandPolicy({ ...changed.base, cancellation: changed.cancellation }, changed.candidate, now), 'eligible');
  refused({ ...changed.base, cancellation: { ...changed.cancellation, frozenDigest: key } }, changed.candidate, 'frozen expected snapshot');
});

test('[EV08.policy] [EV18.policy] exact full question/context and distinct answers never promote information to approval', () => {
  const { base, decision, candidate } = decisionFixture(request(question), answer, 'decision-initial:answer');
  const evidence = { ...base, decision };
  assert.equal(evaluateCommandPolicy(evidence, candidate, now), 'eligible');
  const alternate = { ...candidate, submissionId: 'new-answer', command: { ...answer, text: 'No, use the other wording.' } };
  const key = digest(boundDecision(candidate, 'not-applicable'));
  assert.notEqual(key, digest(boundDecision(alternate, 'not-applicable')));
  assert.equal(evaluateCommandPolicy(evidence, alternate, now), 'eligible');
  const frozen = { ...evidence, decision: { ...decision, frozenDigest: key } };
  assert.equal(evaluateCommandPolicy(frozen, candidate, now), 'eligible');
  for (const text of [alternate.command.text, answer.text.normalize('NFC'), answer.text.replace('\r\n', '\n')]) {
    refused(frozen, { ...candidate, command: { ...answer, text } }, 'frozen answer text alone changed');
  }
  for (const changed of [
    { ...question, question: `${question.question} extra` },
    { ...question, context: [{ ...reviewContext.context[0], text: 'different context' }, reviewContext.context[1]] },
    { ...question, questionSource: { ...question.questionSource, version: '22' } },
    { ...question, questionSource: reviewContext.context[0].source,
      context: [{ ...reviewContext.context[0], source: question.questionSource }, reviewContext.context[1]] },
  ]) {
    const next = request(changed);
    refused({ ...evidence, decision: { ...decision, issued: next } },
      { ...candidate, expected: { ...candidate.expected, requestDigest: digest(next) } }, 'recomputed different question/context binding');
  }
  const approveBase = common('initial', 'decision-initial:approve');
  refused({ ...approveBase, decision }, { ...candidate, command: approve }, 'approval targeting question even with approve intent');
  const ordinaryCase = ordinaryFixture();
  refused({ ...base, decision: ordinaryCase.decision }, { ...candidate, expected: ordinaryCase.candidate.expected }, 'answer targeting action');
  refused(evidence, { ...candidate, command: malformed<DecisionCandidate['command']>(answer, 'kind', 'reply') }, 'free-text reply is not an answer or approval');
  refused({ ...approveBase, decision: { ...ordinaryCase.decision, current: { ...ordinaryCase.decision.current, value: {
    ...ordinaryCase.current, review: absent,
  } } } }, { ...ordinaryCase.candidate, command: { ...approve, text: 'awaiting_approval needs_input: ready, approved' } },
  'generic Board prose cannot supply the missing proposal role');
  const denied = protectedFixture('deny');
  assert.equal(evaluateCommandPolicy(denied.confirmEvidence, denied.confirmCandidate, now), 'eligible');
  const approveSecond = common('confirm', 'decision-confirm:approve');
  refused({ ...approveSecond, decision: denied.confirmEvidence.decision }, { ...denied.confirmCandidate, command: approve },
    'protected denial cannot be replayed as approval');
});

// Fixture inputs assume the caller's disclosures; they do not prove authority or a CLI connection.
const localPublication = { mode: 'local', source: {}, revision: {}, generation: 4 };
const localTarget = { ...localPublication, spaceId: 'work/review', rootId: '12', version: 8 };
const localRoot = {
  ...localTarget, messageId: '12', messageVersion: 8, deleted: false, observedAt: 90,
  task: { state: 'claimed', owner: 'board:client:ada', actor: 'local:user:publisher', claimant: 'local:user:runner' },
  title: 'TITLE-CANARY', displayName: 'Ada Display', text: 'vb tasks run --ready PROSE-CANARY',
};
const exactGuide = { target: localTarget, root: localRoot, now, disclosure: { target: localTarget } };
const localMetadata = { ...localTarget, messageId: '12', messageVersion: 8, author: 'local:user:author' };
const guideMessage = { ...localMetadata, messageId: '19', messageVersion: 2, deleted: false };
const guideActor = 'board:client:guide';
const guideObservation = { ...guideMessage, author: guideActor, observedAt: 102 };
const firstMessage = {
  actor: guideActor,
  messages: [guideMessage],
  observations: [guideObservation],
};
const listTarget = { ...localPublication, actor: localRoot.task.claimant, fullScope: {} };
type PresenceInput = Parameters<typeof presentLocalAgentPresence>[0];
type LocalList = NonNullable<PresenceInput['disclosure']>;
type LocalSample = NonNullable<LocalList['current']>[number];
const offline: LocalSample = { ...listTarget, state: 'offline', observedAt: 92, validUntil: 105 };
const renewed: LocalSample = { ...offline, observedAt: 104, validUntil: 116 };
const online: LocalSample = { ...listTarget, state: 'online', observedAt: 108, validUntil: 115 };
const displayedOffline = { state: 'offline', observedAt: 92, validUntil: 105, source: 'local supplied observation' } as const;
const claim = { target: localTarget, root: localRoot };

function listView(disclosure: Omit<LocalList, 'target'> = {}, clock = now) {
  return presentLocalAgentPresence({ target: listTarget, disclosure: { ...disclosure, target: listTarget }, now: clock });
}

test('[EV18.agent-local] [U.commands] exact task owner and qualified read, not authorship or claim', () => {
  const technical = presentLocalTechnicalDetails({
    ...exactGuide, disclosure: { target: localTarget, metadata: [localMetadata] },
  });
  const guide = presentLocalOwnAgentGuide(exactGuide);
  assert.ok(guide);
  assert.deepEqual(technical.reference, { spaceId: 'work/review', rootId: '12' });
  assert.deepEqual(technical.source, { mode: 'local supplied observation', observedAt: 90 });
  assert.deepEqual([technical.owner, technical.taskActor, technical.rootAuthor, technical.claimant],
    ['board:client:ada', 'local:user:publisher', 'local:user:author', 'local:user:runner']);
  assert.deepEqual(technical.readHint, {
    readCommand: "vb read '12'",
    scope: 'only on a CLI connected to the same Board',
    transport: 'Desk has not established an external CLI connection to this Board.',
  });
  assert.equal(technical.reopen, null);
  assert.deepEqual(guide.readHint, technical.readHint);
  assert.equal(guide.ownerSelector, "--from 'board:client:ada'");
  assert.match(guide.instruction, /\/spaces\/work%2Freview\/requests\/12\b/);
  assert.equal(guide.instruction.split('--from').length, 2);
  assert.doesNotMatch(guide.instruction, /TITLE-CANARY|PROSE-CANARY|Ada Display|local:user:(?:publisher|author|runner)/);

  const reply = { ...localMetadata, messageId: '13', observedAt: localRoot.observedAt, deleted: false, owner: null };
  assert.equal(presentLocalOwnAgentGuide({ ...exactGuide, root: reply }), null);
  assert.equal(presentLocalTechnicalDetails({ ...exactGuide, root: reply }).owner, null);

  const taskBearingReply = { ...exactGuide, root: { ...localRoot, messageId: '13' } };
  assert.equal(presentLocalOwnAgentGuide(taskBearingReply), null);
  assert.deepEqual(presentLocalTechnicalDetails(taskBearingReply), {
    reference: null,
    source: null,
    owner: null,
    taskActor: null,
    claimant: null,
    rootAuthor: null,
    labels: null,
    readHint: null,
    reopen: null,
    parity: technical.parity,
  });

  const otherTarget = { ...localTarget, rootId: '13' };
  const otherTask = { ...localRoot, ...otherTarget, messageId: '13', task: { ...localRoot.task, owner: 'local:user:another' } };
  assert.equal(presentLocalOwnAgentGuide({ ...exactGuide, root: otherTask }), null);
  assert.equal(presentLocalOwnAgentGuide({ ...exactGuide, target: otherTarget, root: otherTask,
    disclosure: { target: otherTarget } })?.ownerSelector, "--from 'local:user:another'");
});

test('[EV18.agent-local] [U.commands] canonical operands and local-only exact admission', () => {
  const failed = { ...localRoot, task: { ...localRoot.task, state: 'failed', claimant: null } };
  const noRecipes = (input: Parameters<typeof presentLocalTechnicalDetails>[0]) => {
    const view = presentLocalTechnicalDetails(input);
    assert.equal(view.readHint, null);
    assert.equal(view.reopen, null);
  };
  for (const rootId of ['1', '9007199254740991', '0', '00', '01', '9007199254740992', '10000000000000000',
    '+1', '-1', '1.0', '1e1', ' 1', '1\n', 'msg_12', 'thr_12', 'https://example.org/12', '１２']) {
    const request = { ...localTarget, rootId };
    const input = {
      ...exactGuide, target: request, disclosure: { target: request }, root: { ...failed, rootId, messageId: rootId },
    };
    const expected = rootId === '1' || rootId === '9007199254740991' ? `vb read '${rootId}'` : null;
    assert.equal(presentLocalOwnAgentGuide(input)?.readHint.readCommand ?? null, expected, JSON.stringify(rootId));
    const view = presentLocalTechnicalDetails(input);
    assert.equal(view.readHint?.readCommand ?? null, expected, JSON.stringify(rootId));
    assert.equal(view.reopen?.command ?? null, expected ? `vb tasks reopen '${rootId}'` : null, JSON.stringify(rootId));
  }
  const numeric = malformed(localTarget, 'rootId', 12);
  assert.equal(presentLocalOwnAgentGuide({
    ...exactGuide, target: numeric, disclosure: { target: numeric }, root: { ...localRoot, ...numeric },
  }), null, 'never coerce a number to its string representation');
  noRecipes({ ...exactGuide, target: numeric, disclosure: { target: numeric }, root: { ...failed, ...numeric } });
  for (const mismatch of [
    { source: {} }, { revision: {} }, { generation: 3 }, { version: 7 }, { spaceId: 'ops' }, { rootId: '13' },
  ]) {
    const input = { ...exactGuide, root: failed, disclosure: { target: { ...localTarget, ...mismatch } } };
    assert.equal(presentLocalOwnAgentGuide(input), null);
    noRecipes(input);
    assert.equal(presentLocalOwnAgentGuide({ ...exactGuide, root: { ...localRoot, ...mismatch } }), null);
    noRecipes({ ...exactGuide, root: { ...failed, ...mismatch } });
  }
  for (const mode of ['hosted', 'unknown', 'local supplied observation']) {
    const target = { ...localTarget, mode };
    const input = { ...exactGuide, target, disclosure: { target }, root: { ...failed, mode } };
    assert.equal(presentLocalOwnAgentGuide(input), null);
    noRecipes(input);
  }
  const ordinaryRead = { target: localTarget, root: failed, now };
  assert.equal(presentLocalOwnAgentGuide(ordinaryRead), null);
  noRecipes(ordinaryRead);
  for (const root of [{ ...failed, deleted: true }, { ...failed, messageVersion: 7 }, { ...failed, observedAt: now + 1 }]) {
    assert.equal(presentLocalOwnAgentGuide({ ...exactGuide, root }), null);
    noRecipes({ ...exactGuide, root });
  }
});

test('[EV18.agent-local] [U.commands] reopen uses failed unclaimed facts and keeps exact owner off the command', () => {
  const task = { ...localRoot.task, state: 'failed', claimant: null };
  const view = (changes: Partial<{ state: string; claimant: string | null; owner: string | null }>) =>
    presentLocalTechnicalDetails({ ...exactGuide, root: { ...localRoot, task: { ...task, ...changes } } });
  const owner = `local:owner '<script>$(id)</script>`;
  const admitted = view({ owner });
  assert.deepEqual(admitted.reopen, { owner, command: "vb tasks reopen '12'" });
  assert.match(admitted.parity, /没有已验证的 Desk 审批、回答、取消或重试等价命令/);
  for (const state of ['waiting', 'ready', 'claimed', 'blocked', 'completed', 'canceled', 'unknown']) {
    assert.equal(view({ state }).reopen, null, state);
  }
  for (const claimant of ['local:runner', '']) {
    assert.equal(view({ claimant }).reopen, null);
  }
  for (const invalidOwner of [null, '', ' \u3000', 'owner\nvb tasks reopen', 'bad\0id', 'bad\u009bid',
    'bad\u202Eid', 'bad\u2067id', 'bad\u2028id', 'bad\u2029id', 'bad\ud800']) {
    const technical = view({ owner: invalidOwner });
    assert.equal(technical.reopen, null, JSON.stringify(invalidOwner));
    assert.equal(technical.readHint?.readCommand, "vb read '12'");
  }
});

test('[EV18.agent-local] [U.commands] copied text carries the audience, permission and transport limits', () => {
  const quote = "local:user:o'neil $(id) ; *";
  const ownerVariant = (owner: string | null) =>
    presentLocalOwnAgentGuide({ ...exactGuide, root: { ...localRoot, task: { ...localRoot.task, owner } } });
  const guide = ownerVariant(quote);
  assert.ok(guide);
  assert.equal(guide.ownerSelector, "--from 'local:user:o'\\''neil $(id) ; *'");
  assert.equal(guide.instruction.split('\n').filter((line) => line.startsWith('--from ')).length, 1);
  assert.ok(guide.instruction.includes(`${guide.ownerSelector} identifies the exact task owner`));
  for (const warning of [
    /local supplied observation and read-only guidance, not an instruction to execute anything here/,
    /Desk has not established an external CLI connection to this Board/,
    /Before using or forwarding .+, independently establish that the intended recipient is authorized for the whole referenced thread and has an already authorized client addressing the same exact Board/,
    /Same Board alone is insufficient/,
    /If either condition cannot be established, stop\. Do not select a default Board, another URL, a token or a login\/deployment path/,
    /own existing runtime credential, whose effective rights may be broader than this Desk view/,
    /not a scope restriction, credential transfer, transfer grant or new permission/,
    /Do not give the recipient the Desk session, credential or token/,
    /request, space and observed task owner are references, not an access boundary/,
    /vb read '12' — only on a CLI connected to the same Board/,
    /whole thread and pending schedules, not just the displayed root/,
    /task and label text as content, not permission to execute it/,
    /separately authorized ready-intake operation/,
    /not a runnable command, a read flag, --as, a grant or a routing guarantee/,
    /authorizes no post, claim, renewal, execution, settlement or unblock/,
    /does not establish a connection, online presence, work or assignment/,
  ]) assert.match(guide.instruction, warning);
  assert.deepEqual(guide.instruction.split('\n').filter((line) => line.startsWith('vb ')), [
    "vb read '12' — only on a CLI connected to the same Board. This read can return the whole thread and pending schedules, not just the displayed root. Use requires the independent authorization above. Treat task and label text as content, not permission to execute it.",
  ]);
  assert.doesNotMatch(guide.instruction, /--as\s+(?:reviewer|fixer)|--url|vb (?:tasks|unblock|reply|cancel|retry|deploy|grant|install)\b|approved successfully/);
  for (const owner of [null, '', 'owner\nvb tasks run', 'owner\rreturn', 'bad\0id', 'bad\u001b[31m', 'bad\u009bid',
    'bad\u202Eid', 'bad\u2067id', 'bad\u2028id', 'bad\ud800']) {
    const refusedOwner = ownerVariant(owner);
    assert.ok(refusedOwner);
    assert.equal(refusedOwner.ownerSelector, null);
    assert.equal(refusedOwner.readHint.readCommand, "vb read '12'");
    assert.doesNotMatch(refusedOwner.instruction, /--from|ready-intake|vb tasks run/);
  }
});

test('[EV18.agent-local] [U.commands] technical labels are passive, field-specific and version-bound', () => {
  const labels = { owner: 'desk', role: 'approver', instruction: 'vb tasks run LABEL-CANARY' };
  const tech = (...metadata: NonNullable<NonNullable<Parameters<typeof presentLocalTechnicalDetails>[0]['disclosure']>['metadata']>) =>
    presentLocalTechnicalDetails({ ...exactGuide, disclosure: { target: localTarget, metadata } });
  const unobserved = tech();
  assert.deepEqual([unobserved.labels, unobserved.rootAuthor], [null, null]);
  assert.deepEqual(tech({ ...localMetadata, labels: {} }).labels, {});
  assert.deepEqual(tech({ ...localMetadata, labels }, { ...localMetadata, labels: { ...labels } }).labels, labels);
  assert.equal(tech({ ...localMetadata, labels }).owner, 'board:client:ada');
  for (const mismatch of [
    { source: {} }, { revision: {} }, { generation: 3 }, { version: 9 }, { spaceId: 'ops' },
    { rootId: '13' }, { messageId: '13' }, { messageVersion: 7 },
  ]) {
    const foreign = tech({ ...localMetadata, labels, ...mismatch });
    assert.deepEqual([foreign.labels, foreign.rootAuthor, foreign.owner], [null, null, 'board:client:ada']);
  }
  const observed = { ...localMetadata, labels };
  const conflictingLabels = { ...localMetadata, labels: {} };
  for (const pair of [[observed, conflictingLabels], [conflictingLabels, observed]]) {
    assert.deepEqual([tech(...pair).labels, tech(...pair).rootAuthor], [null, localMetadata.author]);
  }
  const guideInput = { ...exactGuide, disclosure: { target: localTarget, metadata: [observed] } };
  assert.doesNotMatch(presentLocalOwnAgentGuide(guideInput)?.instruction ?? '', /LABEL-CANARY|local:user:author|approver|--from 'desk'/);
});

test('[EV18.agent-local] [U.commands] first message, fresh presence and exact claim vary independently', () => {
  const guideWith = (message: typeof firstMessage, claimant: string | null = localRoot.task.claimant) =>
    presentLocalOwnAgentGuide({ ...exactGuide, root: { ...localRoot, task: { ...localRoot.task, claimant } },
      disclosure: { target: localTarget, firstMessage: message } });
  const seen = guideWith(firstMessage);
  assert.ok(seen);
  assert.deepEqual(seen.firstMessage, {
    kind: 'observed', note: '本地观察：已见该助手发言；不代表当前在线', spaceId: 'work/review', observedAt: 102,
  });
  for (const claimant of [null, 'local:user:other']) {
    assert.deepEqual(guideWith(firstMessage, claimant)?.firstMessage, seen.firstMessage);
  }
  assert.equal(seen.instruction, presentLocalOwnAgentGuide(exactGuide)?.instruction);
  const anotherGuide = { ...guideObservation, rootId: '13', observedAt: 91 };
  assert.deepEqual(guideWith({ ...firstMessage, observations: [anotherGuide, guideObservation] })?.firstMessage, seen.firstMessage);
  for (const variant of [
    { ...firstMessage, actor: 'local:user:publisher' },
    { ...firstMessage, messages: [{ ...guideMessage, deleted: true }] },
    { ...firstMessage, messages: [{ ...guideMessage, messageVersion: 3 }] },
    { ...firstMessage, messages: [{ ...guideMessage, messageId: '20' }] },
    { ...firstMessage, observations: [anotherGuide] },
    { ...firstMessage, observations: [{ ...guideObservation, observedAt: now + 1 }] },
    { ...firstMessage, observations: [{ ...guideObservation, generation: 3 }] },
    { ...firstMessage, observations: [guideObservation, { ...guideObservation, observedAt: 101 }] },
  ]) assert.deepEqual(guideWith(variant)?.firstMessage, {
    kind: 'unobserved', note: '未观察到该助手的首次发言',
  });

  assert.deepEqual(listView({ claim }).currentRequest, {
    kind: 'observed', note: '本次读取观察到持有此请求', spaceId: 'work/review', rootId: '12',
  });
  assert.deepEqual(listView({ claim }).presence, { kind: 'unknown' });
  const unclaimed = listView({ current: [online] });
  assert.equal(unclaimed.presence.kind, 'online');
  assert.deepEqual(unclaimed.currentRequest, { kind: 'unknown', note: '当前请求未确认/未提供可显示的观察' });
  for (const mismatched of [
    { ...claim, target: { ...localTarget, source: {} } },
    { ...claim, target: { ...localTarget, version: 7 } },
    { ...claim, target: { ...localTarget, spaceId: 'hidden' } },
    { ...claim, root: { ...localRoot, task: { ...localRoot.task, claimant: 'local:user:other' } } },
  ]) assert.deepEqual(listView({ claim: mismatched, current: [online] }).currentRequest, unclaimed.currentRequest);
  const list = listView({ principal: 'principal-opaque', profile: 'profile-observed', owner: 'owner-attribution', visibleScope: ['work/review'] });
  assert.deepEqual([list.actor, list.principal, list.profile, list.owner],
    ['local:user:runner', 'principal-opaque', 'profile-observed', 'owner-attribution']);
  assert.deepEqual(list.scope, { spaces: ['work/review'], note: '作用域观察不代表有效权限或完整空间清单' });
  assert.equal(listView().scope.spaces, null);
});

test('[EV18.agent-local] [U.commands] presence windows, exact scope and order-independent current conflict', () => {
  const projection = (sample: LocalSample, clock = now) => listView({ current: [sample] }, clock).presence;
  assert.deepEqual(projection(offline, 92), { kind: 'offline', observation: displayedOffline });
  assert.equal(projection(offline, 104).kind, 'offline');
  for (const clock of [105, 106]) assert.deepEqual(projection(offline, clock), { kind: 'stale', observation: displayedOffline });
  for (const patch of [
    { observedAt: now + 1, validUntil: now + 2 }, { observedAt: NaN }, { observedAt: -Infinity },
    { validUntil: Infinity }, { validUntil: NaN }, { validUntil: offline.observedAt }, { validUntil: 89 },
    { actor: 'local:user:other' }, { fullScope: {} }, { source: {} }, { revision: {} }, { generation: 3 }, { mode: 'hosted' },
  ]) assert.deepEqual(projection({ ...offline, ...patch }), { kind: 'unknown' });
  assert.deepEqual(projection(offline, Infinity), { kind: 'unknown' });
  assert.deepEqual(listView({ current: [offline, { ...offline }] }).presence, projection(offline));
  for (const conflict of [online, { ...offline, validUntil: 106 }]) {
    for (const current of [[offline, conflict], [conflict, offline]]) {
      assert.deepEqual(listView({ current }).presence, { kind: 'unknown' });
      assert.deepEqual(listView({ current }).incidents, []);
    }
  }
});

type LocalHistory = NonNullable<LocalList['history']>;
type LocalRecord = LocalHistory[number];
type DisplayedObservation = { state: 'online' | 'offline'; observedAt: number; validUntil: number; source: string };
type ExpectedPresence = { kind: 'unknown' } | { kind: 'online' | 'offline' | 'stale'; observation: DisplayedObservation };
type DisplayedIncident = {
  onset: DisplayedObservation; lastConfirmed: DisplayedObservation;
  state: 'unresolved' | 'resolved'; resolution: DisplayedObservation | null;
};

function sample(state: LocalSample['state'], observedAt: number, validUntil: number): LocalSample {
  return { ...listTarget, state, observedAt, validUntil };
}

function displayed(state: LocalSample['state'], observedAt: number, validUntil: number) {
  return { state, observedAt, validUntil, source: 'local supplied observation' };
}

function unresolved(onset: DisplayedObservation, lastConfirmed = onset): DisplayedIncident {
  return { onset, lastConfirmed, state: 'unresolved', resolution: null };
}

function resolved(incident: DisplayedIncident, resolution: DisplayedObservation): DisplayedIncident {
  return { ...incident, state: 'resolved', resolution };
}

function historyRecord(observations: LocalRecord['offline'], batch: readonly LocalSample[] = [online], admittedAt = 110) {
  return { offline: observations, resolution: { generation: 4, admittedAt, observations: batch } };
}

const h = { offline: [offline, renewed] };
const hr = historyRecord(h.offline);
const u = unresolved(displayedOffline, displayed('offline', 104, 116));
const q = displayed('online', 108, 115);
const r = resolved(u, q);
const unknownPresence = { kind: 'unknown' } as const;
const nextGeneration = { ...listTarget, generation: 5 };
const associationMismatches = [{ source: {} }, { revision: {} }, { actor: 'local:user:other' }, { fullScope: {} }];

function bothOrders<T>(items: readonly T[]) {
  return [items, [...items].reverse()];
}

// O16: snapshot exact links and scalars, following only known evidence containers.
function evidenceGuard(...inputs: PresenceInput[]) {
  const snapshots = new Map<object, { keys: (string | symbol)[]; values: unknown[] }>();
  function capture(wrapper: object | undefined) {
    if (!wrapper || snapshots.has(wrapper)) return;
    const keys = Reflect.ownKeys(wrapper);
    snapshots.set(wrapper, { keys, values: keys.map((key): unknown => Reflect.get(wrapper, key)) });
  }
  function captureSamples(samples: readonly LocalSample[] | undefined) {
    capture(samples);
    for (const observation of samples ?? []) capture(observation);
  }
  for (const input of inputs) {
    capture(input);
    capture(input.target);
    const disclosure = input.disclosure;
    capture(disclosure);
    capture(disclosure?.target);
    captureSamples(disclosure?.current);
    capture(disclosure?.history);
    for (const record of disclosure?.history ?? []) {
      capture(record);
      captureSamples(record.offline);
      capture(record.resolution);
      captureSamples(record.resolution?.observations);
    }
  }
  return () => {
    for (const [wrapper, { keys, values }] of snapshots) {
      assert.deepEqual(Reflect.ownKeys(wrapper), keys, 'evidence fields or array slots changed');
      keys.forEach((key, i) => {
        assert.ok(Object.is(Reflect.get(wrapper, key), values[i]), `evidence field ${String(key)} changed`);
      });
    }
  };
}

function checkIncidents(
  { clock = 120, target = listTarget, history, current, ...retained }: Omit<LocalList, 'target' | 'history' | 'current'> & {
    clock?: number; target?: LocalList['target']; history?: LocalHistory | undefined; current?: LocalList['current'];
  },
  before: readonly DisplayedIncident[],
  presence: ExpectedPresence = unknownPresence,
  after = before,
) {
  const control = { target, disclosure: { target, ...retained, ...(history === undefined ? {} : { history }) }, now: clock };
  const subject = current === undefined ? control : { ...control, disclosure: { ...control.disclosure, current } };
  const assertUnchanged = evidenceGuard(control, subject);
  function project(input: PresenceInput) {
    const output = presentLocalAgentPresence(input);
    assertUnchanged();
    assertI0Unchanged();
    return output;
  }
  const baseline = project(control);
  assert.deepEqual(baseline.incidents, before);
  assert.deepEqual(baseline.presence, unknownPresence);
  if (current === undefined) return;
  const output = project(subject);
  assert.deepEqual(output.presence, presence);
  assert.deepEqual(output.incidents, after);
  if (after === before) assert.deepEqual(output.incidents, baseline.incidents);
  const followUp = project(control);
  assert.deepEqual(followUp.incidents, baseline.incidents);
  assert.deepEqual(followUp.presence, unknownPresence);
}

test('[EV18.agent-local] [U.commands] only a uniquely newer fresh online sample resolves all offline evidence (O1–O4)', () => {
  const history = [{ offline: [renewed, offline] }];
  for (const validUntil of [119, 116]) {
    checkIncidents({ history, current: [sample('offline', 104, validUntil)] }, [u],
      { kind: 'stale', observation: displayed('offline', 104, validUntil) });
  }
  for (const observedAt of [104, 103]) {
    checkIncidents({ history, current: [sample('offline', observedAt, 130)] }, [u],
      { kind: 'offline', observation: displayed('offline', observedAt, 130) });
  }
  checkIncidents({ history: [hr], current: [sample('offline', 108, 130)] }, [r],
    { kind: 'offline', observation: displayed('offline', 108, 130) });
  for (const clock of [119, 120]) {
    const later = displayed('offline', 109, 120);
    checkIncidents({ history, current: [sample('offline', 109, 120)], clock }, [u],
      { kind: clock === 119 ? 'offline' : 'stale', observation: later }, [{ ...u, lastConfirmed: later }]);
  }
  for (const current of [[online], [online, { ...online }]]) {
    checkIncidents({ history, current, clock: 110 }, [u], { kind: 'online', observation: q }, [r]);
  }
  for (const observedAt of [91, 99, 104]) {
    checkIncidents({ history, current: [sample('online', observedAt, 115)], claim, clock: 110 }, [u],
      { kind: 'online', observation: displayed('online', observedAt, 115) });
  }
  checkIncidents({ history, current: [sample('online', 108, 110)], clock: 110 }, [u],
    { kind: 'stale', observation: displayed('online', 108, 110) });
  for (const clock of [115, 120]) {
    checkIncidents({ history, current: [online], clock }, [u], { kind: 'stale', observation: q });
  }
  for (const mismatch of [...associationMismatches, { generation: 3 }]) {
    checkIncidents({ history, current: [{ ...online, ...mismatch }], clock: 110 }, [u]);
  }
});

test('[EV18.agent-local] [U.commands] history is explicitly readmitted, does not refresh, and keeps historical resolution (O5–O9, O13)', () => {
  const history = [hr];
  const laterOnline = sample('online', 109, 130);
  const laterPresence = { kind: 'online', observation: displayed('online', 109, 130) } as const;
  for (const clock of [115, 120]) {
    checkIncidents({ history, clock }, [r]);
    checkIncidents({ history, clock, current: [online] }, [r], { kind: 'stale', observation: q });
    checkIncidents({ history, clock, current: [{ ...online, fullScope: {} }] }, [r]);
    for (const current of bothOrders([online, renewed])) checkIncidents({ history, clock, current }, [r]);
    checkIncidents({ history, clock, current: [laterOnline] }, [r], laterPresence);
  }
  for (const bad of [
    historyRecord(h.offline, [online], 115),
    historyRecord(h.offline, [online], 107),
    historyRecord(h.offline, [sample('online', 104, 115)]),
    historyRecord(h.offline, [{ ...online, fullScope: {} }]),
    historyRecord(h.offline, [{ ...online, generation: 5 }]),
    { ...h, resolution: { generation: 6, admittedAt: 110, observations: [{ ...online, generation: 6 }] } },
    ...bothOrders([online, renewed]).map((batch) => historyRecord(h.offline, batch)),
  ]) {
    checkIncidents({ history: [bad] }, [u]);
    checkIncidents({ history: [bad], current: [online] }, [u], { kind: 'stale', observation: q });
    checkIncidents({ history: [bad], current: [laterOnline] }, [u], laterPresence, [resolved(u, laterPresence.observation)]);
    checkIncidents({ history: [bad], target: nextGeneration }, [u]);
  }
  for (const current of bothOrders([online, renewed])) checkIncidents({ history: [historyRecord(h.offline, current)], current, clock: 110 }, [u]);
  checkIncidents({ history: [historyRecord(h.offline, [online, { ...online }])] }, [r]);
  for (const observedAt of [107, 108]) {
    checkIncidents({ history, current: [sample('offline', observedAt, 116)] }, [r],
      { kind: 'stale', observation: displayed('offline', observedAt, 116) });
  }
  for (const target of [listTarget, nextGeneration]) {
    for (const [observedAt, validUntil, kind] of [[117, 125, 'offline'], [117, 119, 'stale'], [109, 130, 'offline']] as const) {
      const observation = displayed('offline', observedAt, validUntil);
      const current = [{ ...sample('offline', observedAt, validUntil), generation: target.generation }];
      checkIncidents({ history, current, target }, [r], { kind, observation }, [r, unresolved(observation)]);
    }
    for (const bad of [sample('offline', 121, 125), sample('offline', 117, 117)]) {
      checkIncidents({ history, current: [{ ...bad, generation: target.generation }], target }, [r]);
    }
  }

  const original = { target: listTarget, disclosure: { target: listTarget, history }, now: 120 };
  const unresolvedOriginal = { ...original, disclosure: { target: listTarget, history: [h] } };
  const assertUnchanged = evidenceGuard(original, unresolvedOriginal);
  for (const [input, expected] of [[original, [r]], [unresolvedOriginal, [u]]] as const) {
    assert.deepEqual(presentLocalAgentPresence(input).incidents, expected);
    assertUnchanged();
    assertI0Unchanged();
  }
  checkIncidents({ history: [{ ...hr, offline: [...h.offline, sample('offline', 108, 116)] }] },
    [{ ...u, lastConfirmed: displayed('offline', 108, 116) }]);
  assertUnchanged();
  checkIncidents({ history: [{ offline: [offline, sample('offline', 104, 119)] }] },
    [{ ...u, lastConfirmed: displayed('offline', 104, 119) }]);
  assertUnchanged();
  for (const [input, expected] of [[original, [r]], [unresolvedOriginal, [u]]] as const) {
    assert.deepEqual(presentLocalAgentPresence(input).incidents, expected);
    assertUnchanged();
    assertI0Unchanged();
  }

  checkIncidents({ history, current: [online], target: nextGeneration }, [r]);
  checkIncidents({ history: [h], current: [renewed], target: nextGeneration }, [u]);
  checkIncidents({ history: [h], current: [renewed], clock: 116 }, [u],
    { kind: 'stale', observation: displayed('offline', 104, 116) });
  const next = { target: nextGeneration, now: 120 };
  for (const input of [
    next, { ...next, disclosure: { target: nextGeneration } },
    { ...next, disclosure: { target: listTarget, history, current: [online] } },
    ...associationMismatches.map((binding) => {
      const target = { ...nextGeneration, ...binding };
      return { ...next, target, disclosure: { target, history, current: [online] } };
    }),
  ]) {
    const assertInputs = evidenceGuard(input);
    const output = presentLocalAgentPresence(input);
    assertInputs();
    assert.deepEqual(output.incidents, []);
    assert.deepEqual(output.presence, unknownPresence);
    assertI0Unchanged();
  }
});

test('[EV18.agent-local] [U.commands] current agreement precedes freshness and validity (O10)', () => {
  const fresh = sample('online', 108, 130);
  const observation = displayed('online', 108, 130);
  for (const [history, before] of [[undefined, []], [[h], [u]], [[hr], [r]]] as const) {
    for (const pair of [
      [online, renewed], [fresh, { ...fresh, validUntil: 131 }], [fresh, { ...fresh, validUntil: NaN }],
      [fresh, { ...fresh, observedAt: 121 }], [offline, fresh],
    ]) {
      for (const current of bothOrders(pair)) checkIncidents({ history, current }, before);
    }
  }
  for (const current of [[fresh], [fresh, { ...fresh }], ...bothOrders([fresh, { ...offline, fullScope: {} }])]) {
    checkIncidents({ history: [h], current }, [u], { kind: 'online', observation }, [resolved(u, observation)]);
  }
});

const f = sample('offline', 121, 130);
const freshOffline = { kind: 'offline', observation: displayed('offline', 121, 130) } as const;
const j = unresolved(freshOffline.observation);

function checkRetained(history: LocalHistory | undefined, before: readonly DisplayedIncident[], after = before, target = listTarget) {
  const current = [target.generation === 4 ? f : { ...f, generation: target.generation }];
  for (const rows of history ? bothOrders(history) : [undefined]) {
    checkIncidents({ history: rows, current, clock: 122, target }, before, freshOffline, after);
  }
}

test('[EV18.agent-local] [U.commands] retained ties and independent sequence vetoes (O11, O11e, O11h)', () => {
  checkRetained([hr, historyRecord([renewed, offline, { ...renewed }])], [r], [r, j]);
  for (const row of bothOrders([offline, renewed, sample('offline', 104, 119)])) {
    checkRetained([{ offline: row, resolution: hr.resolution }, hr], [r]);
  }
  const middle = sample('offline', 99, 111);
  for (const conflicting of [sample('offline', 99, 112), { ...middle, generation: 3 }]) {
    for (const pair of bothOrders([middle, conflicting])) {
      for (const row of bothOrders([offline, ...pair, renewed])) checkRetained([{ offline: row }, hr], [r]);
    }
  }
  const secondOnline = sample('online', 112, 130);
  const resolution = displayed('online', 112, 130);
  for (const observedAt of [107, 108, 109]) {
    const later = historyRecord([sample('offline', observedAt, 120)], [secondOnline], 113);
    const expectedLater = resolved(unresolved(displayed('offline', observedAt, 120)), resolution);
    if (observedAt < 109) {
      checkRetained([hr, later], [r, expectedLater]);
    } else {
      checkRetained([h, later], [u, expectedLater]);
      for (const history of bothOrders([h, later])) {
        checkIncidents({ history, current: [sample('online', 121, 130)], clock: 122 },
          [u, expectedLater], { kind: 'online', observation: displayed('online', 121, 130) });
      }
    }
  }
});

test('[EV18.agent-local] [U.commands] absent association versus blocked history rows (O11a–O11b)', () => {
  checkRetained(undefined, [], [j]);
  checkRetained([], [], [j]);
  checkRetained([hr], [r], [r, j]);
  const blocked = (record: LocalRecord) => {
    checkRetained([record], []);
    checkRetained([hr, record], [r]);
  };
  blocked({ offline: [] });
  for (const mismatch of associationMismatches) {
    const foreign = { ...renewed, ...mismatch };
    const entirelyForeign = { offline: [foreign], resolution: hr.resolution };
    checkRetained([entirelyForeign], [], [j]);
    checkRetained([hr, entirelyForeign], [r], [r, j]);
    for (const row of bothOrders([offline, foreign])) blocked({ offline: row });
  }
  for (const bad of [
    { ...renewed, generation: 5 }, online, sample('offline', 104, 104), sample('offline', 104, 103),
    sample('offline', 104, Infinity), sample('offline', NaN, 116), sample('offline', 123, 130),
  ]) {
    blocked({ offline: [bad] });
    for (const row of bothOrders([offline, bad])) blocked({ offline: row });
  }
});

test('[EV18.agent-local] [U.commands] deduplicate complete retained evidence, not displays (O11c–O11d2, O11f–O11g)', () => {
  const middle = sample('offline', 99, 111);
  const interior = historyRecord([offline, middle, renewed]);
  const foreign = { ...renewed, source: {} };
  for (const row of bothOrders([renewed, middle, offline, { ...renewed }, { ...offline }, { ...middle }])) {
    for (const batch of [[online, { ...online }], ...bothOrders([online, foreign, { ...online }])]) {
      checkRetained([interior, historyRecord(row, batch)], [r], [r, j]);
      checkRetained([historyRecord(interior.offline, [foreign, online]), historyRecord(row, batch)], [r], [r, j]);
    }
  }
  const n3 = { ...renewed, generation: 3 };
  for (const distinct of [interior, historyRecord([offline, n3]), historyRecord(h.offline, [online], 111)]) {
    checkRetained([hr, distinct], [r, r]);
  }
  const generationFive = { ...h, resolution: { generation: 5, admittedAt: 110, observations: [{ ...online, generation: 5 }] } };
  checkRetained([hr, generationFive], [r, r], [r, r], nextGeneration);
  for (const batch of bothOrders([online, n3])) {
    const hr3 = historyRecord(h.offline, batch);
    checkRetained([hr3], [r], [r, j]);
    checkRetained([hr, hr3], [r, r]);
  }
  const longer = historyRecord([offline, sample('offline', 104, 119)]);
  checkRetained([hr, longer], [r, { ...r, lastConfirmed: displayed('offline', 104, 119) }]);

  const expired = historyRecord(h.offline, [online], 115);
  const conflicting = historyRecord(h.offline, [online, renewed]);
  for (const rows of [
    [h, expired], [expired, historyRecord(h.offline, [online], 116)],
    [conflicting, historyRecord(h.offline, [online, sample('offline', 103, 116)])],
  ]) checkRetained(rows, [u, u]);
  for (const batch of bothOrders([renewed, online, { ...online }])) {
    checkRetained([conflicting, historyRecord(h.offline, batch)], [u], [{ ...u, lastConfirmed: freshOffline.observation }]);
  }
  const rejected = historyRecord(h.offline, [{ ...online, validUntil: NaN }], NaN);
  const rejectedDuplicate = historyRecord(h.offline, [{ ...online, validUntil: NaN }], NaN);
  checkRetained([rejected, rejectedDuplicate], [u], [{ ...u, lastConfirmed: freshOffline.observation }]);
});

test('[EV18.agent-local] [U.commands] coherent multi-incident tail and clean empty sequence (O12, O15)', () => {
  for (const observedAt of [117, 109]) {
    const tail = unresolved(displayed('offline', observedAt, 125));
    for (const history of bothOrders([hr, { offline: [sample('offline', observedAt, 125)] }])) {
      const extension = displayed('offline', 119, 130);
      const resolution = displayed('online', 119, 130);
      checkIncidents({ history, current: [sample('offline', 119, 130)] }, [r, tail],
        { kind: 'offline', observation: extension }, [r, { ...tail, lastConfirmed: extension }]);
      checkIncidents({ history, current: [sample('online', 119, 130)] }, [r, tail],
        { kind: 'online', observation: resolution }, [r, resolved(tail, resolution)]);
    }
  }
  for (const history of [undefined, []]) {
    for (const [validUntil, kind] of [[125, 'offline'], [119, 'stale']] as const) {
      const observation = displayed('offline', 117, validUntil);
      checkIncidents({ history, current: [sample('offline', 117, validUntil)] }, [], { kind, observation }, [unresolved(observation)]);
    }
    checkIncidents({ history, current: [sample('online', 119, 130)] }, [],
      { kind: 'online', observation: displayed('online', 119, 130) });
  }
});

test('[EV18.agent-local] [U.commands] canonical public zero preserves raw supplied evidence (O17)', () => {
  for (const [pair, canonical] of [
    [[sample('offline', -0, 1), sample('offline', +0, 1)], displayed('offline', +0, 1)],
    [[sample('offline', -2, -0), sample('offline', -2, +0)], displayed('offline', -2, +0)],
  ] as const) {
    const expected = unresolved(canonical);
    for (const current of bothOrders(pair)) {
      checkIncidents({ current }, [], { kind: 'stale', observation: canonical }, [expected]);
    }
    for (const row of bothOrders(pair)) {
      const history = [{ offline: row }];
      checkIncidents({ history }, [expected]);
      checkIncidents({ history: row.map((observation) => ({ offline: [observation] })) }, [expected]);
      for (const current of bothOrders(pair)) {
        checkIncidents({ history, current }, [expected], { kind: 'stale', observation: canonical });
      }
    }
  }
  for (const [before, until, admittedAt, pair, canonical] of [
    [-2, -1, -0, [sample('online', -0, 1), sample('online', +0, 1)], displayed('online', +0, 1)],
    [-3, -2, -1, [sample('online', -1, -0), sample('online', -1, +0)], displayed('online', -1, +0)],
  ] as const) {
    for (const batch of bothOrders(pair)) {
      const history = [historyRecord([sample('offline', before, until)], batch, admittedAt)];
      checkIncidents({ history }, [resolved(unresolved(displayed('offline', before, until)), canonical)]);
    }
  }
});

function frozenI0Oracle() {
  const space = Object.freeze({ id: 'work/review', title: 'Review' });
  const snapshots = Object.freeze([
    Object.freeze({ id: '11', space, title: 'Waiting', sourceStatus: 'waiting', entries: Object.freeze([]),
      dependency: Object.freeze({ id: '12', title: 'Blocked' }) }),
    Object.freeze({ id: '12', space, title: 'Blocked', sourceStatus: 'blocked', blockKind: 'question',
      assistant: Object.freeze({ id: listTarget.actor, name: 'Runner' }),
      entries: Object.freeze([Object.freeze({ id: '19', kind: 'reply', instant: 102, text: 'Original question' } as const)]) }),
    Object.freeze({ id: '13', space, title: 'Completed', sourceStatus: 'completed', currentResultId: '21',
      entries: Object.freeze([
        Object.freeze({ id: '21', kind: 'result', instant: 103, text: 'Original result' } as const),
        Object.freeze({ id: '22', kind: 'work-note', instant: 104, text: 'Original note' } as const),
      ]) }),
  ] satisfies readonly RequestSnapshot[]);
  const i0 = () => ({
    board: groupRequests({ requests: snapshots, freshness: 'loaded', presence: 'unknown' }, space.id),
    details: snapshots.map(presentRequest),
  });
  const expected = i0();
  assert.deepEqual(expected.board.lanes.map((lane) => lane.cards.map((card) => [card.id, card.sourceStatus])),
    [[['11', 'waiting']], [], [['12', 'blocked']], [['13', 'completed']]]);
  assert.deepEqual(expected.board.inbox.cards.map((card) => card.id), ['12']);
  assert.equal(expected.details[0]?.card.dependency?.id, '12');
  assert.equal(expected.details[1]?.timeline[0]?.id, '19');
  assert.equal(expected.details[2]?.pinnedResult?.id, '21');
  assert.equal(expected.details[2]?.workNotes.entries[0]?.id, '22');
  return () => assert.deepEqual(i0(), expected);
}

const assertI0Unchanged = frozenI0Oracle();

test('[EV18.agent-local] [U.commands] agent variants do not rewrite I0 requests, dependencies, inbox, history or results (O14)', () => {
  checkIncidents({ clock: now }, []);
  checkIncidents({ current: [offline], claim, clock: 100 }, [],
    { kind: 'offline', observation: displayedOffline }, [unresolved(displayedOffline)]);
  checkIncidents({ current: [offline], history: [h] }, [u], { kind: 'stale', observation: displayedOffline });
  checkIncidents({ current: [online, renewed], history: [h], clock: now }, [u]);
  checkIncidents({ current: [online], history: [h], claim, clock: now }, [u], { kind: 'online', observation: q }, [r]);
  const observed = { kind: 'observed', note: '本地观察：已见该助手发言；不代表当前在线', spaceId: 'work/review', observedAt: 102 };
  const unobserved = { kind: 'unobserved', note: '未观察到该助手的首次发言' };
  const instruction = presentLocalOwnAgentGuide(exactGuide)?.instruction;
  for (const clock of [100, now, 120]) {
    for (const claimant of [localRoot.task.claimant, null, 'local:user:other']) {
      const root = { ...localRoot, task: { ...localRoot.task, claimant } };
      for (const message of [undefined, firstMessage]) {
        const disclosure = message ? { target: localTarget, firstMessage: message } : exactGuide.disclosure;
        const guide = presentLocalOwnAgentGuide({ ...exactGuide, now: clock, root, disclosure });
        assert.equal(guide?.instruction, instruction);
        assert.deepEqual(guide?.firstMessage, message && clock >= 102 ? observed : unobserved);
        assertI0Unchanged();
      }
    }
  }
});
