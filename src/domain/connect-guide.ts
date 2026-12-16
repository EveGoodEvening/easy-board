type Scope = Readonly<{
  tenantId: string;
  deskInstallationId: string;
  boardId: string;
  boardRevision: string;
  spaceId: string;
  sourceId: string;
  sourceClass: string;
  observationGeneration: string;
}>;

type CreationKey = Readonly<{ connectorId: string; ownerProjectId: string }>;
type SlackKey = Readonly<{ slackInstallId: string; workspaceId: string; appId: string }>;
type AttachmentKey = Readonly<{ projectId: string; environmentId: string }>;
type ChannelKey = Readonly<{ channelId: string }>;
type InstallKey = CreationKey & SlackKey;
type ProjectKey = InstallKey & AttachmentKey;
type MembershipKey = SlackKey & ChannelKey;
type AudienceKey = Pick<SlackKey, 'workspaceId'> & ChannelKey;
type FullTarget = ProjectKey & ChannelKey;
type CheckContext = CreationKey | InstallKey | ProjectKey | FullTarget;

type Timed = Readonly<{ observedAt: number; validUntil: number }>;
type ScopedFact = Timed & Readonly<{ scope: Scope }>;
type CheckStatus = 'present' | 'absent' | 'unknown' | 'unavailable' | 'in-progress';
type Check<K> = ScopedFact & Readonly<{ subject: K; status: CheckStatus }>;
type Audience = ScopedFact & Readonly<{
  subject: AudienceKey;
  count?: number;
  visibility?: 'public' | 'private';
  shared?: boolean;
  external?: boolean;
}>;
type Candidate = ScopedFact & Readonly<{
  subject: FullTarget;
  candidateGeneration: string;
  channelName: string;
  exists: boolean;
  eligible: boolean;
  suggested?: true;
}>;
type Binding = ScopedFact & Readonly<{
  subject: FullTarget;
  mappingGeneration: string;
  channelName: string;
  verified: boolean;
}>;
type Mention = ScopedFact & Readonly<{
  subject: SlackKey;
  trust: 'vetted' | 'untrusted' | 'ambiguous';
  handle: string;
}>;
type MembershipHistory = ScopedFact & Readonly<{
  role: 'setup' | 'bound';
  roleGeneration: string;
  subject: FullTarget;
  // Only previously confirmed, complete A7 absences and their qualifying positive successors.
  kind: 'confirmed-absent' | 'superseding-present';
}>;

type CheckField = 'creation' | 'installation' | 'attachment' | 'membership';

/** The caller supplies immutable, admitted grants for this scope. No principal or URL input. */
export type ConnectGuideInput = Readonly<{
  scope: Scope;
  now: number;
  candidateGeneration: string;
  mappingGeneration: string;
  admittedHistoryGenerations: readonly string[];
  grants: Readonly<{
    setup?: Readonly<{
      context?: CheckContext;
      checkTargetGeneration: string;
      checks: readonly CheckField[];
      candidates: readonly FullTarget[];
    }>;
    bound?: Readonly<{
      target: FullTarget;
      checks: readonly CheckField[];
      incident: boolean;
      repair: boolean;
    }>;
    mappedAudience?: readonly FullTarget[];
  }>;
  observations: Readonly<{
    creation: readonly Check<CreationKey>[];
    installation: readonly Check<InstallKey>[];
    attachment: readonly Check<ProjectKey>[];
    membership: readonly Check<MembershipKey>[];
    audience: readonly Audience[];
    candidate: readonly Candidate[];
    binding: readonly Binding[];
    mention: readonly Mention[];
    history: readonly MembershipHistory[];
  }>;
}>;

type Provenance = Readonly<{ sourceClass: string; observedAt: number }>;
type CheckView = Readonly<{ field: CheckField; title: string }> & (
  | Readonly<{ state: 'unconfirmed'; label: string }>
  | Readonly<{ state: CheckStatus | 'expired'; label: string; observation: Provenance }>
);
type AudienceView =
  | Readonly<{ state: 'unknown' | 'expired'; countText: string }>
  | Readonly<{
      state: 'current';
      count: number;
      countText: string;
      visibility: 'public' | 'private';
      visibilityText: string;
      shared: boolean;
      sharedText: string;
      external: boolean;
      externalText: string;
      observation: Provenance;
    }>;
type IncidentView =
  | Readonly<{ state: 'missing-app' | 'unresolved'; text: string; lastConfirmed: Provenance }>
  | Readonly<{ state: 'resolved'; text: string; observation: Provenance }>;
type CandidateView = Readonly<{
  channelName: string;
  audience: AudienceView;
  warning: string;
  hint?: '建议频道（未选择）';
  guidance?: '待确认受众，不能选频道';
}>;

