import { isDeepStrictEqual } from 'node:util';
import type { RequestSnapshot, TimelineEntry } from '../../domain/request-view.js';

/** Supplied by Desk policy, not inferred from SDK access. */
export type ApprovedBoardSpace = RequestSnapshot['space'];

export type CurrentClaim = 'observed' | 'absent' | 'unconfirmed';

export type BoardTaskObservation = Readonly<{
  request: RequestSnapshot;
  owner: string;
  actor: string;
  claimant: string | null;
  currentClaim: CurrentClaim;
  /** Board settlement text, not a result-message identity. */
  result: string | null;
}>;

export class BoardReadError extends Error {
  constructor(
    readonly kind: 'invalid-scope' | 'not-visible' | 'unavailable' | 'unsupported' | 'ambiguous' | 'throttled' | 'cursor-expired',
    readonly status?: number,
    /** SDK Retry-After, in seconds. */
    readonly retryAfter?: number,
  ) {
    super(`Board read: ${kind}`);
    this.name = 'BoardReadError';
  }
}

export type BoardTaskFacts = Readonly<{
  state: string;
  owner: string;
  actor: string;
  claimant: string | null;
  blockedKind: string | null;
  blockedReason?: string;
  result: string | null;
  reason: string | null;
  needs: readonly string[];
}>;

type Identity = Readonly<{ id: string; rootId: string; thread: string; channel: string }>;
export type BoardAttachment = Readonly<{ id: string; name: string; type: string; size: number }>;
type Fields = { text: string; instant: number; task: BoardTaskFacts; revision: number; taskPresent: boolean;
  attachments: readonly BoardAttachment[]; lease: LocalLeaseStamp };
type Facts = Readonly<Partial<Fields>>;

export type BoardMessageObservation = Identity & Readonly<{
  replyTo: string | null;
  version: number;
  deleted?: boolean;
  fields?: Facts;
}>;

export type LocalWitness = BoardMessageObservation & Readonly<{
  deleted: boolean;
  fields: Facts & Readonly<{ revision: number }>;
}>;

type LeaseHolder = Readonly<{ actor: string; until: string }>;
export type LocalLeaseStamp = Readonly<{ state: string; epoch: number; claim: LeaseHolder | null }>;
export type LocalLeaseEvent = Readonly<{ epoch: number; actor?: string; until?: string }>;
export type LocalFeedEntry = Readonly<{ index: number; kind: string; message: LocalWitness;
  leaseEvent: LocalLeaseEvent | undefined }>;

export type LocalCandidate = Readonly<{
  observations: readonly LocalWitness[];
  watermarks: readonly number[];
} & ({ batch: BoardReadBatch } | { missing: true; source: object; space: ApprovedBoardSpace })>;

type BoardRecord = Identity & Readonly<{ version: number; replyTo: string | null }> & (
  | Readonly<{ deleted: true }>
  | Readonly<{ deleted: false; text: string; instant: number; task?: BoardTaskFacts; lease?: LocalLeaseStamp;
    attachments: readonly BoardAttachment[] }>
);

/** Completed traversal, not an atomic snapshot or an event checkpoint. Server-only. */
export type BoardReadBatch = Readonly<{
  source: object;
  space: ApprovedBoardSpace;
  selectedRootIds: ReadonlySet<string>;
  records: ReadonlyMap<string, BoardRecord>;
}>;

type Association = { identity: Identity; replyTo?: string | null };
type Evidence = {
  version: number;
  earliestDeletion: number;
  newestLive: number;
  deleted?: boolean;
  facts: Partial<Fields>;
  conflict: boolean;
};

type ReadEvidence = {
  associations: Map<string, Association>;
  rootByThread: Map<string, string>;
  messages: Map<string, Evidence>;
};

function readEvidence(): ReadEvidence {
  return {
    associations: new Map(),
    rootByThread: new Map(),
    messages: new Map(),
  };
}

// Compare epochs and holders across feed and detail. Feed lifecycle state is
// proof-only: an independent unknown status still belongs to ordinary reads.
function conflictsWith(known: Facts, incoming: Facts, feedOnly = false) {
  return leaseConflict(known.lease, incoming.lease, feedOnly) ||
    taskConflict(known.task, incoming.task, !feedOnly) ||
    factKeys.some((key) => known[key] !== undefined && incoming[key] !== undefined &&
      !isDeepStrictEqual(known[key], incoming[key]));
}

function leaseConflict(known: LocalLeaseStamp | undefined, incoming: LocalLeaseStamp | undefined, feedOnly = false) {
  return known !== undefined && incoming !== undefined && (known.epoch !== incoming.epoch ||
    !isDeepStrictEqual(known.claim, incoming.claim) || (feedOnly && known.state !== incoming.state));
}

