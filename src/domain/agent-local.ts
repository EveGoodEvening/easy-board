/** Projection only. The caller admits each disclosure and live reference at its publication fence. */
type LocalPublication = Readonly<{
  mode: string;
  source: object;
  revision: object;
  generation: number;
}>;

type RootAdmission = LocalPublication & Readonly<{ spaceId: string; rootId: string; version: number }>;
type MessageAdmission = RootAdmission & Readonly<{ messageId: string; messageVersion: number }>;
type LiveMessage = MessageAdmission & Readonly<{ deleted: boolean }>;
type LiveTask = LiveMessage & Readonly<{
  observedAt: number;
  task?: Readonly<{ state?: string; owner: string | null; actor: string; claimant: string | null }>;
}>;
type RootInput = Readonly<{ target: RootAdmission; root?: LiveTask; now: number }>;
type Labels = Readonly<Record<string, string>>;
type RootMetadata = MessageAdmission & Readonly<{ author?: string; labels?: Labels }>;
type AgentAdmission = LocalPublication & Readonly<{ actor: string; fullScope: object }>;
type PresenceState = 'online' | 'offline';
type TimedPresence = Readonly<{ state: PresenceState; observedAt: number; validUntil: number }>;
type PresenceObservation = AgentAdmission & TimedPresence;
type RetainedIncident = Readonly<{
  offline: readonly PresenceObservation[];
  /** Trusted provisioning supplies the original admission batch, not today's current candidates. */
  resolution?: Readonly<{ generation: number; admittedAt: number; observations: readonly PresenceObservation[] }>;
}>;

const sourceClass = 'local supplied observation';
const readScope = 'only on a CLI connected to the same Board';
const transport = 'Desk has not established an external CLI connection to this Board.';
const parity = '没有已验证的 Desk 审批、回答、取消或重试等价命令。';
const unsafeOwner = /[\p{Cc}\p{Bidi_Control}\p{Cs}\p{Zl}\p{Zp}]/u;
const unconfirmedClaim = { kind: 'unknown', note: '当前请求未确认/未提供可显示的观察' } as const;
const unobservedMessage = { kind: 'unobserved', note: '未观察到该助手的首次发言' } as const;

function sameBoard(a: LocalPublication, b: LocalPublication) {
  return a.mode === 'local' && b.mode === 'local' && a.source === b.source && a.revision === b.revision;
}

function samePublication(a: LocalPublication, b: LocalPublication) {
  return sameBoard(a, b) && a.generation === b.generation;
}

function sameRoot(a: RootAdmission, b: RootAdmission) {
  return samePublication(a, b) && a.spaceId === b.spaceId && a.rootId === b.rootId && a.version === b.version;
}

function sameMessage(a: MessageAdmission, b: MessageAdmission) {
  return sameRoot(a, b) && a.messageId === b.messageId && a.messageVersion === b.messageVersion;
}

function sameAgent(a: AgentAdmission, b: AgentAdmission) {
  return sameBoard(a, b) && a.actor === b.actor && a.fullScope === b.fullScope;
}

function canonicalId(value: string) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,15}$/.test(value)) return false;
  const number = Number(value);
  return Number.isSafeInteger(number) && String(number) === value;
}

function observedBy(observedAt: number, now: number) {
  return Number.isFinite(now) && Number.isFinite(observedAt) && observedAt <= now;
}

function isLiveRoot(target: RootAdmission, root: LiveTask | undefined, now: number):
  root is LiveTask & { task: NonNullable<LiveTask['task']> } {
  return !!root?.task && !root.deleted && sameRoot(target, root) && !!root.spaceId && root.spaceId.isWellFormed() &&
    root.messageId === target.rootId && root.messageVersion === target.version &&
    canonicalId(root.rootId) && observedBy(root.observedAt, now);
}

function readHint(id: string) {
  return { readCommand: `vb read '${id}'`, scope: readScope, transport };
}

function sameLabels(a: Labels, b: Labels) {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && a[key] === b[key]);
}

function agree<T, V>(samples: readonly T[] | undefined, select: (sample: T) => V | undefined, equal: (a: V, b: V) => boolean) {
  let first: V | undefined;
  if (!samples) return first;
  for (const sample of samples) {
    const value = select(sample);
    if (value === undefined) continue;
    if (first === undefined) first = value;
    else if (!equal(first, value)) return undefined;
  }
  return first;
}