/** Omitted surfaces disclose nothing. The mapped audience is shared by F3/D1, never by G2. */
export type ConnectGuideView = Readonly<{
  setup?: Readonly<{
    spaceId: string;
    checks: readonly CheckView[];
    stage: 'A4' | 'A5' | 'A6' | 'A7';
    headline: string;
    candidates: readonly CandidateView[];
    incident?: IncidentView;
  }>;
  bound?: Readonly<{
    spaceId: string;
    channelName: string;
    checks: readonly CheckView[];
    incident?: IncidentView;
    repair?: Readonly<{ text: string; command: string }>;
  }>;
  mappedAudience?:
    | Readonly<{ state: 'no-current-binding'; text: string }>
    | Readonly<{ state: 'connected'; channelName: string; audience: AudienceView; warning: string }>;
}>;

const scopeKeys = ['tenantId', 'deskInstallationId', 'boardId', 'boardRevision', 'spaceId', 'sourceId', 'sourceClass'] as const;
const creationKeys = ['connectorId', 'ownerProjectId'] as const;
const slackKeys = ['slackInstallId', 'workspaceId', 'appId'] as const;
const installKeys = [...creationKeys, ...slackKeys] as const;
const projectKeys = [...installKeys, 'projectId', 'environmentId'] as const;
const membershipKeys = [...slackKeys, 'channelId'] as const;
const audienceKeys = ['workspaceId', 'channelId'] as const;
const targetKeys = [...projectKeys, 'channelId'] as const;

const fields = ['creation', 'installation', 'attachment', 'membership'] as const;
const titles = {
  creation: 'Connector 创建', installation: 'Slack 工作区安装',
  attachment: '项目与环境绑定', membership: '应用在频道中',
} as const;
const checkLabels = {
  present: '已观察到', absent: '观察为缺失', unknown: '状态未知', unavailable: '观察不可用',
  'in-progress': '检测中', expired: '观察已过期', unconfirmed: '尚未确认',
} as const;
const warning = 'Board Desk 的权限设置在 Slack 里不生效。人数不代表所有可能收到副本的人。工作备注不会导出到 Slack；移除连接不会撤回已发出的副本。';

function matchesKeys(a: Partial<FullTarget>, b: Partial<FullTarget>, keys: readonly (keyof FullTarget)[]) {
  return keys.every(key => b[key] !== undefined && a[key] === b[key]);
}

function isFullTarget(context: CheckContext): context is FullTarget {
  return targetKeys.every(key => (context as Partial<FullTarget>)[key] !== undefined);
}

function isAdmitted(input: ConnectGuideInput, { scope }: ScopedFact, history: boolean) {
  return scopeKeys.every(key => scope[key] === input.scope[key]) && (
    scope.observationGeneration === input.scope.observationGeneration ||
    (history && input.admittedHistoryGenerations.includes(scope.observationGeneration))
  );
}

// Filter by the exact slot and provenance, then collapse duplicates or withhold conflicts.
// Never use validity dates or a favorable value to arbitrate conflicting assertions.
function select<T extends ScopedFact>(
  input: ConnectGuideInput, records: readonly T[], matches: (record: T) => boolean,
  sameValue: (a: T, b: T) => boolean, history = false,
): T | undefined {
  let first: T | undefined;
  for (const record of records) {
    if (!isAdmitted(input, record, history) || !matches(record)) continue;
    if (!first) first = record;
    else if (first.scope.observationGeneration !== record.scope.observationGeneration ||
      !Object.is(first.observedAt, record.observedAt) || !Object.is(first.validUntil, record.validUntil) ||
      !sameValue(first, record)) return undefined;
  }
  return first;
}

function timeState(fact: Timed | undefined, now: number) {
  if (!fact || !Number.isFinite(now) || !Number.isFinite(fact.observedAt) || !Number.isFinite(fact.validUntil) ||
    fact.observedAt >= fact.validUntil || fact.observedAt > now) return 'unconfirmed';
  return now < fact.validUntil ? 'current' : 'expired';
}

function provenance(fact: ScopedFact): Provenance {
  return { sourceClass: fact.scope.sourceClass, observedAt: fact.observedAt };
}

type CheckFact = Check<CreationKey> | Check<InstallKey> | Check<ProjectKey> | Check<MembershipKey>;

type Checks = { [Field in CheckField]: ConnectGuideInput['observations'][Field][number] | undefined };

function readChecks(input: ConnectGuideInput, context: CheckContext | undefined, granted: readonly CheckField[]): Checks {
  function read<K extends Partial<FullTarget>>(field: CheckField, records: readonly Check<K>[], keys: readonly (keyof FullTarget)[]) {
    return context && granted.includes(field) ? select(input, records,
      row => matchesKeys(row.subject, context, keys), (a, b) => a.status === b.status) : undefined;
  }
  const rows = input.observations;
  return {
    creation: read('creation', rows.creation, creationKeys),
    installation: read('installation', rows.installation, installKeys),
    attachment: read('attachment', rows.attachment, projectKeys),
    membership: read('membership', rows.membership, membershipKeys),
  };
}

