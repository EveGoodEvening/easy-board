import { createHash } from 'node:crypto';
import { authorizeSpaceAction, type BoardSpaceRights, type VerifiedSubject } from './access.js';
import type { AccessConfig, InstallationScope, SubjectId } from './config.js';

interface Window {
  readonly observedAt: number;
  readonly validUntil: number;
}

type Observation<T> = Window & { readonly value: T };
type Fact<T> = { readonly state: 'present'; readonly value: T }
  | { readonly state: 'absent' | 'unknown' | 'conflicting' };

interface Principal {
  readonly namespace: string;
  readonly id: string;
}

interface Deployment {
  readonly sourceId: string;
  readonly environment: string;
  readonly writer: Principal;
}

interface Target extends InstallationScope {
  readonly boardId: string;
  readonly deployment: Deployment;
  readonly spaceId: string;
  readonly taskId: string;
  readonly rootId: string;
  readonly ownerId: string;
}

interface Source {
  readonly messageId: string;
  readonly version: string;
  readonly revision: string;
  readonly contentDigest: string;
  readonly content: string;
  readonly decoding: 'lossless' | 'lossy' | 'unknown';
  readonly proposer: Principal;
}

interface Context {
  readonly role: string;
  readonly source: Source;
  readonly text: string;
}

interface Impact {
  readonly resources: readonly string[];
  readonly environment: { readonly kind: 'named'; readonly id: string } | { readonly kind: 'not-applicable' };
  readonly audience: readonly string[];
  readonly text: string;
}

type ExpectedVersion = { readonly kind: 'version'; readonly version: string }
  | { readonly kind: 'absent'; readonly evidenceId: string };

export type ReviewedAction = { readonly impact: Impact } & (
  | { readonly kind: 'plan-review'; readonly nonExecuting: true; readonly plan: string }
  | { readonly kind: 'merge'; readonly repository: string; readonly change: string; readonly sourceCommit: string;
      readonly targetRef: string; readonly targetCommit: string; readonly method: 'merge' | 'squash' | 'rebase' }
  | { readonly kind: 'deploy'; readonly project: string; readonly target: string; readonly environment: string;
      readonly artifact: string; readonly artifactDigest: string; readonly configDigest: string; readonly expectedVersion: string }
  | { readonly kind: 'publish'; readonly registry: string; readonly namespace: string; readonly package: string;
      readonly version: string; readonly artifactDigest: string; readonly channel: string; readonly expected: ExpectedVersion }
  | { readonly kind: 'release'; readonly project: string; readonly tag: string; readonly artifactDigest: string;
      readonly contentDigest: string; readonly expected: ExpectedVersion }
  | { readonly kind: 'migrate'; readonly database: string; readonly environment: string; readonly bundleDigest: string;
      readonly sourceVersion: string; readonly destinationVersion: string; readonly direction: 'up' | 'down' }
);

interface ReviewContext {
  readonly root: Source;
  readonly context: readonly Context[];
}

type ActionReview = ReviewContext & {
  readonly kind: 'action'; readonly proposalSource: Source; readonly action: ReviewedAction;
};
type QuestionReview = ReviewContext & {
  readonly kind: 'question'; readonly questionSource: Source; readonly question: string;
};
type Review = ActionReview | QuestionReview;

interface Instance {
  readonly id: string;
  readonly evidenceId: string;
}

interface Claimant extends Instance {
  readonly principal: Principal;
}

interface HoldClaim {
  readonly hold: Instance;
  readonly claimant: Claimant;
}

type Association = HoldClaim & { readonly evidenceId: string } & (
  | { readonly role: 'proposal'; readonly source: Source }
  | { readonly role: 'question'; readonly source: Source }
);

interface RequestId {
  readonly requestId: string;
  readonly generation: string;
}

interface Issuance extends RequestId {
  readonly issuanceRevision: string;
  readonly requestDigest: string;
  readonly status: 'active' | 'superseded' | 'invalidated';
}

interface Winner extends RequestId {
  readonly winnerId: string;
  readonly revision: string;
  readonly decisionDigest: string;
}

interface Cutoff {
  readonly revision: string;
  readonly disposition: 'clear' | 'pending' | 'established' | 'unknown';
}