const taskStates = { waiting: true, ready: true, claimed: true, blocked: true, completed: true, failed: true, canceled: true };

function taskConflict(known: BoardTaskFacts | undefined, incoming: BoardTaskFacts | undefined, guard: boolean) {
  if (!known || !incoming) return false;
  // A future state is not a veto against independent current content. Two known
  // states can still disagree, and all other task facts must agree at this version.
  if (guard && known.state !== incoming.state &&
      (!Object.hasOwn(taskStates, known.state) || !Object.hasOwn(taskStates, incoming.state)))
    return !isDeepStrictEqual({ ...known, state: incoming.state }, incoming);
  return !isDeepStrictEqual(known, incoming);
}

export function localIndex(value: unknown): number {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,15})$/.test(value)) ambiguous();
  const index = Number(value);
  if (!Number.isSafeInteger(index)) ambiguous();
  return index;
}

export function checkLocalWitness(message: LocalWitness, upper: number) {
  const { id, rootId, replyTo, version, deleted, fields: { revision } } = message;
  const posted = localIndex(id);
  const root = localIndex(rootId);
  if (root === 0 || root > posted || (replyTo !== null && (localIndex(replyTo) <= root || localIndex(replyTo) >= posted)) ||
      !Number.isSafeInteger(revision) || !Number.isSafeInteger(version) ||
      posted > revision || revision > version || version > upper || (deleted && posted === revision)) ambiguous();
}

export function mergeLocalWitness(known: LocalWitness, incoming: LocalWitness): LocalWitness {
  const { fields, ...identity } = known;
  const { fields: next, ...other } = incoming;
  if (!isDeepStrictEqual(identity, other) || conflictsWith(fields, next, true)) ambiguous();
  return { ...identity, fields: { ...fields, ...next } };
}

function ambiguous(): never {
  throw new BoardReadError('ambiguous');
}

function isRef(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

const factKeys = ['text', 'instant', 'revision', 'taskPresent', 'attachments'] as const satisfies readonly (keyof Fields)[];

/** Absent fields add no information; disagreeing known fields never replace one another. */
function mergeFacts(target: Partial<Fields>, incoming: Facts | undefined, guard = false): boolean {
  let conflict = false;
  function merge<K extends keyof Fields>(key: K, next: Fields[K] | undefined) {
    if (next === undefined) return;
    const previous = target[key];
    if (previous === undefined) target[key] = next;
    else if (!isDeepStrictEqual(previous, next)) conflict = true;
  }
  if (incoming) {
    for (const key of factKeys) merge(key, incoming[key]);
    if (taskConflict(target.task, incoming.task, guard)) conflict = true;
    if (incoming.task && (!target.task || (guard &&
        !Object.hasOwn(taskStates, target.task.state) && Object.hasOwn(taskStates, incoming.task.state))))
      target.task = incoming.task;
    if (leaseConflict(target.lease, incoming.lease)) conflict = true;
    if (incoming.lease !== undefined) target.lease ??= incoming.lease;
  }
  return conflict;
}

export function checkLocalSpace(channel: string) {
  // Pinned SDK ChannelPath (not exported); TasksQuery.channel is looser.
  if (typeof channel !== 'string' || channel.length > 2048 || !/^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*)*$/.test(channel)) {
    throw new BoardReadError('invalid-scope');
  }
}

function associate(writes: ReadEvidence, message: BoardMessageObservation, base?: ReadEvidence) {
  const { id, rootId, thread, channel, replyTo, version, deleted, fields } = message;
  const isRoot = id === rootId;
  if (!isRef(id) || !isRef(rootId) || !isRef(thread) || !isRef(channel) ||
      !Number.isSafeInteger(version) || version < 0 ||
      (deleted !== undefined && typeof deleted !== 'boolean') ||
      (fields?.instant !== undefined && !Number.isFinite(fields.instant)) ||
      (fields?.text !== undefined && typeof fields.text !== 'string') ||
      (fields?.revision !== undefined && (!Number.isSafeInteger(fields.revision) || fields.revision < 0)) ||
      (replyTo !== null && (!isRef(replyTo) || isRoot || replyTo === id || replyTo === rootId)) ||
      (deleted === true && !!fields?.attachments?.length) ||
      (fields?.task !== undefined && !isRoot)) ambiguous();

  // Register all associations, even for unselected rows/references and losing versions.
  const knownRoot = writes.rootByThread.get(thread) ?? base?.rootByThread.get(thread);
  if (knownRoot !== undefined && knownRoot !== rootId) ambiguous();
  if (knownRoot === undefined) writes.rootByThread.set(thread, rootId);
  bind(id, replyTo);
  if (!isRoot) bind(rootId);
  if (replyTo !== null) bind(replyTo);

  function bind(ref: string, parent?: string | null) {
    const known = writes.associations.get(ref) ?? base?.associations.get(ref);
    if (known && (known.identity.rootId !== rootId || known.identity.thread !== thread ||
        known.identity.channel !== channel ||
        (parent !== undefined && known.replyTo !== undefined && known.replyTo !== parent))) ambiguous();
    if (!known || (parent !== undefined && known.replyTo === undefined)) {
      writes.associations.set(ref, { identity: { id: ref, rootId, thread, channel },
        ...(parent === undefined ? {} : { replyTo: parent }) });
    }
  }
}