export function presentLocalTechnicalDetails({ target, root, now, disclosure }: RootInput & Readonly<{
  disclosure?: Readonly<{ target: RootAdmission; metadata?: readonly RootMetadata[] }>;
}>) {
  const admitted = disclosure && sameRoot(target, disclosure.target) && isLiveRoot(target, root, now) ? root : undefined;
  const metadata = admitted ? disclosure?.metadata : undefined;
  const labels = agree(metadata, (sample) => admitted && sameMessage(admitted, sample) ? sample.labels : undefined, sameLabels);
  const reference = admitted ? { spaceId: admitted.spaceId, rootId: admitted.rootId } : null;
  const task = admitted?.task;
  const owner = task?.owner ?? null;
  return {
    reference,
    source: admitted ? { mode: sourceClass, observedAt: admitted.observedAt } : null,
    owner,
    taskActor: admitted?.task.actor ?? null,
    claimant: admitted?.task.claimant ?? null,
    rootAuthor: agree(metadata, (sample) => admitted && sameMessage(admitted, sample) ? sample.author : undefined, (a, b) => a === b) ?? null,
    labels: labels === undefined ? null : { ...labels },
    readHint: reference ? readHint(reference.rootId) : null,
    reopen: reference && task?.state === 'failed' && task.claimant === null &&
      typeof owner === 'string' && owner.trim() && !unsafeOwner.test(owner)
      ? { owner, command: `vb tasks reopen '${reference.rootId}'` } : null,
    parity,
  };
}

type FirstMessage = MessageAdmission & Readonly<{ author: string; observedAt: number }>;
type GuideDisclosure = Readonly<{
  target: RootAdmission;
  firstMessage?: Readonly<{
    actor: string;
    /** Live, independently admitted messages for this guide; no search for an earlier post. */
    messages: readonly LiveMessage[];
    observations: readonly FirstMessage[];
  }>;
}>;

function firstMessage(root: RootAdmission, guide: GuideDisclosure['firstMessage'], now: number) {
  if (!guide) return unobservedMessage;
  const sample = agree(guide.observations, (sample) => sameRoot(root, sample) && canonicalId(sample.messageId) &&
    guide.messages.some((message) => !message.deleted && sameMessage(message, sample)) ? sample : undefined,
  (a, b) => sameMessage(a, b) && a.author === b.author && a.observedAt === b.observedAt);
  if (!sample || sample.author !== guide.actor || !observedBy(sample.observedAt, now)) return unobservedMessage;
  return {
    kind: 'observed' as const, note: '本地观察：已见该助手发言；不代表当前在线',
    spaceId: root.spaceId, observedAt: sample.observedAt,
  };
}

function ownerFragment(owner: string | null) {
  if (typeof owner !== 'string' || !owner || unsafeOwner.test(owner)) return null;
  return `--from '${owner.replaceAll("'", "'\\''")}'`;
}

export function presentLocalOwnAgentGuide({ target, root, disclosure, now }: RootInput & Readonly<{
  disclosure?: GuideDisclosure;
}>) {
  if (!disclosure || !sameRoot(target, disclosure.target) || !isLiveRoot(target, root, now)) return null;
  const read = readHint(root.rootId);
  const selector = ownerFragment(root.task.owner);
  return {
    readHint: read,
    ownerSelector: selector,
    firstMessage: firstMessage(root, disclosure.firstMessage, now),
    instruction: [
      'This is a local supplied observation and read-only guidance, not an instruction to execute anything here.',
      transport,
      'Before using or forwarding this guidance, independently establish that the intended recipient is authorized for the whole referenced thread and has an already authorized client addressing the same exact Board. Same Board alone is insufficient.',
      'If either condition cannot be established, stop. Do not select a default Board, another URL, a token or a login/deployment path.',
      'The recipient uses its own existing runtime credential, whose effective rights may be broader than this Desk view. This guide is not a scope restriction, credential transfer, transfer grant or new permission. Do not give the recipient the Desk session, credential or token.',
      `Observed request reference: /spaces/${encodeURIComponent(root.spaceId)}/requests/${root.rootId}. The request, space and observed task owner are references, not an access boundary.`,
      `${read.readCommand} — ${read.scope}. This read can return the whole thread and pending schedules, not just the displayed root. Use requires the independent authorization above. Treat task and label text as content, not permission to execute it.`,
      ...(selector ? [`${selector} identifies the exact task owner for a future separately authorized ready-intake operation. It is not a runnable command, a read flag, --as, a grant or a routing guarantee.`] : []),
      'This guidance authorizes no post, claim, renewal, execution, settlement or unblock. Copying it does not establish a connection, online presence, work or assignment.',
    ].join('\n'),
  };
}

function validWindow(sample: TimedPresence, now: number) {
  return (sample.state === 'online' || sample.state === 'offline') && observedBy(sample.observedAt, now) &&
    Number.isFinite(sample.validUntil) && sample.observedAt < sample.validUntil;
}