type Link = { readonly kind: 'not-applicable' } | {
  readonly kind: 'applicable'; readonly id: string; readonly revision: string;
  readonly subject: SubjectId; readonly principal: Principal;
};
type CurrentLink = { readonly state: 'current'; readonly binding: Link } | { readonly state: 'revoked' | 'unknown' };

interface Coordinates {
  readonly policyRevision: string;
  readonly recoveryEpoch: string;
}

export interface RequestBinding extends RequestId, Coordinates {
  readonly kind: 'request';
  readonly schema: '1';
  readonly target: Target;
  readonly issuanceRevision: string;
  readonly cutoffRevision: string;
  readonly classifierVersion: string;
  readonly review: Review;
  readonly association: Association;
  readonly issuedAt: number;
  readonly expiresAt: number;
}

interface RequestObservation extends Coordinates {
  readonly target: Target;
  readonly status: 'held' | 'not-held' | 'deleted' | 'terminal' | 'unknown';
  readonly review: Fact<Review>;
  readonly holdClaim: Fact<HoldClaim>;
  readonly association: Fact<Association>;
  readonly issuance: Fact<Issuance>;
  readonly cutoff: Cutoff;
  readonly invalidation: 'none' | 'intervened' | 'unknown';
  readonly winner: Fact<Winner>;
}

export interface CancellationSnapshot extends Coordinates {
  readonly target: Target;
  readonly taskVersion: string;
  readonly taskRevision: string;
  readonly status: 'active' | 'deleted' | 'terminal' | 'unknown' | 'conflicting';
  readonly proposal: Fact<ActionReview>;
  readonly question: Fact<QuestionReview>;
  readonly holdClaim: Fact<HoldClaim>;
  readonly issuance: Fact<Issuance>;
  readonly winner: Fact<Winner>;
  readonly cutoff: Cutoff;
  readonly link: Link;
}

type DecisionCommand = { readonly kind: 'approve' | 'deny'; readonly text: string | null }
  | { readonly kind: 'answer'; readonly text: string };
type DecisionKind = DecisionCommand['kind'];
type DecisionStep = 'initial' | 'confirm' | 'dismiss';
type Step = DecisionStep | 'cancel';
type Intent = `decision-${DecisionStep}:${DecisionKind}` | 'task-cancel';
type Channel = 'desk' | 'slack-reaction' | 'slack-button' | 'unknown';
type Purpose = 'protected-decision-confirm' | 'not-applicable';

interface Attempt {
  readonly submissionId: string;
  readonly subject: SubjectId;
  readonly sessionRef: string;
  readonly channel: 'desk';
}

interface RequestReference extends RequestId {
  readonly target: Target;
  readonly requestDigest: string;
}

export interface DecisionBinding extends Attempt, Coordinates {
  readonly kind: 'decision';
  readonly request: RequestReference;
  readonly command: DecisionCommand;
  readonly link: Link;
  readonly cutoffRevision: string;
  readonly classifierVersion: string;
  readonly purpose: Purpose;
}

export interface CancellationBinding extends Attempt {
  readonly kind: 'cancellation';
  readonly command: { readonly kind: 'cancel'; readonly reason: string };
  readonly expected: CancellationSnapshot;
  readonly checkedAction: 'task-cancel';
}

interface CandidateAttempt {
  readonly submissionId: string;
  readonly actor: SubjectId | null;
}

export type CommandCandidate = CandidateAttempt & (
  | { readonly command: DecisionCommand; readonly expected: RequestReference; readonly link: Link;
      readonly step: { readonly kind: DecisionStep; readonly challengeId: string | null } }
  | { readonly command: CancellationBinding['command']; readonly expected: CancellationSnapshot;
      readonly step: { readonly kind: 'cancel'; readonly challengeId: null } }
);

type DecisionCandidate = Extract<CommandCandidate, { readonly link: Link }>;
type CancelCandidate = Exclude<CommandCandidate, DecisionCandidate>;

interface Mutation extends Window {
  readonly subject: VerifiedSubject;
  readonly sessionRef: string;
  readonly state: 'live' | 'revoked' | 'unknown';
  readonly step: Step;
  readonly checkedAction: Intent;
}

