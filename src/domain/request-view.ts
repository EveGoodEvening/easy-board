export type TimelineEntry = Readonly<{
  id: string;
  kind: 'requirement' | 'plan' | 'progress' | 'result' | 'reply' | 'work-note';
  /** Finite epoch milliseconds, normalized by the caller. */
  instant: number;
  /** Comparable source sequence within this timeline, when observed. */
  sequence?: number;
  text: string;
}>;

/** All request, entry, and dependency data must already be safe for the viewer. */
export type RequestSnapshot = Readonly<{
  id: string;
  title: string;
  space: Readonly<{ id: string; title: string }>;
  sourceStatus: string;
  /** Descriptive only; not evidence of a decision or permission to act. */
  blockKind?: string;
  assistant?: Readonly<{ id: string; name: string }>;
  dependency?: Readonly<{ id: string; title: string }>;
  /**
   * The normalized timeline contains one current entry per stable ID.
   * The provider normalizer must resolve page overlap and record revisions before presentation.
   */
  entries: readonly TimelineEntry[];
  /** When supplied, identifies the unique current result entry in this snapshot, not the latest by time. */
  currentResultId?: string;
  failureReason?: string;
  cancellationReason?: string;
}>;

const lanes = [
  { id: 'queue', label: '待接单' },
  { id: 'active', label: '进行中' },
  { id: 'blocked', label: '等人' },
  { id: 'ended', label: '已结束' },
] as const;

type LaneId = (typeof lanes)[number]['id'];

type DisplayStatus =
  | { lane: Exclude<LaneId, 'blocked'> | null; label: string }
  | { lane: 'blocked'; label: string; blockReason: 'approval' | 'question' | 'unknown' };

function displayStatus({ sourceStatus, blockKind }: RequestSnapshot): DisplayStatus {
  switch (sourceStatus) {
    case 'waiting': return { lane: 'queue', label: '排队中' };
    case 'ready': return { lane: 'queue', label: '待接单' };
    case 'claimed': return { lane: 'active', label: '进行中' };
    case 'blocked':
      if (blockKind === 'approval') return { lane: 'blocked', label: '等你批准', blockReason: 'approval' };
      if (blockKind === 'question') return { lane: 'blocked', label: '等你回答', blockReason: 'question' };
      return { lane: 'blocked', label: '等你处理', blockReason: 'unknown' };
    case 'completed': return { lane: 'ended', label: '已完成' };
    case 'failed': return { lane: 'ended', label: '没做成' };
    case 'canceled': return { lane: 'ended', label: '已取消' };
    default: return { lane: null, label: '未知状态' };
  }
}

function compareEntries(a: TimelineEntry, b: TimelineEntry): number {
  if (a.instant !== b.instant) return a.instant - b.instant;
  // At the same instant, sequenced entries precede entries with no source sequence.
  if (a.sequence !== b.sequence) {
    if (a.sequence === undefined) return 1;
    if (b.sequence === undefined) return -1;
    return a.sequence - b.sequence;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export type RequestCard = Readonly<{
  id: string;
  title: string;
  space: RequestSnapshot['space'];
  sourceStatus: string;
  status: DisplayStatus;
  assistant: RequestSnapshot['assistant'];
  dependency: RequestSnapshot['dependency'];
  latestProgress: TimelineEntry | undefined;
}>;

function newestProgress(entries: readonly TimelineEntry[]) {
  let latest: TimelineEntry | undefined;
  for (const entry of entries) {
    if (entry.kind === 'progress' && (!latest || compareEntries(latest, entry) < 0)) latest = entry;
  }
  return latest;
}

function presentCard(snapshot: RequestSnapshot, latestProgress: TimelineEntry | undefined): RequestCard {
  const { id, title, space, sourceStatus, assistant } = snapshot;
  return {
    id, title, space, sourceStatus, assistant, latestProgress,
    status: displayStatus(snapshot),
    dependency: sourceStatus === 'waiting' ? snapshot.dependency : undefined,
  };
}

export interface RequestDetailView {
  card: RequestCard;
  timeline: readonly TimelineEntry[];
  workNotes: { entries: readonly TimelineEntry[]; count: number; initiallyCollapsed: true };
  pinnedResult: TimelineEntry | undefined;
  failureReason: string | undefined;
  cancellationReason: string | undefined;
}

export function presentRequest(snapshot: RequestSnapshot): RequestDetailView {
  const timeline: TimelineEntry[] = [];
  const notes: TimelineEntry[] = [];
  let latestProgress: TimelineEntry | undefined;
  let pinnedResult: TimelineEntry | undefined;
  const resultId = snapshot.sourceStatus === 'completed' ? snapshot.currentResultId : undefined;

  for (const entry of snapshot.entries) {
    if (entry.kind === 'work-note') {
      notes.push(entry);
    } else {
      timeline.push(entry);
      if (entry.kind === 'progress' && (!latestProgress || compareEntries(latestProgress, entry) < 0)) {
        latestProgress = entry;
      }
      if (entry.kind === 'result' && entry.id === resultId) pinnedResult = entry;
    }
  }
  timeline.sort(compareEntries);
  notes.sort(compareEntries);

  return {
    card: presentCard(snapshot, latestProgress),
    timeline,
    // These already viewer-safe notes are collapsed for display, not redacted.
    workNotes: { entries: notes, count: notes.length, initiallyCollapsed: true as const },
    pinnedResult,
    failureReason: snapshot.sourceStatus === 'failed' ? snapshot.failureReason : undefined,
    cancellationReason: snapshot.sourceStatus === 'canceled' ? snapshot.cancellationReason : undefined,
  };
}

type BoardObservation = Readonly<{
  requests: readonly RequestSnapshot[];
  freshness: 'loading' | 'stale' | 'loaded';
  presence: 'unknown' | 'stale' | 'online' | 'none-online';
}>;

export interface RequestBoardView {
  total: number;
  lanes: readonly { id: LaneId; label: string; cards: readonly RequestCard[]; count: number }[];
  unclassified: readonly RequestCard[];
  inbox: { cards: readonly RequestCard[]; count: number };
  freshness: BoardObservation['freshness'];
  presence: BoardObservation['presence'];
  isBoardEmpty: boolean;
  isInboxEmpty: boolean;
  warnNoOnlineAssistants: boolean;
}

/** Omit spaceId for home. Inbox is visible blocked requests, not action eligibility. */
export function groupRequests({ requests, freshness, presence }: BoardObservation, spaceId?: string): RequestBoardView {
  const byLane: Record<LaneId, RequestCard[]> = { queue: [], active: [], blocked: [], ended: [] };
  const unclassified: RequestCard[] = [];
  let total = 0;

  for (const request of requests) {
    if (spaceId !== undefined && request.space.id !== spaceId) continue;
    const card = presentCard(request, newestProgress(request.entries));
    const { lane } = card.status;
    (lane === null ? unclassified : byLane[lane]).push(card);
    total++;
  }

  return {
    total,
    lanes: lanes.map((lane) => {
      const cards: readonly RequestCard[] = byLane[lane.id];
      return { ...lane, cards, count: cards.length };
    }),
    unclassified,
    inbox: { cards: byLane.blocked as readonly RequestCard[], count: byLane.blocked.length },
    freshness,
    presence,
    isBoardEmpty: freshness === 'loaded' && total === 0,
    isInboxEmpty: freshness === 'loaded' && byLane.blocked.length === 0,
    warnNoOnlineAssistants: presence === 'none-online',
  };
}