function reduceEvidence(seen: Evidence, { version, deleted, fields }: BoardMessageObservation, guard = false) {
  if (deleted === true) seen.earliestDeletion = Math.min(seen.earliestDeletion, version, fields?.revision ?? version);
  if (deleted === false) seen.newestLive = Math.max(seen.newestLive, version);
  if (seen.newestLive >= seen.earliestDeletion) ambiguous();
  if (version < seen.version) return;
  if (version > seen.version) {
    seen.version = version;
    seen.facts = {};
    seen.conflict = false;
    delete seen.deleted;
  }
  if (deleted !== undefined) seen.deleted = deleted;
  if (mergeFacts(seen.facts, fields, guard)) seen.conflict = true;
}

function emptyEvidence(): Evidence {
  return { version: -1, earliestDeletion: Infinity, newestLive: -Infinity, facts: {}, conflict: false };
}

export function collectBoardRead(source: object, { id: channel, title }: ApprovedBoardSpace) {
  checkLocalSpace(channel);
  const space = { id: channel, title };
  const selectedRootIds = new Set<string>();
  const collected = readEvidence();
  const detail = new Map<string, Partial<Fields>>();

  function observe(message: BoardMessageObservation, role: 'selection' | 'summary' | 'detail') {
    const { id, rootId, version, deleted, fields } = message;
    associate(collected, message);
    if (role === 'selection') {
      if (id !== rootId) ambiguous();
      if (message.channel === channel) selectedRootIds.add(id);
    }
    let seen = collected.messages.get(id);
    if (!seen) collected.messages.set(id, seen = emptyEvidence());
    if (version > seen.version) detail.delete(id);
    reduceEvidence(seen, message);
    if (role === 'detail' && version === seen.version && deleted !== true) {
      let facts = detail.get(id);
      if (!facts) detail.set(id, facts = {});
      mergeFacts(facts, fields);
    }
  }

  function validateWinningRows(records?: Map<string, BoardRecord>) {
    for (const [id, seen] of collected.messages) {
      if (seen.conflict) ambiguous();
      if (!records) continue;
      const { identity, replyTo } = collected.associations.get(id)!;
      if (!selectedRootIds.has(identity.rootId)) continue;
      if (replyTo === undefined) ambiguous();
      const base = { ...identity, replyTo, version: seen.version };
      if (seen.deleted === true) records.set(id, { ...base, deleted: true });
      else {
        const { text, instant, task, attachments, lease } = detail.get(id) ?? {};
        if (seen.deleted !== false || text === undefined || instant === undefined || attachments === undefined ||
            (id === identity.rootId && task === undefined)) ambiguous();
        records.set(id, { ...base, deleted: false, text, instant, attachments, ...(task && { task }), ...(lease && { lease }) });
      }
    }
  }

  function finish(): BoardReadBatch {
    const records = new Map<string, BoardRecord>();
    validateWinningRows(records);
    return { source, space, selectedRootIds, records };
  }

  return { observe, selectedRootIds: selectedRootIds as ReadonlySet<string>,
    validateSelection: () => validateWinningRows(), finish };
}