interface Confirmation extends Attempt, RequestId, Coordinates {
  readonly id: string;
  readonly requestDigest: string;
  readonly decisionDigest: string;
  readonly purpose: 'protected-decision-confirm';
  readonly expectedAction: `decision-confirm:${DecisionKind}`;
  readonly cutoffRevision: string;
  readonly classifierVersion: string;
  readonly link: Link;
  readonly issuedAt: number;
  readonly expiresAt: number;
  readonly availability: 'available' | 'consumed' | 'invalidated' | 'unknown';
}

interface Creator {
  readonly target: Target;
  readonly subject: SubjectId;
  readonly origin: 'authenticated-desk' | 'external' | 'unknown';
  readonly evidenceId: string;
}

interface CancelAuthority {
  readonly target: Target;
  readonly taskVersion: string;
  readonly taskRevision: string;
  readonly via: 'owner' | 'channel-manage';
  readonly evidenceId: string;
}

/** Independent, current supplier snapshots. This module neither acquires nor vouches for any of them. */
export interface CommandPolicyEvidence {
  readonly channel: Channel;
  readonly mutation?: Mutation;
  readonly policy: Window & { readonly config: AccessConfig; readonly revision: string; readonly classifierVersion: string };
  readonly rights?: Window & { readonly deployment: Deployment; readonly grant: BoardSpaceRights };
  readonly link: Observation<CurrentLink>;
  readonly decision?: {
    readonly issued: RequestBinding;
    readonly current: Observation<RequestObservation>;
    readonly confirmation?: Confirmation;
    readonly frozenDigest?: string;
  };
  readonly cancellation?: {
    readonly current: Observation<CancellationSnapshot>;
    readonly creator?: Observation<Creator>;
    readonly authority?: Observation<CancelAuthority>;
    readonly frozenDigest?: string;
  };
}

export type CommandPolicyResult = 'ineligible' | 'requires-desk-confirmation' | 'eligible';

type Tuple = readonly (string | number | null | Tuple)[];
const invalid = Symbol('invalid command policy data');

function requireFact(condition: unknown): asserts condition {
  if (!condition) throw invalid;
}

// Encoders accept plain data. Reject missing or malformed fields before JSON can coerce them to null.
function record<T extends object>(value: T): T {
  requireFact(value !== null && typeof value === 'object' && !Array.isArray(value));
  return value;
}

function text(value: string): string {
  requireFact(typeof value === 'string' && value.isWellFormed());
  return value;
}

function id(value: string): string {
  requireFact(text(value).length > 0);
  return value;
}

function sequence(value: string): string {
  requireFact(typeof value === 'string' && value.length > 0 && !/[^0-9]/u.test(value)
    && (value.length === 1 || value[0] !== '0'));
  return value;
}

function sha256(value: string): string {
  requireFact(typeof value === 'string' && value.length === 64 && !/[^0-9a-f]/u.test(value));
  return value;
}

function time(value: number): number {
  requireFact(Number.isFinite(value));
  return value;
}

function live(window: Window, now: number): boolean {
  return time(record(window).observedAt) <= now && now < time(window.validUntil);
}

function principal(value: Principal): Tuple {
  return [id(record(value).namespace), id(value.id)];
}

function subject(value: SubjectId): Tuple {
  return [id(record(value).issuer), id(value.subject)];
}

function deployment(value: Deployment): Tuple {
  return [id(record(value).sourceId), id(value.environment), principal(value.writer)];
}

function target(value: Target): Tuple {
  return [id(record(value).tenantId), id(value.installationId), id(value.boardId), deployment(value.deployment),
    id(value.spaceId), id(value.taskId), id(value.rootId), id(value.ownerId)];
}

function source(value: Source): Tuple {
  requireFact(record(value).decoding === 'lossless');
  return [id(value.messageId), sequence(value.version), sequence(value.revision), sha256(value.contentDigest),
    text(value.content), principal(value.proposer)];
}

