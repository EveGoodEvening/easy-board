type Submission = Readonly<{
  sourceId: string;
  tenantId: string;
  installationId: string;
  boardId: string;
  spaceId: string;
  submissionId: string;
}>;

type ReadIdentity = Readonly<{
  acquisitionId: string;
  sourceRevision: string;
}>;

type RequestTarget = Submission & Readonly<{ rootId?: string }>;
type CurrentRead = RequestTarget & ReadIdentity & Readonly<{ state: 'current' }>;

type EvidenceBinding = Submission & Readonly<{ rootId: string }> & ReadIdentity;
type ReadFailure = 'stale' | 'rebuilding' | 'conflicted' | 'unavailable' | 'revoked';

export type FirstRequestInput = Readonly<{
  // Server-bound original submission; a verified live root can supply its root ID if not yet known.
  expected: RequestTarget;
  attempt: 'draft' | 'no-write' | 'uncertain' | 'confirmed';
  // Independently admitted read context; acquisition and revision IDs are scoped to this target.
  read?: CurrentRead | Readonly<{ state: ReadFailure }>;
  // These are separately admitted facts, not receipts, display fields or raw snapshots.
  root?: EvidenceBinding & Readonly<{ sourceStatus: string }>;
  claim?: EvidenceBinding & (Readonly<{
    kind: 'current';
    sourceStatus: string;
    claimantId: string | null;
    runId?: string;
  }> | Readonly<{
    kind: 'verified-first';
    claimantId: string;
  }>);
  // A verified current work observation for this exact claim instance, not just this actor.
  work?: EvidenceBinding & Readonly<{ claimRunId: string }>;
}>;

type Milestone = 'unknown' | 'observed';

type FirstRequestPresentation = Readonly<{
  state: ReadFailure | 'draft' | 'no-write' | 'uncertain' | 'queued' | 'created' | 'claimed';
  created: Milestone;
  claim: Milestone;
  work: Milestone;
  homeEligible: boolean;
}>;

function matchesTarget(target: RequestTarget, expected: RequestTarget): boolean {
  return target.sourceId === expected.sourceId && target.tenantId === expected.tenantId &&
    target.installationId === expected.installationId && target.boardId === expected.boardId &&
    target.spaceId === expected.spaceId && target.submissionId === expected.submissionId &&
    (expected.rootId === undefined || target.rootId === expected.rootId);
}

function matchesBinding(fact: EvidenceBinding, read: CurrentRead): boolean {
  return matchesTarget(fact, read) &&
    fact.acquisitionId === read.acquisitionId && fact.sourceRevision === read.sourceRevision;
}

function unobserved(state: FirstRequestPresentation['state']): FirstRequestPresentation {
  return { state, created: 'unknown', claim: 'unknown', work: 'unknown', homeEligible: false };
}

/** Projects only current, admitted evidence. Does not reconcile a send or remember previous observations. */
export function presentFirstRequest({ expected, attempt, read, root, claim, work }: FirstRequestInput): FirstRequestPresentation {
  if (read && read.state !== 'current') return unobserved(read.state);
  if (attempt !== 'confirmed') return unobserved(attempt);
  if (!read || !matchesTarget(read, expected)) return unobserved('unavailable');

  const liveRoot = root && matchesBinding(root, read) ? root : undefined;
  const rootId = expected.rootId ?? liveRoot?.rootId;
  const boundClaim = claim && claim.rootId === rootId && matchesBinding(claim, read) ? claim : undefined;
  const conflictingState = boundClaim?.kind === 'current' && liveRoot !== undefined &&
    boundClaim.sourceStatus !== liveRoot.sourceStatus;
  const claimObserved = !conflictingState && boundClaim !== undefined && !!boundClaim.claimantId?.trim() &&
    (boundClaim.kind === 'verified-first' || boundClaim.sourceStatus === 'claimed');
  const homeEligible = liveRoot !== undefined && claimObserved;
  const workObserved = claimObserved && boundClaim?.kind === 'current' && !!boundClaim.runId?.trim() &&
    work !== undefined && work.claimRunId === boundClaim.runId && work.rootId === rootId &&
    matchesBinding(work, read);

  let state: FirstRequestPresentation['state'];
  if (conflictingState) state = 'conflicted';
  else if (!liveRoot) state = 'unavailable';
  else if (homeEligible) state = 'claimed';
  else if (liveRoot.sourceStatus === 'waiting' || liveRoot.sourceStatus === 'ready') state = 'queued';
  else state = 'created';

  return {
    state,
    created: liveRoot ? 'observed' : 'unknown',
    claim: claimObserved ? 'observed' : 'unknown',
    work: workObserved ? 'observed' : 'unknown',
    homeEligible,
  };
}

type Principal = Readonly<{ issuer: string; subject: string }>;

type AuthorizedRequestRow = Readonly<{
  id: string;
  space: Readonly<{ id: string }>;
  sourceStatus: string;
  assistant?: Readonly<{ id: string }>;
  creator?: Principal;
}>;

type ConcreteState = 'waiting' | 'ready' | 'claimed' | 'blocked' | 'completed' | 'failed' | 'canceled';

export type RequestFilters = Readonly<{
  spaceId?: string;
  assistantId?: string;
  state?: ConcreteState | 'open' | 'unknown';
  mine?: boolean;
}>;

function stateGroup(sourceStatus: string): 'open' | 'terminal' | 'unknown' {
  switch (sourceStatus) {
    case 'waiting':
    case 'ready':
    case 'claimed':
    case 'blocked': return 'open';
    case 'completed':
    case 'failed':
    case 'canceled': return 'terminal';
    default: return 'unknown';
  }
}

/** Call only with an ordered, ready batch already authorized for the canonical viewer. */
export function selectRequests<Row extends AuthorizedRequestRow>(
  rows: readonly Row[], viewer: Principal, { spaceId, assistantId, state, mine }: RequestFilters = {},
): readonly Row[] {
  if (spaceId === undefined && assistantId === undefined && state === undefined && !mine) return rows;
  return rows.filter((row) =>
    (spaceId === undefined || row.space.id === spaceId) &&
    (assistantId === undefined || row.assistant?.id === assistantId) &&
    (state === undefined || (state === 'open' || state === 'unknown'
      ? stateGroup(row.sourceStatus) === state : row.sourceStatus === state)) &&
    (!mine || (row.creator?.issuer === viewer.issuer && row.creator.subject === viewer.subject)));
}