/** Persistent veto evidence, not a reducer or an alternate source of content. */
export function createLocalWitnessGuard(source: object, space: ApprovedBoardSpace) {
  const committed = readEvidence();
  const frontier = new Map<string, LocalFeedEntry>();

  function stage(next: ReadEvidence, message: LocalWitness) {
    associate(next, message, committed);
    const { id, version, fields } = message;
    const known = committed.messages.get(id);
    if (known?.version === version && conflictsWith(known.facts, fields)) ambiguous();
    let seen = next.messages.get(id);
    if (!seen) {
      seen = known ? { ...known, facts: { ...known.facts } } : emptyEvidence();
      next.messages.set(id, seen);
    }
    reduceEvidence(seen, message, true);
  }

  function commit(next: ReadEvidence) {
    for (const [id, value] of next.associations) committed.associations.set(id, value);
    for (const [thread, root] of next.rootByThread) committed.rootByThread.set(thread, root);
    for (const [id, seen] of next.messages) committed.messages.set(id, seen);
  }

  function admitFeed(entries: readonly LocalFeedEntry[]) {
    if (!entries.length) return;
    const next = readEvidence();
    const chronological = new Map<string, LocalFeedEntry>();
    for (const entry of entries) {
      let { message } = entry;
      const known = chronological.get(message.id) ?? frontier.get(message.id);
      if (message.channel !== space.id) ambiguous();
      if (known) {
        const prior = known.message;
        const revision = message.fields.revision;
        const priorRevision = prior.fields.revision;
        // Any changed stamp must come from an event after the prior after-view.
        if (entry.index <= known.index || message.version < prior.version || revision < priorRevision ||
            (message.version > prior.version && message.version <= known.index) ||
            (revision > priorRevision && revision <= known.index) ||
            (prior.deleted && (!message.deleted || revision !== priorRevision))) ambiguous();
        if (message.version === prior.version) message = mergeLocalWitness(prior, message);
      }
      stage(next, message);
      chronological.set(message.id, { ...entry, message });
    }
    commit(next);
    for (const [id, entry] of chronological) frontier.set(id, entry);
  }

  function admitCandidate(candidate: LocalCandidate, cursor: number): boolean {
    const { observations, watermarks } = candidate;
    const scope = 'batch' in candidate ? candidate.batch : candidate;
    if (scope.source !== source || scope.space.id !== space.id || scope.space.title !== space.title ||
        !watermarks.length || watermarks.some((watermark) => watermark !== cursor)) ambiguous();
    const next = readEvidence();
    let stale = false;
    for (const message of observations) {
      checkLocalWitness(message, cursor);
      stage(next, message);
      if (message.version < (committed.messages.get(message.id)?.version ?? 0)) stale = true;
    }
    for (const seen of next.messages.values()) if (seen.conflict) ambiguous();
    if (stale) return false;
    if ('batch' in candidate) {
      const { records } = candidate.batch;
      for (const [id, seen] of committed.messages) {
        if (seen.deleted !== false || (next.messages.get(id) ?? seen).deleted === true || records.has(id)) continue;
        const { rootId } = committed.associations.get(id)!.identity;
        // Require known live replies only under a root selected and still live in this batch.
        if (id !== rootId && records.get(rootId)?.deleted === false) return false;
      }
    }
    commit(next);
    return true;
  }

  return { admitFeed, admitCandidate, rewind: () => frontier.clear() };
}

export function projectBoardSpace(
  { space, selectedRootIds, records }: BoardReadBatch,
  requestId?: string,
): readonly BoardTaskObservation[] {
  if (requestId !== undefined && !selectedRootIds.has(requestId)) return [];
  const entriesByRoot = new Map<string, TimelineEntry[]>();
  for (const record of records.values()) {
    if (record.deleted || (requestId !== undefined && record.rootId !== requestId) || records.get(record.rootId)?.deleted) continue;
    const { id, rootId, instant, text } = record;
    let entries = entriesByRoot.get(rootId);
    if (!entries) entriesByRoot.set(rootId, entries = []);
    entries.push({ id, kind: id === rootId ? 'requirement' : 'reply', instant, text });
  }
  const rows: BoardTaskObservation[] = [];
  for (const id of requestId === undefined ? selectedRootIds : [requestId]) {
    const root = records.get(id)!;
    if (root.deleted) continue;
    const { state, owner, actor, claimant, blockedKind, result, reason, needs } = root.task!;
    const currentClaim: CurrentClaim = state === 'claimed'
      ? (claimant?.trim() ? 'observed' : 'unconfirmed')
      : (claimant === null ? 'absent' : 'unconfirmed');
    const blockKind = state === 'blocked' ?
      (blockedKind === 'awaiting_approval' ? 'approval' : blockedKind === 'needs_input' ? 'question' : undefined) : undefined;
    const target = state === 'waiting' && needs.length === 1 && needs[0] !== id ? records.get(needs[0]!) : undefined;
    rows.push({
      request: {
        id, title: root.text, space, sourceStatus: state, entries: entriesByRoot.get(id)!,
        ...(blockKind === undefined ? {} : { blockKind }),
        ...(state === 'failed' && reason !== null ? { failureReason: reason } : {}),
        ...(state === 'canceled' && reason !== null ? { cancellationReason: reason } : {}),
        ...(target && !target.deleted && selectedRootIds.has(target.id) ?
          { dependency: { id: target.id, title: target.text } } : {}),
      },
      owner, actor, claimant, currentClaim, result,
    });
  }
  return rows;
}
