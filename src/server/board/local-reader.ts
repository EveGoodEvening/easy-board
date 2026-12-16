import { BoardError, HttpError, type Board, type BoardEventView, type MessageView } from '@vercel/board';
import { isDeepStrictEqual } from 'node:util';
import {
  BoardReadError, checkLocalSpace, checkLocalWitness, collectBoardRead, localIndex, mergeLocalWitness,
  type ApprovedBoardSpace, type BoardAttachment, type BoardReadBatch, type BoardTaskFacts, type LocalCandidate,
  type LocalFeedEntry, type LocalLeaseEvent, type LocalLeaseStamp, type LocalWitness,
} from './read-model.js';

/** Inject an explicitly local SDK handle (or a fault wrapper around one), never a hosted handle. */
export type LocalBoardReadSource = Pick<Board, 'threads' | 'thread'> & {
  tasks: Pick<Board['tasks'], 'list'>;
};

export type LocalBoardEventSource = LocalBoardReadSource & Pick<Board, 'poll'>;
export type LocalBoardDownloadSource = LocalBoardEventSource & Pick<Board, 'download'>;
export type LocalAcquisition = <T>(read: () => Promise<T>) => Promise<T>;

export const localAttachmentId = /^(?:[A-Za-z0-9_-]{22}|att_[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(?![^])/u;
const localMediaType = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*(?![^])/u;
const noAttachments: readonly BoardAttachment[] = Object.freeze([]);

function attachmentsOf(value: unknown, deleted: boolean, required = false): readonly BoardAttachment[] | undefined {
  if (value === undefined && (!required || deleted)) return undefined;
  if (!Array.isArray(value) || value.length > 10 || (deleted && value.length)) throw new BoardReadError('ambiguous');
  if (value.length === 0) return noAttachments;
  const ids = new Set<string>();
  return Object.freeze(Array.from(value as readonly unknown[], (descriptor) => {
    requireObject(descriptor);
    const { id, name, type, size } = descriptor as Partial<BoardAttachment>;
    if (typeof id !== 'string' || !localAttachmentId.test(id) || ids.has(id) ||
        typeof name !== 'string' || !name || name.length > 255 || name !== name.trim() ||
        !name.isWellFormed() || /[\/\\\x00-\x1f\x7f\p{Cf}\p{Zl}\p{Zp}]/u.test(name) || name.startsWith('.') ||
        typeof type !== 'string' || type.length > 255 || !localMediaType.test(type) ||
        typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) throw new BoardReadError('ambiguous');
    ids.add(id);
    return Object.freeze({ id, name, type, size });
  }));
}

export type LocalContinuation = Readonly<{
  source: LocalBoardEventSource;
  space: ApprovedBoardSpace;
  after: number;
  cursor: number;
  entries: readonly LocalFeedEntry[];
}>;

// Necessary after-view relations, not an independent implementation of the SDK's folds.
const folds = {
  'actor.seen': 'message-less',
  'channel.created': 'message-less',
  'thread.synced': 'message-less',
  'message.posted': 'post',
  'message.edited': 'edit',
  'message.deleted': 'delete',
  'labels.changed': 'live-change',
  'message.linked': 'live-change',
  'reaction.added': 'live-conditional',
  'reaction.removed': 'live-conditional',
  'message.sync_failed': 'change',
  'message.synced': 'conditional',
  'message.files_synced': 'unchanged',
  'task.created': 'create-task',
  'task.assigned': 'task',
  'task.needs_changed': 'task',
  'task.ready': 'task',
  'task.claimed': 'task',
  'task.renewed': 'task',
  'task.released': 'task',
  'task.expired': 'task',
  'task.completed': 'task',
  'task.failed': 'task',
  'task.blocked': 'task',
  'task.unblocked': 'task',
  'task.canceled': 'task',
  'task.reopened': 'task',
} as const satisfies Record<BoardEventView['type'], string>;

function decodeEvent(event: BoardEventView, channel: string, after: number, cursor: number): LocalFeedEntry {
  requireObject(event);
  const { type, message, payload } = event;
  const index = localIndex(event.cursor);
  if (index <= after || index > cursor) throw new BoardReadError('ambiguous');
  if (typeof type !== 'string') throw new BoardReadError('ambiguous');
  if (!Object.hasOwn(folds, type)) throw new BoardReadError('unsupported');
  const fold = folds[type];
  if (fold === 'message-less') throw new BoardReadError('ambiguous');
  requireObject(message);
  requireObject(payload);
  const { id, re, replyTo, thread, version, revision, deleted } = message;
  if (message.channel !== channel || typeof thread !== 'string' || !thread ||
      typeof deleted !== 'boolean' || re === id || (re === null && replyTo !== null)) {
    throw new BoardReadError('ambiguous');
  }
  const attachments = attachmentsOf(message.attachments, deleted);
  const rootId = re === null ? id : re;
  const fields: { revision: number; text?: string; taskPresent?: true; attachments?: readonly BoardAttachment[];
    lease?: LocalLeaseStamp } = {
    revision, ...(attachments !== undefined && { attachments }),
  };
  const witness = { id, rootId, thread, channel, replyTo, version, deleted, fields };
  checkLocalWitness(witness, index);

  // PayloadView converts the raw schema's numeric message IDs to canonical refs.
  const facts: Readonly<Record<string, unknown>> = payload;
  const changed = version === index;
  const corroboratesText = fold === 'post' || (fold === 'edit' && !deleted);
  if (fold === 'post' ? localIndex(id) !== index || deleted || !changed || revision !== index ||
      facts.channel !== channel || facts.re !== re || facts.replyTo !== replyTo || facts.thread !== thread :
      facts.id !== id || facts.thread !== thread || localIndex(id) >= index) throw new BoardReadError('ambiguous');
  if (corroboratesText) {
    if (typeof facts.text !== 'string' || message.text !== facts.text) throw new BoardReadError('ambiguous');
    fields.text = facts.text;
  }
  switch (fold) {
    case 'post': {
      const posted = attachmentsOf(facts.attachments, false);
      if (posted !== undefined) {
        const corroborated = mergeLocalWitness(witness, { ...witness, fields: { revision, attachments: posted } });
        fields.attachments = corroborated.fields.attachments!;
      }
      break;
    }
    case 'edit':
      if (deleted ? changed : !changed || revision !== index) throw new BoardReadError('ambiguous');
      break;
    case 'delete':
      if (!deleted || (changed && revision !== index)) throw new BoardReadError('ambiguous');
      break;
    default:
      if ((changed && revision === index) ||
          (fold === 'live-change' && changed === deleted) ||
          (fold === 'live-conditional' && deleted && changed) ||
          (fold === 'change' && !changed) || (fold === 'unchanged' && changed)) throw new BoardReadError('ambiguous');
      if (changed && (fold === 'create-task' || fold === 'task')) {
        if (re !== null || (fold === 'create-task' && deleted)) throw new BoardReadError('ambiguous');
        requireObject(message.task);
        fields.taskPresent = true;
      }
  }
  const leaseEvent = decodeLeaseEvent(event);
  if (message.task !== undefined) {
    if (re !== null) throw new BoardReadError('ambiguous');
    if (!deleted) fields.lease = leaseStamp(message.task);
  }
  if (leaseEvent) {
    const stamp = fields.lease;
    if (re !== null) throw new BoardReadError('ambiguous');
    if (changed) {
      if (!stamp || stamp.epoch !== leaseEvent.epoch) throw new BoardReadError('ambiguous');
      if (leaseEvent.until !== undefined) {
        // A renewal records its writer, but changes only the holder's deadline.
        if (stamp.state !== 'claimed' || stamp.claim?.until !== leaseEvent.until ||
            (type === 'task.claimed' && stamp.claim.actor !== leaseEvent.actor))
          throw new BoardReadError('ambiguous');
      } else if (stamp.state !== 'ready' || stamp.claim !== null) {
        throw new BoardReadError('ambiguous');
      }
    }
  }
  return { index, kind: type, message: witness, leaseEvent };
}

function validDeadline(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && Number.isFinite(Date.parse(value));
}

function decodeLeaseEvent(event: BoardEventView): LocalLeaseEvent | undefined {
  switch (event.type) {
    case 'task.claimed':
    case 'task.renewed':
    case 'task.released':
    case 'task.expired': {
      const { payload } = event;
      if (!Number.isSafeInteger(payload.epoch) || payload.epoch <= 0) throw new BoardReadError('ambiguous');
      if (event.type === 'task.expired') return { epoch: payload.epoch };
      const { by } = event.payload;
      requireObject(by);
      if (typeof by.actor !== 'string' || !by.actor.trim() || typeof by.principal !== 'string' ||
          (by.profile !== null && typeof by.profile !== 'string')) throw new BoardReadError('ambiguous');
      if (event.type === 'task.released') return { epoch: payload.epoch, actor: by.actor };
      const { until } = event.payload;
      if (!validDeadline(until)) throw new BoardReadError('ambiguous');
      return { epoch: payload.epoch, actor: by.actor, until };
    }
  }
}

/** Trusted injection must supply the pinned local handle (or its test seam), not a hosted Board. */
export function bindLocalBoardReader(source: LocalBoardEventSource, space: ApprovedBoardSpace, limit: number) {
  const channel = space.id;
  return {
    async continuation(after: number, acquire?: LocalAcquisition): Promise<LocalContinuation> {
      checkLocalSpace(channel);
      const page = await readLocalBoardPage(() => source.poll({ channel, after: String(after), all: true, wait: 0 }),
        'space', acquire);
      requireObject(page);
      requireArray(page.events);
      const cursor = localIndex(page.cursor);
      if (cursor < after || cursor - after > 200) throw new BoardReadError('ambiguous');
      const entries = new Map<number, LocalFeedEntry>();
      for (const event of page.events) {
        const entry = decodeEvent(event, channel, after, cursor);
        const known = entries.get(entry.index);
        if (known && (known.kind !== entry.kind || !isDeepStrictEqual(known.leaseEvent, entry.leaseEvent)))
          throw new BoardReadError('ambiguous');
        entries.set(entry.index, known ? { ...entry, message: mergeLocalWitness(known.message, entry.message) } : entry);
      }
      return { source, space, after, cursor, entries: [...entries.values()].sort((a, b) => a.index - b.index) };
    },
    async candidate(opening: number, requestId?: string, acquire?: LocalAcquisition): Promise<LocalCandidate | undefined> {
      const observations: LocalWitness[] = [];
      const watermarks: number[] = [];
      const batch = await traverse(source, space, limit, { opening, observations, watermarks, requestId }, acquire);
      if (batch === undefined) return undefined;
      return batch === null ? { missing: true, source, space, observations, watermarks } :
        { batch, observations, watermarks };
    },
  };
}

function requireObject(value: unknown): asserts value is object {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BoardReadError('ambiguous');
}

function requireArray(value: unknown): void {
  if (!Array.isArray(value)) throw new BoardReadError('ambiguous');
}

function leaseStamp(task: NonNullable<MessageView['task']>): LocalLeaseStamp {
  requireObject(task);
  const { state, epoch, claim } = task;
  if (typeof state !== 'string' || !state || !Number.isSafeInteger(epoch) || epoch < 0)
    throw new BoardReadError('ambiguous');
  if (claim === null) return { state, epoch, claim: null };
  requireObject(claim);
  const { actor, until } = claim;
  if (typeof actor !== 'string' || !actor.trim() || !validDeadline(until))
    throw new BoardReadError('ambiguous');
  return { state, epoch, claim: { actor, until } };
}

function taskFacts(task: NonNullable<MessageView['task']>): BoardTaskFacts {
  requireObject(task);
  const { state, owner, by: actor, claim, blocked, result, reason, needs } = task;
  const claimant = claim === null ? null : claim?.actor;
  const blockedKind = blocked === null ? null : blocked?.kind;
  const blockedReason = blocked === null ? undefined : blocked?.reason;
  if (typeof state !== 'string' || !state || typeof owner !== 'string' || !owner || typeof actor !== 'string' || !actor ||
      (claimant !== null && typeof claimant !== 'string') || (blockedKind !== null && typeof blockedKind !== 'string') ||
      (blocked !== null && typeof blockedReason !== 'string') ||
      (result !== null && typeof result !== 'string') || (reason !== null && typeof reason !== 'string') ||
      !Array.isArray(needs)) {
    throw new BoardReadError('ambiguous');
  }
  for (const id of needs) if (typeof id !== 'string' || !id) throw new BoardReadError('ambiguous');
  return {
    state, owner, actor, claimant, blockedKind, result, reason, needs: [...needs],
    ...(blockedReason === undefined ? {} : { blockedReason }),
  };
}

function observation(message: MessageView, root?: MessageView, detail = false): LocalWitness {
  requireObject(message);
  const { id, re, replyTo, thread, channel, version, revision, deleted } = message;
  if (typeof deleted !== 'boolean' || !Number.isSafeInteger(revision) ||
      (!deleted && (typeof message.text !== 'string' || typeof message.createdAt !== 'string')) ||
      (root ? re !== root.id || id === root.id || thread !== root.thread || channel !== root.channel ||
        message.task !== undefined : re !== null)) {
    throw new BoardReadError('ambiguous');
  }
  if (deleted && message.task !== undefined) requireObject(message.task);
  const attachments = attachmentsOf(message.attachments, deleted, detail);
  const stamps = { revision, taskPresent: message.task !== undefined, ...(attachments !== undefined && { attachments }) };
  return {
    id, rootId: root?.id ?? id, replyTo, thread, channel, version, deleted,
    fields: deleted ? stamps : {
      ...stamps, text: message.text, instant: Date.parse(message.createdAt),
      ...(message.task === undefined ? {} : { task: taskFacts(message.task), lease: leaseStamp(message.task) }),
    },
  };
}

function advance(seen: Set<string>, cursor: string) {
  if (typeof cursor !== 'string' || !cursor || seen.has(cursor)) throw new BoardReadError('ambiguous');
  seen.add(cursor);
  return cursor;
}

/** A selected object was inaccessible; this is not evidence that its space is denied. */
export class LocalBoardDetailDenied extends BoardReadError {
  constructor(readonly rootId: string, status: number) {
    super('unavailable', status);
  }
}

function readLocalBoardPage<T>(read: () => Promise<T>, scope: 'space' | 'continuation' | { rootId: string },
  acquire?: LocalAcquisition): Promise<T> {
  // Guard failures are private; only the SDK operation is inside error translation.
  const operation = () => translateSdkRead(read, scope);
  return acquire ? acquire(operation) : operation();
}

async function translateSdkRead<T>(read: () => Promise<T>, scope: 'space' | 'continuation' | { rootId: string }): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof BoardError || error instanceof HttpError) {
      const { status } = error;
      if (status === 401 || status === 403 || status === 404) {
        if (typeof scope === 'object') throw new LocalBoardDetailDenied(scope.rootId, status);
        throw new BoardReadError(scope === 'space' ? 'not-visible' : 'unavailable', status);
      }
      if (status === 501) throw new BoardReadError('unsupported', status);
      if (status === 410 && error.code === 'cursor_expired') throw new BoardReadError('cursor-expired', status);
      if (status === 429) {
        const seconds = error.retryAfter;
        // The pinned SDK's wire parser accepts one to six decimal digits.
        throw new BoardReadError('throttled', status,
          seconds !== undefined && Number.isInteger(seconds) && seconds >= 0 && seconds <= 999_999 ? seconds : undefined);
      }
      throw new BoardReadError('unavailable', status);
    }
    throw new BoardReadError('unavailable');
  }
}

