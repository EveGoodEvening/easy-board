/**
 * Inputs are independently attested, current observations, never user or webhook fields.
 * Resolve the current mapping independently of the selected snapshot and supply all
 * history facts for the logical operation (including restored or conflicting facts).
 * Empty history is unknown, not proof of absence. A ready result is neither a reservation
 * nor a dispatch: any future executor must recheck authority and fence concurrent writes.
 */
import type { BoardSpaceRights } from '../server/access.js';
import type { SubjectId } from '../server/config.js';
import type { TimelineEntry } from './request-view.js';

type Space = Readonly<Pick<BoardSpaceRights, 'tenantId' | 'installationId' | 'boardId' | 'spaceId'>>;
type Binding<P extends string> = Readonly<{
  space: Space;
  provider: P;
  accountId: string;
  // Immutable GitHub repository ID or Linear team ID, not a name or URL.
  targetId: string;
  // A replacement or settings change must get a new, non-reused revision.
  revision: string;
}>;
type GitHub = Binding<'github'>;
type Linear = Binding<'linear'>;
type GitHubFamily = 'issue' | 'pull-request' | 'comment' | 'review' | 'status';
type EventRef = Readonly<{
  route: GitHub;
  family: GitHubFamily;
  eventId: string;
  itemId: string;
  // A provider principal, not a Desk human.
  actorId: string;
}>;
type ReplyRef = Readonly<{
  route: GitHub;
  itemId: string;
  requestId: string;
  author: SubjectId;
  messageId: string;
  // Must identify the exact normalized message revision, including its body.
  messageRevision: string;
}>;
type IssueRef = Readonly<{ route: Linear; requestId: string; issueId: string }>;

type Mapping<R> = Readonly<{ current: R; verified: boolean }>;
type History<T> = readonly Readonly<{
  subject: T;
  state: 'absent' | 'confirmed' | 'pending';
}>[];
type Blocked = Readonly<{ kind: 'blocked'; reason: 'mapping' | 'selection' | 'source' | 'target' | 'privacy' }>;
type Reconcile = Readonly<{ kind: 'reconcile' }>;

function sameRoute<P extends string>(a: Binding<P>, b: Binding<P>): boolean {
  return a.provider === b.provider && a.accountId === b.accountId && a.targetId === b.targetId
    && a.revision === b.revision && a.space.tenantId === b.space.tenantId
    && a.space.installationId === b.space.installationId && a.space.boardId === b.space.boardId
    && a.space.spaceId === b.space.spaceId;
}

function current<P extends string>(route: Binding<P>, observation: Mapping<Binding<P>>): boolean {
  return observation.verified === true && sameRoute(route, observation.current);
}

function sameEvent(a: EventRef, b: EventRef): boolean {
  return sameRoute(a.route, b.route) && a.family === b.family && a.eventId === b.eventId
    && a.itemId === b.itemId && a.actorId === b.actorId;
}

function sameReply(a: ReplyRef, b: ReplyRef): boolean {
  return sameRoute(a.route, b.route) && a.itemId === b.itemId && a.requestId === b.requestId
    && a.author.issuer === b.author.issuer && a.author.subject === b.author.subject
    && a.messageId === b.messageId && a.messageRevision === b.messageRevision;
}

function sameIssue(a: IssueRef, b: IssueRef): boolean {
  return sameRoute(a.route, b.route) && a.requestId === b.requestId && a.issueId === b.issueId;
}

function observed<T>(history: History<T>, subject: T, matches: (a: T, b: T) => boolean) {
  let state: 'absent' | 'confirmed' | undefined;
  for (const fact of history) {
    if (!matches(fact.subject, subject) || (fact.state !== 'absent' && fact.state !== 'confirmed')
      || (state !== undefined && state !== fact.state)) return 'pending';
    state = fact.state;
  }
  return state ?? 'pending';
}

type GitHubSettings = Readonly<{
  route: GitHub;
  inbound: Readonly<Partial<Record<GitHubFamily, boolean>>>;
  outboundReply?: boolean;
}>;