function checkView(field: CheckField, fact: CheckFact | undefined, now: number): CheckView {
  const title = titles[field];
  const timing = timeState(fact, now);
  if (!fact || timing === 'unconfirmed' || (timing === 'expired' && fact.status !== 'present' && fact.status !== 'absent')) {
    return { field, title, state: 'unconfirmed', label: checkLabels.unconfirmed };
  }
  const state = timing === 'expired' ? timing : fact.status;
  return { field, title, state, label: checkLabels[state], observation: provenance(fact) };
}

function currentStatus(fact: CheckFact | undefined, now: number) {
  return timeState(fact, now) === 'current' ? fact?.status : undefined;
}

function audienceFor(input: ConnectGuideInput, target: FullTarget): AudienceView {
  const fact = select(input, input.observations.audience, row => matchesKeys(row.subject, target, audienceKeys),
    (a, b) => Object.is(a.count, b.count) && a.visibility === b.visibility && a.shared === b.shared && a.external === b.external);
  if (fact) {
    const { count, visibility, shared, external } = fact;
    if (count !== undefined && Number.isSafeInteger(count) && count >= 0 && (visibility === 'public' || visibility === 'private') &&
      typeof shared === 'boolean' && typeof external === 'boolean') {
      const timing = timeState(fact, input.now);
      if (timing === 'expired') return { state: 'expired', countText: '人数已过期' };
      if (timing === 'current') return {
        state: 'current', count, countText: `${count} 人`, visibility,
        visibilityText: visibility === 'public' ? '公开频道' : '私有频道',
        shared, sharedText: shared ? '共享频道' : '非共享频道',
        external, externalText: external ? '含外部成员' : '未观察到外部成员', observation: provenance(fact),
      };
    }
  }
  return { state: 'unknown', countText: '人数未知' };
}

function candidatesFor(input: ConnectGuideInput, grants: readonly FullTarget[]): CandidateView[] {
  const views: CandidateView[] = [];
  for (const [index, target] of grants.entries()) {
    if (grants.findIndex(grant => matchesKeys(grant, target, targetKeys)) !== index) continue;
    const candidate = select(input, input.observations.candidate, row => row.candidateGeneration === input.candidateGeneration &&
      matchesKeys(row.subject, target, targetKeys), (a, b) => a.channelName === b.channelName &&
      a.exists === b.exists && a.eligible === b.eligible && a.suggested === b.suggested);
    if (!candidate || candidate.exists !== true || candidate.eligible !== true || timeState(candidate, input.now) !== 'current') continue;
    const audience = audienceFor(input, target);
    const info = { channelName: candidate.channelName, audience, warning };
    if (audience.state !== 'current') views.push({ ...info, guidance: '待确认受众，不能选频道' });
    else if (candidate.suggested === true) views.push({ ...info, hint: '建议频道（未选择）' });
    else views.push(info);
  }
  return views;
}

function incidentFor(
  input: ConnectGuideInput, role: MembershipHistory['role'], roleGeneration: string, target: FullTarget, checks: Checks,
): Readonly<{ incident?: IncidentView; suppressMembership?: true }> {
  const matchHistory = (row: MembershipHistory, kind: MembershipHistory['kind']) =>
    row.kind === kind && row.role === role && row.roleGeneration === roleGeneration && matchesKeys(row.subject, target, targetKeys);
  const history = (kind: MembershipHistory['kind']) => {
    const fact = select(input, input.observations.history, row => matchHistory(row, kind), () => true, true);
    return timeState(fact, input.now) === 'unconfirmed' ? undefined : fact;
  };
  const lastAbsent = history('confirmed-absent');
  const superseding = lastAbsent && history('superseding-present');
  const cutoff = superseding && lastAbsent && superseding.observedAt > lastAbsent.observedAt ? superseding.observedAt : undefined;
  const anchor = cutoff === undefined ? lastAbsent : undefined;
  const { now } = input;
  const { creation, installation, attachment, membership } = checks;
  const upstream = currentStatus(creation, now) === 'present' && currentStatus(installation, now) === 'present' &&
    currentStatus(attachment, now) === 'present';
  const membershipStatus = currentStatus(membership, now);
  const replay = membership && membership.status === 'absent' && cutoff !== undefined && membership.observedAt <= cutoff;
  if (membership && upstream && membershipStatus === 'present' && anchor && membership.observedAt > anchor.observedAt) {
    return { incident: { state: 'resolved', text: '已观察到应用在频道中', observation: provenance(membership) } };
  }
  if (membership && upstream && membershipStatus === 'absent' && !replay && (!anchor || membership.observedAt >= anchor.observedAt)) {
    return { incident: { state: 'missing-app', text: '当前观察显示应用不在频道中', lastConfirmed: provenance(membership) } };
  }
  if (anchor) return {
    incident: { state: 'unresolved', text: '上次确认应用不在频道中；当前成员状态尚未确认', lastConfirmed: provenance(anchor) },
    ...(membershipStatus === 'absent' || membershipStatus === 'present' ? { suppressMembership: true } : {}),
  };
  return replay ? { suppressMembership: true } : {};
}

