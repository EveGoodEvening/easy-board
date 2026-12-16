import { presentLocalAgentPresence } from '../domain/agent-local.js';
import { authorizeInstallationRead, authorizeSpaceAction, type BoardSpaceRights, type VerifiedSubject } from './access.js';
import type { BoardReadBatch } from './board/read-model.js';
import type { AccessConfig, InstallationScope, SubjectId } from './config.js';

type PresenceInput = Parameters<typeof presentLocalAgentPresence>[0];
type LocalTarget = PresenceInput['target'];
type LocalDisclosure = NonNullable<PresenceInput['disclosure']>;
type BoardPublication = Pick<LocalTarget, 'mode' | 'source' | 'revision' | 'generation'>;
type Window = Readonly<{ observedAt: number; validUntil: number }>;
type Principal = Readonly<{ realm: string; namespace: string; id: string }>;
type Location = InstallationScope & Readonly<{ boardId: string; realm: string; source: object }>;
type Assistant = Location & Readonly<{ id: string; incarnation: string; owner: Principal; runtime: Principal }>;
type Bound = Window & Readonly<{ assistant: Assistant; policyRevision: string }>;
type ViewerBound = Bound & Readonly<{ subject: SubjectId }>;
type Repository = Readonly<{ namespace: string; id: string }>;
type Pair = Readonly<{ spaceId: string; repository: Repository }>;
type Lifecycle = 'active' | 'paused' | 'removed';
type Condition = 'available' | 'unavailable' | 'unknown';
type Policy = Bound & Readonly<{ name: string; lifecycle: Lifecycle; pairs: readonly Pair[] }>;
type Effective = Bound & Readonly<{ authority: object; pairs: readonly Pair[] }>;
type Publication = Bound & Readonly<{
  target: LocalTarget;
  requested: readonly Pair[];
  effective: Pick<Effective, 'authority' | 'pairs'> | null;
}>;
type Operation = AssistantChange['operation'];
type BatchAdmission = ViewerBound & Readonly<{ publication: BoardPublication; spaceId: string; batch: BoardReadBatch }>;
type Root = Readonly<{ rootId: string; thread: string }>;
type ClaimAdmission = Omit<BatchAdmission, 'policyRevision'> & Readonly<{
  target: LocalTarget;
  expectedRoot: Root & Readonly<{ version: number }>;
}>;
type Field = 'name' | 'lifecycle' | 'owner' | 'principal' | 'profile' | 'requestedScope' | 'observedScope'
  | 'presence' | 'currentRequest' | 'history' | 'health';
type Disclosure = Omit<ViewerBound, 'policyRevision'> & Readonly<{
  fields: readonly Field[];
  pairs: readonly Pair[];
  repositories: readonly Repository[];
  profile?: string;
}>;
type HistoryAdmission = Omit<ViewerBound, 'policyRevision'> & Readonly<{
  original: Publication;
  pairs: readonly Pair[];
  incidents: NonNullable<LocalDisclosure['history']>;
}>;

/** Authority records are separate trusted observations, never populated from a candidate or token claims. */
export type AssistantEvidence = Readonly<{
  subject?: (InstallationScope & Readonly<{ identity: SubjectId }>) | undefined;
  team?: (InstallationScope & Window & Readonly<{ identity: SubjectId; teamMember: boolean }>) | undefined;
  config: AccessConfig;
  mapping?: (Location & Window & Readonly<{ publication: BoardPublication; taskOwnerNamespace: string }>) | undefined;
  association?: (Window & Readonly<{ assistant: Assistant }>) | undefined;
  rights: readonly (BoardSpaceRights & Window)[];
  policies: readonly Policy[];
  controlCondition?: Condition;
  humanControl?: (ViewerBound & Readonly<{ relation: 'owner' | 'delegate' }>) | undefined;
  control: readonly (ViewerBound & Readonly<{ operation: Operation; allowed: boolean; ceiling: readonly Pair[] }>)[];
  repositoryTargets: readonly (ViewerBound & Readonly<{ pair: Pair }>)[];
  effective?: Effective | undefined;
  credential?: (Effective & Readonly<{
    boundary: 'externally-enforced' | 'raw-user' | 'raw-project' | 'profile-only' | 'unknown';
    manage: boolean;
    rawDesk: boolean;
  }>) | undefined;
  workAdmission?: (BatchAdmission & Readonly<{ expectedRoot?: Root | undefined }>) | undefined;
  intake?: (Bound & Readonly<{ taskOwner: Principal; pair: Pair }>) | undefined;
  presenceCondition?: Condition;
  publication?: Publication | undefined;
  presence?: Pick<PresenceInput, 'target'> & Readonly<{
    disclosure: Pick<LocalDisclosure, 'target' | 'current'>;
  }>;
  disclosure?: Disclosure | undefined;
  claims: readonly ClaimAdmission[];
  history: readonly HistoryAdmission[];
}>;