type Origin = 'github' | 'desk' | 'slack' | 'unknown';
export function selectGitHubInbound(input: Readonly<{
  settings: GitHubSettings;
  mapping: Mapping<GitHub>;
  event: Omit<EventRef, 'actorId'> & Readonly<{ origin: Origin; actorId?: string }>;
  history: History<EventRef>;
}>): Blocked | Reconcile | Readonly<{ kind: 'duplicate' }> |
  Readonly<{ kind: 'ready'; event: EventRef }> {
  const { settings, mapping, event, history } = input;
  if (!current(settings.route, mapping)) return { kind: 'blocked', reason: 'mapping' };
  if (!sameRoute(settings.route, event.route) || !event.eventId || !event.itemId)
    return { kind: 'blocked', reason: 'target' };
  if (event.origin !== 'github' || !event.actorId) return { kind: 'blocked', reason: 'source' };
  if (settings.inbound[event.family] !== true) return { kind: 'blocked', reason: 'selection' };
  const { route, family, eventId, itemId, actorId } = event;
  const subject = { route, family, eventId, itemId, actorId };
  const state = observed(history, subject, sameEvent);
  if (state === 'confirmed') return { kind: 'duplicate' };
  if (state !== 'absent') return { kind: 'reconcile' };
  return { kind: 'ready', event: subject };
}

export function selectGitHubReply(input: Readonly<{
  settings: GitHubSettings;
  mapping: Mapping<GitHub>;
  reply: ReplyRef & Readonly<{
    origin: Origin;
    kind: TimelineEntry['kind'];
    rootNoSync?: boolean;
    noSync?: boolean;
    text: string;
  }>;
  // Current authorization for this exact reply and destination audience, not repository visibility alone.
  recipient?: Readonly<{ subject: ReplyRef; visibility: 'private' | 'public' | 'unknown'; allowed: boolean }>;
  history: History<ReplyRef>;
}>): Blocked | Reconcile | Readonly<{ kind: 'duplicate' }> |
  Readonly<{ kind: 'ready'; payload: Readonly<{ repositoryId: string; itemId: string; text: string }> }> {
  const { settings, mapping, reply, recipient, history } = input;
  if (!current(settings.route, mapping)) return { kind: 'blocked', reason: 'mapping' };
  if (settings.outboundReply !== true) return { kind: 'blocked', reason: 'selection' };
  if (!sameRoute(settings.route, reply.route) || !reply.itemId || !reply.requestId || !reply.messageId || !reply.messageRevision)
    return { kind: 'blocked', reason: 'target' };
  if (reply.origin !== 'desk' || !reply.author?.issuer || !reply.author.subject)
    return { kind: 'blocked', reason: 'source' };
  if (reply.kind !== 'reply' || reply.rootNoSync !== false || reply.noSync !== false
    || recipient?.allowed !== true || recipient.visibility !== 'private' || !sameReply(recipient.subject, reply))
    return { kind: 'blocked', reason: 'privacy' };
  const state = observed(history, reply, sameReply);
  if (state === 'confirmed') return { kind: 'duplicate' };
  if (state !== 'absent') return { kind: 'reconcile' };
  return { kind: 'ready', payload: { repositoryId: reply.route.targetId, itemId: reply.itemId, text: reply.text } };
}

export function selectLinearAssociation(input: Readonly<{
  route: Linear;
  mapping: Mapping<Linear>;
  requestId: string;
  // A real normalized issue independently observed at the target, never an issue key parsed from request text.
  issue?: Readonly<{ route: Linear; issueId: string }>;
  // Lookup must cover the request and the candidate issue, so a competing association is not hidden.
  history: History<IssueRef>;
}>): Blocked | Reconcile | Readonly<{ kind: 'existing' | 'ready-to-associate'; association: IssueRef }> {
  const { route, mapping, requestId, issue, history } = input;
  if (!current(route, mapping)) return { kind: 'blocked', reason: 'mapping' };
  if (!issue) return { kind: 'reconcile' };
  if (!requestId || !issue.issueId || !sameRoute(route, issue.route)) return { kind: 'blocked', reason: 'target' };
  const association = { route, requestId, issueId: issue.issueId };
  const state = observed(history, association, sameIssue);
  if (state === 'confirmed') return { kind: 'existing', association };
  if (state === 'absent') return { kind: 'ready-to-associate', association };
  return { kind: 'reconcile' };
}