function compareUtf8(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function ids(values: readonly string[]): Tuple {
  requireFact(Array.isArray(values));
  const sorted = Array.from(values, id).sort(compareUtf8);
  requireFact(sorted.every((value, index) => index === 0 || value !== sorted[index - 1]));
  return sorted;
}

function impact(value: Impact): Tuple {
  const environment = record(record(value).environment);
  requireFact(environment.kind === 'named' || environment.kind === 'not-applicable');
  return [ids(value.resources), environment.kind === 'named' ? ['named', id(environment.id)] : ['not-applicable'],
    ids(value.audience), text(value.text)];
}

function expectedVersion(value: ExpectedVersion): Tuple {
  record(value);
  switch (value.kind) {
    case 'version': return ['version', id(value.version)];
    case 'absent': return ['absent', id(value.evidenceId)];
    default: throw invalid;
  }
}

function action(value: ReviewedAction): Tuple {
  const displayed = impact(record(value).impact);
  switch (value.kind) {
    case 'plan-review':
      requireFact(value.nonExecuting === true);
      return [value.kind, 'non-executing', text(value.plan), displayed];
    case 'merge':
      requireFact(value.method === 'merge' || value.method === 'squash' || value.method === 'rebase');
      requireFact([value.sourceCommit, value.targetCommit].every((commit) =>
        typeof commit === 'string' && (commit.length === 40 || commit.length === 64) && !/[^0-9a-f]/u.test(commit)));
      return [value.kind, id(value.repository), id(value.change), id(value.sourceCommit), id(value.targetRef),
        id(value.targetCommit), value.method, displayed];
    case 'deploy':
      return [value.kind, id(value.project), id(value.target), id(value.environment), id(value.artifact),
        sha256(value.artifactDigest), sha256(value.configDigest), id(value.expectedVersion), displayed];
    case 'publish':
      return [value.kind, id(value.registry), id(value.namespace), id(value.package), id(value.version),
        sha256(value.artifactDigest), id(value.channel), expectedVersion(value.expected), displayed];
    case 'release':
      return [value.kind, id(value.project), id(value.tag), sha256(value.artifactDigest), sha256(value.contentDigest),
        expectedVersion(value.expected), displayed];
    case 'migrate':
      requireFact(value.direction === 'up' || value.direction === 'down');
      return [value.kind, id(value.database), id(value.environment), sha256(value.bundleDigest),
        id(value.sourceVersion), id(value.destinationVersion), value.direction, displayed];
    default: throw invalid;
  }
}

function encode(tuple: Tuple): string {
  return JSON.stringify(tuple);
}

function equal(a: Tuple, b: Tuple): boolean {
  return encode(a) === encode(b);
}

function review(value: Review, rootId: string): Tuple {
  requireFact(record(value).kind === 'action' || value.kind === 'question');
  const entries = new Map<string, Tuple>();
  const reference = (entry: Source): string => {
    const tuple = source(entry);
    const previous = entries.get(entry.messageId);
    requireFact(previous === undefined || equal(previous, tuple));
    entries.set(entry.messageId, tuple);
    return entry.messageId;
  };
  requireFact(reference(value.root) === rootId && Array.isArray(value.context));
  const primary = value.kind === 'action'
    ? ['proposal', reference(value.proposalSource), action(value.action)]
    : ['question', reference(value.questionSource), text(value.question)];
  const context = Array.from<Context, Tuple>(value.context, (entry) =>
    ['context', id(record(entry).role), reference(entry.source), text(entry.text)]);
  return [value.kind, ['root', rootId], primary, context,
    [...entries].sort(([a], [b]) => compareUtf8(a, b)).map(([, entry]) => entry)];
}

function instance(value: Instance): Tuple {
  return [id(record(value).id), id(value.evidenceId)];
}

function holdClaim(value: HoldClaim): Tuple {
  return [instance(record(value).hold), instance(value.claimant), principal(value.claimant.principal)];
}

function association(value: Association): Tuple {
  requireFact(record(value).role === 'proposal' || value.role === 'question');
  return [value.role, source(value.source), holdClaim(value), id(value.evidenceId)];
}

function requestId(value: RequestId): Tuple {
  return [id(record(value).requestId), sequence(value.generation)];
}

function requestReference(value: RequestReference): Tuple {
  return [requestId(value), target(value.target), sha256(value.requestDigest)];
}

function issuance(value: Issuance): Tuple {
  requireFact(record(value).status === 'active' || value.status === 'superseded' || value.status === 'invalidated');
  return [requestId(value), sequence(value.issuanceRevision), sha256(value.requestDigest), value.status];
}

function winner(value: Winner): Tuple {
  return [requestId(value), id(value.winnerId), sequence(value.revision), sha256(value.decisionDigest)];
}

function fact<T>(value: Fact<T>, tuple: (data: T) => Tuple): Tuple {
  record(value);
  switch (value.state) {
    case 'absent':
      requireFact(!('value' in value));
      return ['absent'];
    case 'present': return ['present', tuple(value.value)];
    default: throw invalid;
  }
}

function cutoff(value: Cutoff): Tuple {
  requireFact(record(value).disposition === 'clear' || value.disposition === 'pending' || value.disposition === 'established');
  return [sequence(value.revision), value.disposition];
}

function link(value: Link): Tuple {
  record(value);
  switch (value.kind) {
    case 'not-applicable': return ['not-applicable'];
    case 'applicable': return ['applicable', id(value.id), sequence(value.revision), subject(value.subject), principal(value.principal)];
    default: throw invalid;
  }
}

function requestTuple(value: RequestBinding): Tuple {
  requireFact(record(value).schema === '1');
  return ['board-desk-request/1', target(value.target), requestId(value), sequence(value.issuanceRevision),
    sequence(value.recoveryEpoch), sequence(value.cutoffRevision), review(value.review, value.target.rootId),
    association(value.association), time(value.issuedAt), time(value.expiresAt), sequence(value.policyRevision),
    id(value.classifierVersion)];
}

function command(value: DecisionCommand): Tuple {
  record(value);
  switch (value.kind) {
    case 'answer': return [value.kind, text(value.text)];
    case 'approve':
    case 'deny': return [value.kind, value.text === null ? null : text(value.text)];
    default: throw invalid;
  }
}

function attempt(value: Attempt): Tuple {
  requireFact(record(value).channel === 'desk');
  return [id(value.submissionId), subject(value.subject), id(value.sessionRef), value.channel];
}

function decisionTuple(value: DecisionBinding): Tuple {
  requireFact(value.purpose === 'protected-decision-confirm' || value.purpose === 'not-applicable');
  return ['board-desk-decision/1', requestReference(value.request), command(value.command), attempt(value), link(value.link),
    sequence(value.policyRevision), id(value.classifierVersion), sequence(value.recoveryEpoch), sequence(value.cutoffRevision),
    value.purpose];
}

function cancellationSnapshot(value: CancellationSnapshot): Tuple {
  const { rootId } = record(value).target;
  requireFact(value.status === 'active' || value.status === 'terminal' || value.status === 'deleted');
  return [target(value.target), sequence(value.taskVersion), sequence(value.taskRevision), value.status,
    fact(value.proposal, (proposal) => {
      requireFact(record(proposal).kind === 'action');
      return review(proposal, rootId);
    }), fact(value.question, (question) => {
      requireFact(record(question).kind === 'question');
      return review(question, rootId);
    }), fact(value.holdClaim, holdClaim), fact(value.issuance, issuance), fact(value.winner, winner),
    sequence(value.policyRevision), sequence(value.recoveryEpoch), cutoff(value.cutoff), link(value.link)];
}

function cancellationTuple(value: CancellationBinding): Tuple {
  requireFact(record(value.command).kind === 'cancel' && value.checkedAction === 'task-cancel');
  const reason = text(value.command.reason);
  requireFact(reason.trim().length > 0);
  return ['board-desk-cancellation/1', cancellationSnapshot(value.expected), 'cancel', attempt(value), value.checkedAction, reason];
}

function digest(tuple: Tuple): string {
  return createHash('sha256').update(encode(tuple), 'utf8').digest('hex');
}

/** Equality key for already admitted data, never an authority or capability. Malformed bindings have no key. */
export function commandBindingDigest(value: RequestBinding | DecisionBinding | CancellationBinding): string | undefined {
  try {
    record(value);
    switch (value.kind) {
      case 'request': return digest(requestTuple(value));
      case 'decision': return digest(decisionTuple(value));
      case 'cancellation': return digest(cancellationTuple(value));
      default: return undefined;
    }
  } catch (error) {
    // Nested input records can also be missing entirely at runtime.
    if (error === invalid || error instanceof TypeError) return undefined;
    throw error;
  }
}

function present<T>(value: Fact<T>): T {
  record(value);
  requireFact(value.state === 'present');
  return value.value;
}

function matchesDirectLink(current: CurrentLink, expected: Link): boolean {
  record(current);
  return current.state === 'current' && equal(link(current.binding), link(expected))
    && current.binding.kind === 'not-applicable';
}

function isCancel(candidate: CommandCandidate): candidate is CancelCandidate {
  return record(record(candidate).command).kind === 'cancel';
}

function evaluateDecision(
  evidence: CommandPolicyEvidence, candidate: DecisionCandidate, actor: Attempt, now: number,
): CommandPolicyResult {
  const decision = evidence.decision;
  requireFact(decision && live(decision.current, now));
  const { issued, current: { value: current }, confirmation } = decision;
  const active = present(current.issuance);
  const currentReview = present(current.review);
  const currentAssociation = present(current.association);
  const currentHoldClaim = present(current.holdClaim);
  requireFact(current.status === 'held' && current.invalidation === 'none' && equal(fact(current.winner, winner), ['absent'])
    && active.status === 'active' && current.cutoff.disposition === 'clear'
    && time(issued.issuedAt) <= now && now < time(issued.expiresAt));
  requireFact(issued.policyRevision === evidence.policy.revision && issued.policyRevision === current.policyRevision
    && issued.classifierVersion === evidence.policy.classifierVersion
    && issued.recoveryEpoch === current.recoveryEpoch && issued.cutoffRevision === current.cutoff.revision
    && equal(target(issued.target), target(current.target))
    && equal(review(issued.review, issued.target.rootId), review(currentReview, current.target.rootId))
    && equal(association(issued.association), association(currentAssociation))
    && equal(holdClaim(issued.association), holdClaim(currentHoldClaim)));
  const primary = currentReview.kind === 'action' ? currentReview.proposalSource : currentReview.questionSource;
  requireFact(currentAssociation.role === (currentReview.kind === 'action' ? 'proposal' : 'question')
    && equal(source(currentAssociation.source), source(primary)));
  const requestDigest = digest(requestTuple(issued));
  const request = { requestId: issued.requestId, generation: issued.generation, target: issued.target, requestDigest };
  requireFact(equal(issuance(active), issuance({ ...request, issuanceRevision: issued.issuanceRevision, status: 'active' }))
    && equal(requestReference(candidate.expected), requestReference(request))
    && matchesDirectLink(evidence.link.value, candidate.link));

  const kind = candidate.command.kind;
  requireFact(issued.review.kind === 'question' ? kind === 'answer' : kind === 'approve' || kind === 'deny');
  const protectedDecision = issued.review.kind === 'action' && issued.review.action.kind !== 'plan-review';
  const binding: DecisionBinding = {
    ...actor, kind: 'decision', request, command: candidate.command, link: candidate.link,
    policyRevision: issued.policyRevision, classifierVersion: issued.classifierVersion, recoveryEpoch: issued.recoveryEpoch,
    cutoffRevision: issued.cutoffRevision, purpose: protectedDecision ? 'protected-decision-confirm' : 'not-applicable',
  };
  const decisionDigest = digest(decisionTuple(binding));
  requireFact(decision.frozenDigest === undefined || decision.frozenDigest === decisionDigest);

  const { kind: step, challengeId } = candidate.step;
  if (step === 'initial') {
    requireFact(challengeId === null && confirmation === undefined);
    return protectedDecision ? 'requires-desk-confirmation' : 'eligible';
  }
  requireFact(protectedDecision && step === 'confirm' && confirmation && evidence.mutation && evidence.rights && challengeId !== null);
  requireFact(id(confirmation.id) === id(challengeId) && confirmation.availability === 'available'
    && confirmation.purpose === binding.purpose && confirmation.expectedAction === `decision-confirm:${kind}`
    && confirmation.requestDigest === requestDigest && confirmation.decisionDigest === decisionDigest
    && equal(requestId(confirmation), requestId(issued)) && equal(attempt(confirmation), attempt(actor))
    && confirmation.policyRevision === binding.policyRevision && confirmation.classifierVersion === binding.classifierVersion
    && confirmation.recoveryEpoch === binding.recoveryEpoch && confirmation.cutoffRevision === binding.cutoffRevision
    && equal(link(confirmation.link), link(binding.link))
    && time(confirmation.issuedAt) <= now && now < time(confirmation.expiresAt)
    && confirmation.expiresAt <= Math.min(issued.expiresAt, evidence.mutation.validUntil, evidence.policy.validUntil,
      evidence.rights.validUntil, evidence.link.validUntil, decision.current.validUntil));
  return 'eligible';
}

function evaluateCancellation(
  evidence: CommandPolicyEvidence, candidate: CancelCandidate, actor: Attempt, now: number,
): CommandPolicyResult {
  const cancellation = evidence.cancellation;
  requireFact(cancellation && live(cancellation.current, now));
  const { current: { value: current }, authority, creator } = cancellation;
  requireFact(current.status === 'active' && current.cutoff.disposition === 'clear'
    && current.policyRevision === evidence.policy.revision && matchesDirectLink(evidence.link.value, current.link)
    && equal(cancellationSnapshot(current), cancellationSnapshot(candidate.expected)));
  requireFact(authority && live(authority, now) && id(authority.value.evidenceId)
    && (authority.value.via === 'owner' || authority.value.via === 'channel-manage')
    && authority.value.taskVersion === current.taskVersion && authority.value.taskRevision === current.taskRevision
    && equal(target(authority.value.target), target(current.target)));
  const role = evidence.policy.config.roster.find(({ identity }) => equal(subject(identity), subject(actor.subject)))?.role;
  if (role !== 'admin') {
    requireFact(creator && live(creator, now) && creator.value.origin === 'authenticated-desk' && id(creator.value.evidenceId)
      && equal(target(creator.value.target), target(current.target)) && equal(subject(creator.value.subject), subject(actor.subject)));
  }
  const attemptDigest = digest(cancellationTuple({
    ...actor, kind: 'cancellation', command: candidate.command, expected: candidate.expected, checkedAction: 'task-cancel',
  }));
  requireFact(cancellation.frozenDigest === undefined || cancellation.frozenDigest === attemptDigest);
  return 'eligible';
}

/** Pure eligibility for this evaluation only. It does not accept, consume, invalidate or dispatch anything. */
export function evaluateCommandPolicy(
  evidence: CommandPolicyEvidence, candidate: CommandCandidate, now: number,
): CommandPolicyResult {
  try {
    time(now);
    const cancel = isCancel(candidate);
    const kind = candidate.command.kind;
    const step = record(candidate.step).kind;
    const { mutation, policy, rights } = record(evidence);
    const targetValue = record(record(candidate.expected).target);
    requireFact(evidence.channel === 'desk' && mutation && mutation.state === 'live' && live(mutation, now)
      && live(policy, now) && rights && live(rights, now) && live(evidence.link, now));
    const caller = mutation.subject;
    const config = policy.config;
    requireFact(targetValue.tenantId === config.tenantId && targetValue.installationId === config.installationId
      && targetValue.boardId === config.boardId && equal(deployment(targetValue.deployment), deployment(rights.deployment))
      && (candidate.actor === null || equal(subject(candidate.actor), subject(caller.identity))));
    requireFact(Array.isArray(rights.grant.actions)
      && authorizeSpaceAction(config, caller, { spaceId: targetValue.spaceId, action: cancel ? 'read' : 'approve' }, rights.grant).allowed);
    requireFact(mutation.step === step);
    const actor: Attempt = {
      submissionId: id(candidate.submissionId), subject: caller.identity, sessionRef: id(mutation.sessionRef), channel: evidence.channel,
    };
    if (cancel) {
      requireFact(step === 'cancel' && candidate.step.challengeId === null && mutation.checkedAction === 'task-cancel');
      return evaluateCancellation(evidence, candidate, actor, now);
    }
    requireFact((kind === 'approve' || kind === 'deny' || kind === 'answer')
      && (step === 'initial' || step === 'confirm' || step === 'dismiss')
      && mutation.checkedAction === `decision-${step}:${kind}`);
    return evaluateDecision(evidence, candidate, actor, now);
  } catch (error) {
    if (error === invalid || error instanceof TypeError) return 'ineligible';
    throw error;
  }
}