type ExpectedPolicy = Readonly<{ id: string; incarnation: string; policyRevision: string }>;
export type AssistantChange = ExpectedPolicy & (
  | Readonly<{ operation: 'rename'; name: string }>
  | Readonly<{ operation: 'set-scope'; pairs: readonly Pair[] }>
  | Readonly<{ operation: 'pause' | 'remove' }>
);
export type AssistantWork = ExpectedPolicy & Readonly<{
  realm: string; source: object; pair: Pair; rootId: string; version: number;
}>;
type Eligibility = 'eligible' | 'ineligible';
type Context = Readonly<{
  viewer: VerifiedSubject; assistant: Assistant; mapping: NonNullable<AssistantEvidence['mapping']>;
}>;

function text(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.isWellFormed() && !/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(value);
}

function closed(value: unknown, ...keys: string[]) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Reflect.ownKeys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function current(window: Window, now: number) {
  return Number.isFinite(now) && Number.isFinite(window.observedAt) && Number.isFinite(window.validUntil)
    && window.observedAt <= now && now < window.validUntil;
}

function sameInstallation(a: InstallationScope, b: InstallationScope) {
  return a.tenantId === b.tenantId && a.installationId === b.installationId;
}

function sameSubject(a: SubjectId, b: SubjectId) {
  return a.issuer === b.issuer && a.subject === b.subject;
}

function sameLocation(a: Location, b: Location) {
  return sameInstallation(a, b) && a.boardId === b.boardId && a.realm === b.realm && a.source === b.source;
}

function samePrincipal(a: Principal, b: Principal) {
  return a.realm === b.realm && a.namespace === b.namespace && a.id === b.id;
}

function sameAssistant(a: Assistant, b: Assistant) {
  return sameLocation(a, b) && a.id === b.id && a.incarnation === b.incarnation
    && samePrincipal(a.owner, b.owner) && samePrincipal(a.runtime, b.runtime);
}

function sameRepository(a: Repository, b: Repository) {
  return a.namespace === b.namespace && a.id === b.id;
}

function samePair(a: Pair, b: Pair) {
  return a.spaceId === b.spaceId && sameRepository(a.repository, b.repository);
}

function validPair(pair: Pair) {
  return closed(pair, 'spaceId', 'repository') && typeof pair.spaceId === 'string' && pair.spaceId.length <= 2048
    && /^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*)*$/.test(pair.spaceId)
    && closed(pair.repository, 'namespace', 'id') && text(pair.repository.namespace) && text(pair.repository.id);
}

function hasPair(pairs: readonly Pair[], pair: Pair) {
  return pairs.some((entry) => samePair(entry, pair));
}

