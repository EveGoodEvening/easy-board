import { isDeepStrictEqual } from 'node:util';
import { bindLocalBoardReader, LocalBoardDetailDenied, type LocalAcquisition, type LocalBoardEventSource,
  type LocalContinuation } from './local-reader.js';
import { BoardReadError, createLocalWitnessGuard, type ApprovedBoardSpace, type BoardReadBatch, type LocalCandidate,
  type LocalFeedEntry, type LocalLeaseStamp } from './read-model.js';

export type ObservedRequeue = 'ready' | 'reclaimed';
export type LocalBoardReady = Readonly<{ kind: 'ready'; cursor: string; batch: BoardReadBatch;
  requeueNotice(spaceId: string, rootId: string): ObservedRequeue | undefined }>;
export type LocalBoardRefresh =
  | LocalBoardReady
  | Readonly<{ kind: 'missing' }>
  | Readonly<{ kind: 'retry' }>
  | Readonly<{ kind: 'stale' }>
  | Readonly<{ kind: 'error'; error: BoardReadError; retryAt?: number }>;

export interface LocalBoardReconciler {
  refresh(requestId?: string, acquire?: LocalAcquisition, selectedDocument?: boolean): Promise<LocalBoardRefresh>;
  /** Synchronous veto for authoritative observations held across another acquisition or session check. */
  isCurrent(result: LocalBoardRefresh): boolean;
  isCurrentThrottle(result: LocalBoardRefresh): boolean;
  /** Clock sampled at a selected document's real acquisition failure, before any newer acquisition. */
  currentReadFailure(result: LocalBoardRefresh): number | undefined;
}

type RefreshError = Extract<LocalBoardRefresh, { kind: 'error' }>;
const POLL_BUDGET = 3;

type LeaseWitness = Readonly<{
  thread: string;
  version: number;
  stamp: LocalLeaseStamp;
  observedClaim?: true;
  cause?: ObservedRequeue;
}>;

// A corroborated root stamp can veto impossible transitions without proving a claim.
// Only an applied claim observed here can arm an episode.
function advanceLease(known: LeaseWitness | undefined, { index, kind, message, leaseEvent }: LocalFeedEntry): LeaseWitness | undefined {
  const { fields: { lease }, thread, version } = message;
  if (message.deleted || !lease) return undefined;
  if (version !== index && known?.version === version) return known;
  const witness = { thread, version, stamp: lease };
  if (version !== index) return witness;
  if (leaseEvent && known) {
    const prior = known.stamp;
    if (lease.epoch < prior.epoch || (lease.epoch === prior.epoch && kind === 'task.claimed'))
      throw new BoardReadError('ambiguous');
    if (lease.epoch === prior.epoch) {
      // At this epoch no omitted event can reestablish or change its holder.
      switch (prior.state) {
        case 'blocked':
        case 'canceled':
        case 'completed':
        case 'failed':
        case 'ready':
        case 'waiting':
          throw new BoardReadError('ambiguous');
        case 'claimed':
          if (kind === 'task.renewed' && prior.claim && prior.claim.actor !== lease.claim?.actor)
            throw new BoardReadError('ambiguous');
      }
    }
  }
  switch (kind) {
    case 'task.claimed':
      return { ...witness, observedClaim: true,
        ...(known?.cause === 'ready' && lease.epoch === known.stamp.epoch + 1 && { cause: 'reclaimed' }) };
    case 'task.expired':
      return known?.observedClaim && known.stamp.epoch === lease.epoch ? { ...witness, cause: 'ready' } : witness;
    case 'task.renewed':
      return known?.observedClaim && known.stamp.epoch === lease.epoch ? { ...known, ...witness } : witness;
    case 'task.assigned':
    case 'message.edited':
      return known && isDeepStrictEqual(known.stamp, lease) ? { ...known, ...witness } : witness;
    default:
      return witness;
  }
}

/**
 * One server-only reconciler per local source and approved space/authorization revision.
 * Its cursor is a feed checkpoint, never a read snapshot or authorization proof. Only a
 * new complete traversal supplies content; failures do not return the previous projection.
 */