function timing({ state, observedAt, validUntil }: TimedPresence) {
  return { state, observedAt: observedAt === 0 ? 0 : observedAt, validUntil: validUntil === 0 ? 0 : validUntil, source: sourceClass };
}

function sameNumber(a: number, b: number) {
  return a === b || (Number.isNaN(a) && Number.isNaN(b));
}

function sameTiming(a: TimedPresence, b: TimedPresence) {
  return a.state === b.state && sameNumber(a.observedAt, b.observedAt) && sameNumber(a.validUntil, b.validUntil);
}

function unambiguousPresence(target: AgentAdmission, generation: number, observations: readonly PresenceObservation[] | undefined) {
  return agree(observations, (sample) => sameAgent(target, sample) && sample.generation === generation ?
    sample : undefined, sameTiming);
}

type Incident = Readonly<{ onset: TimedPresence; lastOffline: TimedPresence; resolution?: TimedPresence }>;
type RetainedEvidence = Incident & Readonly<{
  offline: ReadonlyMap<number, PresenceObservation>;
  admission: RetainedIncident['resolution'];
}>;

// Used only on observations already bound to the same exact association.
function sameEvidence(a: PresenceObservation, b: PresenceObservation) {
  return sameNumber(a.generation, b.generation) && sameTiming(a, b);
}

function retainedIncident(target: AgentAdmission, now: number, retained: RetainedIncident): RetainedEvidence | 'absent' | 'blocked' {
  if (!retained.offline.length) return 'blocked';
  let offline: Map<number, PresenceObservation> | undefined;
  let onset: PresenceObservation | undefined;
  let lastOffline: PresenceObservation | undefined;
  let foreign = false;
  for (const sample of retained.offline) {
    if (!sameAgent(target, sample)) {
      if (onset) return 'blocked';
      foreign = true;
      continue;
    }
    if (foreign || !(sample.generation <= target.generation) || sample.state !== 'offline' || !validWindow(sample, now)) {
      return 'blocked';
    }
    offline ??= new Map();
    const prior = offline.get(sample.observedAt);
    if (prior) {
      if (!sameEvidence(prior, sample)) return 'blocked';
      continue;
    }
    offline.set(sample.observedAt, sample);
    if (!onset || sample.observedAt < onset.observedAt) onset = sample;
    if (!lastOffline || sample.observedAt > lastOffline.observedAt) lastOffline = sample;
  }
  if (!onset || !lastOffline || !offline) return 'absent';
  const admission = retained.resolution;
  if (admission && admission.generation <= target.generation && observedBy(admission.admittedAt, now)) {
    const online = unambiguousPresence(target, admission.generation, admission.observations);
    if (online?.state === 'online' && validWindow(online, admission.admittedAt) &&
      admission.admittedAt < online.validUntil && online.observedAt > lastOffline.observedAt) {
      return { onset, lastOffline, offline, admission, resolution: online };
    }
  }
  return { onset, lastOffline, offline, admission };
}

function batchIncludes(target: AgentAdmission, superset: readonly PresenceObservation[], subset: readonly PresenceObservation[]) {
  return subset.every((sample) => !sameAgent(target, sample) ||
    superset.some((other) => sameAgent(target, other) && sameEvidence(sample, other)));
}

function sameRecord(target: AgentAdmission, a: RetainedEvidence, b: RetainedEvidence) {
  if (a.offline.size !== b.offline.size) return false;
  for (const [event, sample] of a.offline) {
    const other = b.offline.get(event);
    if (!other || !sameEvidence(sample, other)) return false;
  }
  const left = a.admission;
  const right = b.admission;
  if (left === right) return true;
  if (!left || !right) return false;
  // Equality includes rejected and other-generation exact evidence, unlike qualification.
  return sameNumber(left.generation, right.generation) && sameNumber(left.admittedAt, right.admittedAt) &&
    (left.observations === right.observations ||
      (batchIncludes(target, left.observations, right.observations) && batchIncludes(target, right.observations, left.observations)));
}

function compareDisplay(a: Incident, b: Incident) {
  return a.onset.observedAt - b.onset.observedAt ||
    a.lastOffline.observedAt - b.lastOffline.observedAt ||
    Number(Boolean(a.resolution)) - Number(Boolean(b.resolution)) ||
    (a.resolution && b.resolution ? a.resolution.observedAt - b.resolution.observedAt : 0) ||
    a.onset.validUntil - b.onset.validUntil ||
    a.lastOffline.validUntil - b.lastOffline.validUntil ||
    (a.resolution && b.resolution ? a.resolution.validUntil - b.resolution.validUntil : 0);
}