function validPairs(pairs: readonly Pair[]) {
  if (!Array.isArray(pairs)) return false;
  const seen = new Set<string>();
  for (const pair of pairs) {
    if (!validPair(pair)) return false;
    const key = JSON.stringify([pair.spaceId, pair.repository.namespace, pair.repository.id]);
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

function samePairs(a: readonly Pair[], b: readonly Pair[]) {
  return a.length === b.length && validPairs(b) && a.every((pair) => hasPair(b, pair));
}

function samePublication(a: BoardPublication, b: BoardPublication) {
  return a.mode === 'local' && b.mode === 'local' && a.source === b.source && a.revision === b.revision
    && Number.isSafeInteger(a.generation) && a.generation >= 0 && a.generation === b.generation;
}

function sameTarget(a: LocalTarget, b: LocalTarget) {
  return samePublication(a, b) && a.actor === b.actor && a.fullScope === b.fullScope;
}

function context(e: AssistantEvidence, now: number): Context | undefined {
  const { subject, team, config, mapping, association } = e;
  if (!subject || !team || !mapping || !association || !current(team, now) || !current(mapping, now) || !current(association, now)
    || !sameInstallation(subject, team) || !sameSubject(subject.identity, team.identity)
    || !sameInstallation(subject, mapping) || !sameInstallation(config, mapping) || config.boardId !== mapping.boardId
    || !sameLocation(mapping, association.assistant) || mapping.publication.source !== mapping.source
    || !samePublication(mapping.publication, mapping.publication) || !text(mapping.taskOwnerNamespace)) return;
  const viewer = { ...subject, teamMember: team.teamMember };
  if (authorizeInstallationRead(config, viewer).allowed) return { viewer, assistant: association.assistant, mapping };
}

function admitted(record: Window & { assistant: Assistant }, ctx: Context, now: number) {
  return current(record, now) && sameAssistant(record.assistant, ctx.assistant);
}

function viewerAdmitted(record: Omit<ViewerBound, 'policyRevision'>, ctx: Context, now: number) {
  return admitted(record, ctx, now) && sameSubject(record.subject, ctx.viewer.identity);
}

function policyAt(e: AssistantEvidence, ctx: Context, now: number) {
  const first = e.policies[0];
  if (!first || !text(first.policyRevision) || !text(first.name) || !validPairs(first.pairs)
    || !['active', 'paused', 'removed'].includes(first.lifecycle)) return;
  if (e.policies.every((fact) => admitted(fact, ctx, now) && fact.policyRevision === first.policyRevision
    && fact.lifecycle === first.lifecycle && fact.name === first.name && samePairs(first.pairs, fact.pairs))) return first;
}

function expected(candidate: ExpectedPolicy, policy: Policy) {
  return candidate.id === policy.assistant.id && candidate.incarnation === policy.assistant.incarnation
    && candidate.policyRevision === policy.policyRevision;
}

function canRead(e: AssistantEvidence, ctx: Context, spaceId: string, now: number) {
  return e.rights.some((rights) => current(rights, now)
    && authorizeSpaceAction(e.config, ctx.viewer, { action: 'read', spaceId }, rights).allowed);
}

function targetAllowed(e: AssistantEvidence, ctx: Context, policy: Policy, pair: Pair, now: number) {
  return canRead(e, ctx, pair.spaceId, now) && e.repositoryTargets.some((grant) => viewerAdmitted(grant, ctx, now)
    && grant.policyRevision === policy.policyRevision && samePair(grant.pair, pair));
}

/** Proposal eligibility only; neither acceptance nor a snapshot to apply. */
export function evaluateAssistantChange(e: AssistantEvidence, candidate: AssistantChange, now: number): Eligibility {
  if (!candidate || typeof candidate !== 'object') return 'ineligible';
  const { operation } = candidate;
  const extra = operation === 'rename' ? ['name'] : operation === 'set-scope' ? ['pairs'] : [];
  if (!closed(candidate, 'operation', 'id', 'incarnation', 'policyRevision', ...extra)) return 'ineligible';
  const ctx = context(e, now);
  if (!ctx || e.controlCondition !== 'available') return 'ineligible';
  const policy = policyAt(e, ctx, now);
  const human = e.humanControl;
  if (!policy || policy.lifecycle === 'removed' || !expected(candidate, policy) || !human
    || !viewerAdmitted(human, ctx, now) || human.policyRevision !== policy.policyRevision
    || (human.relation !== 'owner' && human.relation !== 'delegate')) return 'ineligible';
  const grants = e.control.filter((grant) => grant.operation === operation && sameSubject(grant.subject, ctx.viewer.identity));
  const grant = grants[0];
  if (grants.length !== 1 || !grant || grant.allowed !== true || !viewerAdmitted(grant, ctx, now)
    || grant.policyRevision !== policy.policyRevision) return 'ineligible';
  switch (candidate.operation) {
    case 'rename': return text(candidate.name) ? 'eligible' : 'ineligible';
    case 'set-scope': return validPairs(candidate.pairs) && validPairs(grant.ceiling)
      && candidate.pairs.every((pair) => hasPair(grant.ceiling, pair) && targetAllowed(e, ctx, policy, pair, now))
      ? 'eligible' : 'ineligible';
    case 'pause': return policy.lifecycle === 'active' ? 'eligible' : 'ineligible';
    case 'remove': return 'eligible';
    default: return 'ineligible';
  }
}

function effectiveAt(e: AssistantEvidence, ctx: Context, policy: Policy, now: number) {
  const fact = e.effective;
  if (fact && admitted(fact, ctx, now) && fact.policyRevision === policy.policyRevision && validPairs(fact.pairs)) return fact;
}

function matchesEffective(a: Publication['effective'], b: Publication['effective']) {
  return a === null || b === null ? a === b : a.authority === b.authority && samePairs(a.pairs, b.pairs);
}

function currentPublication(e: AssistantEvidence, ctx: Context, policy: Policy, effective: Effective | undefined, now: number) {
  const binding = e.publication;
  if (binding && admitted(binding, ctx, now) && binding.policyRevision === policy.policyRevision
    && binding.target.source === ctx.mapping.source && samePublication(binding.target, binding.target) && text(binding.target.actor)
    && samePairs(policy.pairs, binding.requested) && matchesEffective(effective ?? null, binding.effective)
    && (effective || e.effective === undefined)) return binding;
}

function currentPresence(e: AssistantEvidence, binding: Publication | undefined) {
  const original = e.presence;
  if (binding && original && sameTarget(binding.target, original.target) && sameTarget(original.target, original.disclosure.target)) {
    return { binding, target: original.target, current: e.presenceCondition === 'available' ? original.disclosure.current : undefined };
  }
}

function liveRoot(e: AssistantEvidence, ctx: Context, admission: Omit<BatchAdmission, 'policyRevision'>,
  spaceId: string, rootId: string, thread: string, version: number, now: number) {
  const { batch } = admission;
  if (!viewerAdmitted(admission, ctx, now) || !canRead(e, ctx, spaceId, now) || admission.spaceId !== spaceId
    || !samePublication(ctx.mapping.publication, admission.publication) || batch.source !== ctx.mapping.source
    || batch.space.id !== spaceId || !batch.selectedRootIds.has(rootId) || !text(thread)
    || !Number.isSafeInteger(version) || version < 0) return;
  const root = batch.records.get(rootId);
  if (root && root.deleted === false && root.task && root.id === rootId && root.rootId === rootId && root.replyTo === null
    && root.channel === spaceId && root.thread === thread && root.version === version) return { root, task: root.task };
}

/** Conditional new-work policy only. No claim fence or authority to call Board. */
export function evaluateAssistantWork(e: AssistantEvidence, work: AssistantWork, now: number): Eligibility {
  if (!closed(work, 'id', 'incarnation', 'policyRevision', 'realm', 'source', 'pair', 'rootId', 'version')
    || !validPair(work.pair) || !text(work.rootId)) return 'ineligible';
  const ctx = context(e, now);
  if (!ctx || work.realm !== ctx.mapping.realm || work.source !== ctx.mapping.source) return 'ineligible';
  const policy = policyAt(e, ctx, now);
  if (!policy || policy.lifecycle !== 'active' || !expected(work, policy) || !hasPair(policy.pairs, work.pair)
    || !targetAllowed(e, ctx, policy, work.pair, now)) return 'ineligible';
  const effective = effectiveAt(e, ctx, policy, now);
  const credential = e.credential;
  if (!effective || !hasPair(effective.pairs, work.pair) || !credential || !admitted(credential, ctx, now)
    || credential.policyRevision !== policy.policyRevision || !matchesEffective(effective, credential)
    || credential.boundary !== 'externally-enforced' || credential.manage !== false || credential.rawDesk !== false) return 'ineligible';
  const admission = e.workAdmission;
  const root = admission?.expectedRoot;
  if (!admission || admission.policyRevision !== policy.policyRevision || !root || root.rootId !== work.rootId) return 'ineligible';
  const live = liveRoot(e, ctx, admission, work.pair.spaceId, work.rootId, root.thread, work.version, now);
  const intake = e.intake;
  if (!live || live.task.state !== 'ready' || !text(live.task.owner) || !intake || !admitted(intake, ctx, now)
    || intake.policyRevision !== policy.policyRevision || !samePair(intake.pair, work.pair)
    || !samePrincipal(intake.taskOwner, { realm: ctx.mapping.realm, namespace: ctx.mapping.taskOwnerNamespace, id: live.task.owner })) return 'ineligible';
  const observation = currentPresence(e, currentPublication(e, ctx, policy, effective, now));
  return observation?.current && presentLocalAgentPresence({ target: observation.target, now,
    disclosure: { target: observation.target, current: observation.current } }).presence.kind === 'online' ? 'eligible' : 'ineligible';
}

function claimsAt(e: AssistantEvidence, ctx: Context, currentTarget: LocalTarget | undefined, now: number) {
  let result: Extract<ReturnType<typeof presentLocalAgentPresence>['currentRequest'], { kind: 'observed' }> | null = null;
  for (const claim of e.claims) {
    const { target, expectedRoot, spaceId } = claim;
    if (!samePublication(target, claim.publication) || !text(target.actor)
      || (currentTarget && !sameTarget(target, currentTarget))) continue;
    const { rootId, thread, version } = expectedRoot;
    const live = liveRoot(e, ctx, claim, spaceId, rootId, thread, version, now);
    if (!live || live.task.claimant !== target.actor) continue;
    const coordinate = { ...claim.publication, spaceId, rootId, version };
    const { currentRequest } = presentLocalAgentPresence({ target, now, disclosure: { target, claim: {
      target: coordinate,
      root: { ...coordinate, messageId: rootId, messageVersion: version, deleted: false, observedAt: claim.observedAt, task: live.task },
    } } });
    if (currentRequest.kind !== 'observed') continue;
    if (result && (result.spaceId !== spaceId || result.rootId !== rootId)) return null;
    result = currentRequest;
  }
  return result;
}

function sameHistoryBinding(a: Publication, b: Publication) {
  return sameTarget(a.target, b.target) && a.policyRevision === b.policyRevision && samePairs(a.requested, b.requested)
    && matchesEffective(a.effective, b.effective);
}

function publicPairs(pairs: readonly Pair[], visible: (pair: Pair) => boolean) {
  return { kind: 'partial' as const, pairs: pairs.filter(visible).map(({ spaceId, repository }) => ({
    spaceId, repository: { namespace: repository.namespace, id: repository.id },
  })) };
}

/** Viewer projection only; no inferred runtime health, scope, or task transition. */
export function presentAssistantPolicy(e: AssistantEvidence, now: number) {
  const ctx = context(e, now);
  const disclosure = e.disclosure;
  if (!ctx || !disclosure || !viewerAdmitted(disclosure, ctx, now)) return { kind: 'unavailable' } as const;
  const field = (name: Field) => disclosure.fields.includes(name);
  const repositoryVisible = (pair: Pair) => canRead(e, ctx, pair.spaceId, now)
    && disclosure.repositories.some((repo) => sameRepository(repo, pair.repository));
  const pairVisible = (pair: Pair) => hasPair(disclosure.pairs, pair) && repositoryVisible(pair);
  const policy = policyAt(e, ctx, now);
  const effective = policy && effectiveAt(e, ctx, policy, now);
  const currentBinding = policy && currentPublication(e, ctx, policy, effective, now);
  const observation = field('presence') ? currentPresence(e, currentBinding) : undefined;
  const groups: { original: Publication; incidents: NonNullable<LocalDisclosure['history']>[number][] }[] = [];
  if (field('history')) for (const record of e.history) {
    const { original, pairs } = record;
    if (!viewerAdmitted(record, ctx, now) || !sameAssistant(original.assistant, ctx.assistant)
      || original.target.source !== ctx.mapping.source || !samePublication(original.target, original.target)
      || !validPairs(original.requested) || (original.effective && !validPairs(original.effective.pairs))
      || !validPairs(pairs) || !pairs.every(repositoryVisible)) continue;
    let group = groups.find((group) => sameHistoryBinding(group.original, original));
    if (!group) groups.push(group = { original, incidents: [] });
    for (const incident of record.incidents) group.incidents.push(incident);
  }
  const matching = observation && groups.find((group) => sameHistoryBinding(group.original, observation.binding));
  const projected = observation && presentLocalAgentPresence({ target: observation.target, now, disclosure: {
    target: observation.target, ...(observation.current ? { current: observation.current } : {}),
    ...(field('history') && matching ? { history: matching.incidents } : {}),
  } });
  const incidents = field('history') ? groups.flatMap((group) => {
    const { target } = group.original;
    const records = group === matching && projected ? projected.incidents : presentLocalAgentPresence({ target, now,
      disclosure: { target, history: group.incidents } }).incidents;
    return records.length ? [records] : [];
  }) : null;
  if (incidents && !matching && projected?.incidents.length) incidents.push(projected.incidents);
  return {
    kind: 'admitted' as const,
    name: field('name') ? policy?.name ?? null : null,
    lifecycle: field('lifecycle') ? policy?.lifecycle ?? null : null,
    owner: field('owner') ? ctx.assistant.owner.id : null,
    principal: field('principal') ? ctx.assistant.runtime.id : null,
    profile: field('profile') ? disclosure.profile ?? null : null,
    requestedScope: field('requestedScope') && policy ? publicPairs(policy.pairs, pairVisible) : null,
    observedScope: field('observedScope') && effective ? publicPairs(effective.pairs, pairVisible) : null,
    presence: projected?.presence ?? { kind: 'unknown' as const },
    currentRequest: field('currentRequest') ? claimsAt(e, ctx, currentBinding?.target, now) ?? { kind: 'unknown' as const } : { kind: 'unknown' as const },
    incidents,
    acquisition: field('health') ? { presence: e.presenceCondition ?? 'unknown', control: e.controlCondition ?? 'unknown' } : null,
  };
}