function repairFor(input: ConnectGuideInput, target: FullTarget) {
  const mention = select(input, input.observations.mention, row => matchesKeys(row.subject, target, slackKeys),
    (a, b) => a.trust === b.trust && a.handle === b.handle);
  if (!mention || mention.trust !== 'vetted' || timeState(mention, input.now) !== 'current' ||
    !/[a-z0-9]/i.test(mention.handle) || /[^a-z0-9._-]/i.test(mention.handle)) return undefined;
  const command = `/invite @${mention.handle}`;
  return { command, text: `请在此 Slack 频道中运行：${command}` };
}

function displayChecks(checks: Checks, now: number, suppressMembership?: true) {
  return fields.map(field => checkView(field, field === 'membership' && suppressMembership ? undefined : checks[field], now));
}

function setupFor(input: ConnectGuideInput, grant: NonNullable<ConnectGuideInput['grants']['setup']>): NonNullable<ConnectGuideView['setup']> {
  const checks = readChecks(input, grant.context, grant.checks);
  const { incident, suppressMembership } = grant.context && isFullTarget(grant.context) && grant.checks.includes('membership')
    ? incidentFor(input, 'setup', grant.checkTargetGeneration, grant.context, checks) : {};
  const views = displayChecks(checks, input.now, suppressMembership);
  const [stage, headline] = views[0]?.state === 'absent' ? ['A4', '尚未配置 Connector'] as const
    : incident?.state === 'missing-app' ? ['A7', incident.text] as const
    : views.every(row => row.state === 'present') ? ['A6', '四项检查已观察到'] as const
    : ['A5', '部分检查尚未确认'] as const;
  return { spaceId: input.scope.spaceId, checks: views, stage, headline, candidates: candidatesFor(input, grant.candidates),
    ...(incident ? { incident } : {}) };
}

function boundFor(input: ConnectGuideInput, binding: Binding): ConnectGuideView['bound'] {
  const grant = input.grants.bound;
  if (!grant || !matchesKeys(binding.subject, grant.target, targetKeys)) return undefined;
  const checks = readChecks(input, binding.subject, grant.incident ? fields : grant.checks);
  const { incident, suppressMembership } = grant.incident
    ? incidentFor(input, 'bound', input.mappingGeneration, binding.subject, checks) : {};
  const repair = grant.repair && incident?.state === 'missing-app' ? repairFor(input, binding.subject) : undefined;
  return { spaceId: input.scope.spaceId, channelName: binding.channelName,
    checks: fields.map(field => checkView(field, grant.checks.includes(field) && !(field === 'membership' && suppressMembership)
      ? checks[field] : undefined, input.now)),
    ...(incident ? { incident } : {}), ...(repair ? { repair } : {}) };
}

function mappedAudienceFor(input: ConnectGuideInput, binding: Binding | undefined): ConnectGuideView['mappedAudience'] {
  const grants = input.grants.mappedAudience;
  if (!grants?.length) return undefined;
  if (!binding) return { state: 'no-current-binding', text: '暂无当前已验证的连接' };
  if (!grants.some(target => matchesKeys(binding.subject, target, targetKeys))) return undefined;
  return { state: 'connected', channelName: binding.channelName, audience: audienceFor(input, binding.subject), warning };
}

export function presentConnectGuide(input: ConnectGuideInput): ConnectGuideView {
  const { grants, observations } = input;
  let binding: Binding | undefined;
  if (grants.bound || grants.mappedAudience?.length) {
    const fact = select(input, observations.binding, row => row.mappingGeneration === input.mappingGeneration,
      (a, b) => matchesKeys(a.subject, b.subject, targetKeys) && a.channelName === b.channelName && a.verified === b.verified);
    if (fact?.verified === true && timeState(fact, input.now) === 'current') binding = fact;
  }
  const bound = binding && boundFor(input, binding);
  const mappedAudience = mappedAudienceFor(input, binding);
  return {
    ...(grants.setup ? { setup: setupFor(input, grants.setup) } : {}),
    ...(bound ? { bound } : {}), ...(mappedAudience ? { mappedAudience } : {}),
  };
}