export async function readLocalBoardSpace(
  source: LocalBoardReadSource,
  space: ApprovedBoardSpace,
  limit = 50,
): Promise<BoardReadBatch> {
  return (await traverse(source, space, limit))!;
}

async function traverse(
  source: LocalBoardReadSource,
  space: ApprovedBoardSpace,
  limit: number,
  sync?: { opening: number; observations: LocalWitness[]; watermarks: number[]; requestId: string | undefined },
  acquire?: LocalAcquisition,
): Promise<BoardReadBatch | null | undefined> {
  const batch = collectBoardRead(source, space);
  const channel = space.id;
  function observe(message: LocalWitness, role: 'selection' | 'summary' | 'detail') {
    batch.observe(message, role);
    if (sync && message.channel === channel) sync.observations.push(message);
  }

  async function summaries() {
    const threadCursors = new Set<string>();
    let before: string | undefined;
    for (;;) {
      const page = await readLocalBoardPage(() => source.threads({ channel, limit, ...(before === undefined ? {} : { before }) }),
        before === undefined ? 'space' : 'continuation', acquire);
      requireObject(page);
      requireArray(page.threads);
      if (sync) {
        // Local 0.57.0 reads position with the summary rows and caps it at readable through.
        // Task selection uses the same monotonically applied tables, not the task cursor.
        if (page.cursor === undefined) throw new BoardReadError('unsupported');
        const watermark = localIndex(page.cursor);
        if (before === undefined && watermark < sync.opening) return false;
        sync.watermarks.push(watermark);
      }
      for (const row of page.threads) {
        requireObject(row);
        const { message, last } = row;
        observe(observation(message), 'summary');
        if (last !== null) observe(observation(last, message), 'summary');
      }
      if (page.older === null) return true;
      if (page.older === undefined) throw new BoardReadError('unsupported');
      before = advance(threadCursors, page.older);
    }
  }

  if (sync && !await summaries()) return undefined;
  const taskCursors = new Set<string>();
  let after: string | undefined;
  for (;;) {
    const page = await readLocalBoardPage(() => source.tasks.list({ channel, state: 'all', limit, ...(after === undefined ? {} : { after }) }),
      after === undefined ? 'space' : 'continuation', acquire);
    requireObject(page);
    requireArray(page.tasks);
    for (const row of page.tasks) {
      requireObject(row);
      const { message, last } = row;
      const root = observation(message);
      if (!root.deleted && !root.fields.taskPresent) throw new BoardReadError('ambiguous');
      observe(root, 'selection');
      if (last !== null) observe(observation(last, message), 'summary');
    }
    if (!page.tasks.length) break;
    after = advance(taskCursors, page.cursor);
  }
  if (!sync) await summaries();

  // Validate every observed row before offering absence for closing-feed qualification,
  // without requiring detail or keeping off-channel witnesses.
  if (sync?.requestId !== undefined && !batch.selectedRootIds.has(sync.requestId)) {
    batch.validateSelection();
    return null;
  }

  for (const id of batch.selectedRootIds) {
    // Detail takes a message ref, not the response's log cursor. Keep every returned root,
    // including the first and tombstones; no summary can stand in for live detail.
    const replyCursors = new Set([id]);
    let replyAfter = id;
    for (;;) {
      const page = await readLocalBoardPage(() => source.thread(id, { after: replyAfter, limit }),
        replyAfter === id ? { rootId: id } : 'continuation', acquire);
      requireObject(page);
      const { message, replies } = page;
      requireArray(replies);
      const root = observation(message, undefined, true);
      if (root.id !== id || root.channel !== channel) throw new BoardReadError('ambiguous');
      observe(root, 'detail');
      for (const reply of replies) observe(observation(reply, message, true), 'detail');
      if (replies.length < limit) break;
      const last = replies.at(-1);
      if (!last) throw new BoardReadError('ambiguous');
      replyAfter = advance(replyCursors, last.id);
    }
  }
  return batch.finish();
}