export function reconcileLocalBoard(
  source: LocalBoardEventSource,
  approvedSpace: ApprovedBoardSpace,
  { pageSize = 50, now = Date.now } = {},
): LocalBoardReconciler {
  const space = { ...approvedSpace };
  const reader = bindLocalBoardReader(source, space, pageSize);
  const guard = createLocalWitnessGuard(source, space);
  let cursor = 0;
  let highWater = 0;
  let replayTarget: number | undefined;
  const episodes = new Map<string, LeaseWitness>();
  let noticeFloor: number | undefined = 0;
  let pending: { requestId: string | undefined; guarded: boolean; selectedDocument: boolean; result: Promise<LocalBoardRefresh> } | undefined;
  let throttle: RefreshError | undefined;
  let readFailure: { result: RefreshError; at: number } | undefined;
  let revision = 0;
  const admissions = new WeakMap<LocalBoardRefresh, number>();

  function admit(result: LocalBoardRefresh): LocalBoardRefresh {
    admissions.set(result, ++revision);
    return result;
  }

  function failure(error: BoardReadError, selectedDocument: boolean): RefreshError {
    if (error.kind !== 'throttled') {
      const result: RefreshError = { kind: 'error', error };
      if (selectedDocument && error.kind === 'unavailable' && error.status === 503) readFailure = { result, at: now() };
      return result;
    }
    const current = now();
    const retryAt = (Number.isFinite(current) ? current : 0) + (error.retryAfter ?? 1) * 1000;
    const result: RefreshError = { kind: 'error', error, retryAt };
    throttle = result;
    if (selectedDocument && error.status === 429) readFailure = { result, at: current };
    return result;
  }

  async function refresh(requestId: string | undefined, acquire: LocalAcquisition | undefined, selectedDocument: boolean): Promise<LocalBoardRefresh> {
    const current = now();
    if (throttle?.retryAt !== undefined && Number.isFinite(current) && current < throttle.retryAt) return throttle;
    throttle = undefined;
    readFailure = undefined;
    let remaining = POLL_BUDGET;
    let rewound = false;

    // Count calls at the acquisition seam, even if transport, decoding or admission fails.
    async function scan(): Promise<'advanced' | 'unchanged' | 'rewound'> {
      remaining--;
      let page: LocalContinuation;
      try {
        page = await reader.continuation(cursor, acquire);
      } catch (error) {
        if (!(error instanceof BoardReadError) || error.kind !== 'cursor-expired' || rewound || cursor === 0) throw error;
        rewound = true;
        replayTarget = highWater;
        cursor = 0;
        guard.rewind();
        episodes.clear();
        noticeFloor = undefined;
        revision++;
        return 'rewound';
      }
      if (page.source !== source || page.space !== space || page.after !== cursor) throw new BoardReadError('ambiguous');
      let staged: Map<string, LeaseWitness | undefined> | undefined;
      if (noticeFloor !== undefined) for (const entry of page.entries) {
        const { id, rootId } = entry.message;
        if (id !== rootId || entry.index <= noticeFloor) continue;
        const known = staged?.has(id) ? staged.get(id) : episodes.get(id);
        const next = advanceLease(known, entry);
        if (known !== next) (staged ??= new Map()).set(id, next);
      }
      guard.admitFeed(page.entries);
      if (staged) for (const [id, episode] of staged) {
        if (episode) episodes.set(id, episode);
        else episodes.delete(id);
      }
      if (page.cursor !== cursor) revision++;
      // Commit the fully admitted page and checkpoint without yielding.
      cursor = page.cursor;
      highWater = Math.max(highWater, cursor);
      if (replayTarget !== undefined && cursor >= replayTarget) replayTarget = undefined;
      return cursor === page.after ? 'unchanged' : 'advanced';
    }

    try {
      while (remaining > 0) {
        if (await scan() !== 'unchanged') continue;
        if (replayTarget !== undefined) throw new BoardReadError('cursor-expired');
        if (remaining === 0) break; // Reserve closing capacity before traversal.
        const opening = cursor;
        let candidate: LocalCandidate | undefined;
        let inconsistent: BoardReadError | undefined;
        try {
          candidate = await reader.candidate(opening, requestId, acquire);
        } catch (error) {
          if (!(error instanceof BoardReadError) || error.kind !== 'ambiguous') throw error;
          // A concurrent update can also cross summary/detail reduction.
          inconsistent = error;
        }
        if (!candidate && !inconsistent) break; // Projection has not caught up.
        if (await scan() !== 'unchanged') continue;
        if (inconsistent) throw inconsistent;
        if (!candidate || !guard.admitCandidate(candidate, opening)) break;
        // A complete, unchanged traversal—not the end of replay—sets the new floor.
        noticeFloor ??= opening;
        // Fresh state can disqualify a notice, never supply the missing event proof.
        for (const { id, rootId, version, fields } of candidate.observations) {
          if (id !== rootId) continue;
          const witness = episodes.get(id);
          if (!witness) continue;
          if (version > witness.version) episodes.delete(id);
          else if (version === witness.version && (witness.cause || witness.observedClaim) &&
              fields.lease?.state !== witness.stamp.state) {
            episodes.set(id, { thread: witness.thread, version, stamp: witness.stamp });
          }
        }
        if (!('batch' in candidate)) return admit({ kind: 'missing' });
        const { batch } = candidate;
        let notices: Map<string, ObservedRequeue> | undefined;
        for (const id of requestId === undefined ? batch.selectedRootIds : [requestId]) {
          const witness = episodes.get(id);
          if (!witness?.cause || (witness.cause === 'reclaimed' && requestId !== id)) continue;
          const root = batch.records.get(id);
          if (root && !root.deleted && root.rootId === id && root.channel === space.id &&
              root.thread === witness.thread && root.version === witness.version &&
              root.task?.state === witness.stamp.state && isDeepStrictEqual(root.lease, witness.stamp))
            (notices ??= new Map()).set(id, witness.cause);
        }
        return admit(Object.freeze({ kind: 'ready', cursor: String(cursor), batch,
          requeueNotice: (spaceId: string, rootId: string) => spaceId === space.id ? notices?.get(rootId) : undefined }));
      }
      return { kind: 'stale' };
    } catch (error) {
      if (!(error instanceof BoardReadError)) throw error;
      const result = failure(error, selectedDocument);
      return error.kind === 'not-visible' || error instanceof LocalBoardDetailDenied ? admit(result) : result;
    }
  }

  return {
    isCurrent(result) {
      return admissions.get(result) === revision;
    },
    isCurrentThrottle(result) {
      return result === throttle && throttle.retryAt !== undefined && throttle.error.retryAfter !== undefined &&
        now() < throttle.retryAt;
    },
    currentReadFailure(result) {
      return readFailure?.result === result ? readFailure.at : undefined;
    },
    refresh(requestId, acquire, selectedDocument = false) {
      // Keep the feed single-flight. A different target waits but must pass its caller's
      // authority gate again before starting any new acquisition.
      if (pending) return !acquire && !pending.guarded && pending.requestId === requestId &&
        pending.selectedDocument === selectedDocument ? pending.result :
        pending.result.then(() => ({ kind: 'retry' }), () => ({ kind: 'retry' }));
      const result = refresh(requestId, acquire, selectedDocument).finally(() => { pending = undefined; });
      pending = { requestId, guarded: acquire !== undefined, selectedDocument, result };
      return result;
    },
  };
}