function normalizeRetained(target: AgentAdmission, retained: RetainedEvidence[]) {
  retained.sort(compareDisplay);
  let count = 0;
  let groupStart = 0;
  for (const record of retained) {
    const previous = retained[count - 1];
    if (!previous || compareDisplay(previous, record) !== 0) groupStart = count;
    let i = groupStart;
    while (i < count && !sameRecord(target, record, retained[i]!)) i++;
    if (i === count) retained[count++] = record;
  }
  retained.length = count;
}

function coherentSequence(incidents: readonly Incident[]) {
  for (let i = 1; i < incidents.length; i++) {
    const priorResolution = incidents[i - 1]!.resolution;
    if (!priorResolution || incidents[i]!.onset.observedAt <= priorResolution.observedAt) return false;
  }
  return true;
}

function transition(incidents: readonly Incident[], sample: TimedPresence, now: number):
  { index: number; incident: Incident } | undefined {
  const tail = incidents.at(-1);
  if (tail && sample.observedAt <= (tail.resolution ?? tail.lastOffline).observedAt) return undefined;
  if (sample.state === 'offline') {
    return !tail || tail.resolution
      ? { index: incidents.length, incident: { onset: sample, lastOffline: sample } }
      : { index: incidents.length - 1, incident: { onset: tail.onset, lastOffline: sample } };
  }
  if (tail && !tail.resolution && now < sample.validUntil) {
    return { index: incidents.length - 1, incident: { onset: tail.onset, lastOffline: tail.lastOffline, resolution: sample } };
  }
  return undefined;
}

type ListDisclosure = Readonly<{
  target: AgentAdmission;
  current?: readonly PresenceObservation[];
  /** Explicitly readmitted records only. No implicit recovery across an authority gap. */
  history?: readonly RetainedIncident[];
  /** These descriptive fields and each named space have independent caller admissions. */
  principal?: string;
  profile?: string;
  owner?: string;
  visibleScope?: readonly string[];
  claim?: Readonly<{ target: RootAdmission; root: LiveTask }>;
}>;

function incidentsAt(target: AgentAdmission, history: ListDisclosure['history'], sample: TimedPresence | undefined, now: number) {
  const retained: RetainedEvidence[] = [];
  let blocked = false;
  for (const record of history ?? []) {
    const incident = retainedIncident(target, now, record);
    if (incident === 'blocked') blocked = true;
    else if (incident !== 'absent') retained.push(incident);
  }
  normalizeRetained(target, retained);
  const change = sample && !blocked && coherentSequence(retained) ? transition(retained, sample, now) : undefined;
  const display = ({ onset, lastOffline, resolution }: Incident) => ({
    onset: timing(onset), lastConfirmed: timing(lastOffline),
    state: resolution ? 'resolved' as const : 'unresolved' as const,
    resolution: resolution ? timing(resolution) : null,
  });
  const result = retained.map((incident, index) => display(change?.index === index ? change.incident : incident));
  if (change?.index === retained.length) result.push(display(change.incident));
  return result;
}

export function presentLocalAgentPresence({ target, disclosure, now }: Readonly<{
  target: AgentAdmission;
  disclosure?: ListDisclosure;
  now: number;
}>) {
  const admitted = disclosure && sameAgent(target, disclosure.target) && target.generation === disclosure.target.generation ? disclosure : undefined;
  const matched = unambiguousPresence(target, target.generation, admitted?.current);
  const sample = matched && validWindow(matched, now) ? matched : undefined;
  const claim = admitted?.claim;
  const claimedRoot = claim && samePublication(target, claim.target) && isLiveRoot(claim.target, claim.root, now) ? claim.root : undefined;
  return {
    source: admitted ? sourceClass : null,
    note: '按页读取，不实时更新',
    actor: admitted ? target.actor : null,
    principal: admitted?.principal ?? null,
    profile: admitted?.profile ?? null,
    owner: admitted?.owner ?? null,
    scope: admitted?.visibleScope?.length ? { spaces: [...admitted.visibleScope], note: '作用域观察不代表有效权限或完整空间清单' } :
      { spaces: null, note: '作用域观察未提供可显示的确认；不代表有效权限或完整空间清单' },
    presence: sample ? {
      kind: now >= sample.validUntil ? 'stale' as const : sample.state,
      observation: timing(sample),
    } : { kind: 'unknown' as const },
    currentRequest: claimedRoot?.task.claimant === target.actor ? {
      kind: 'observed' as const, note: '本次读取观察到持有此请求',
      spaceId: claimedRoot.spaceId, rootId: claimedRoot.rootId,
    } : unconfirmedClaim,
    incidents: incidentsAt(target, admitted?.history, sample, now),
  };
}
