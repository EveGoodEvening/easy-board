import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isDeepStrictEqual, types } from 'node:util';
import { compileAccess, PERMISSIONS } from '@vercel/board/access';
import { presentLocalAgentPresence, presentLocalOwnAgentGuide, presentLocalTechnicalDetails } from '../domain/agent-local.js';
import { presentConnectGuide, type ConnectGuideInput, type ConnectGuideView } from '../domain/connect-guide.js';
import { groupRequests, presentRequest, type RequestSnapshot, type TimelineEntry } from '../domain/request-view.js';
import { selectRequests, type RequestFilters } from '../domain/setup.js';
import { authorizeInstallationRead, authorizeMembershipEdit, authorizeSpaceAction, type BoardSpaceRights } from './access.js';
import type { SpaceSettings, SpaceSettingsRef } from '../domain/space-settings.js';
import { createAuth, createConfigAuthenticator, type AuthenticatedIdentity, type ConfigReadContext, type StoredSessionContext } from './auth.js';
import type { createCommandAuthenticator } from './auth.js';
import { reconcileLocalBoard, type LocalBoardReady, type LocalBoardReconciler, type LocalBoardRefresh, type ObservedRequeue } from './board/events.js';
import { localAttachmentId, LocalBoardDetailDenied, type LocalAcquisition, type LocalBoardDownloadSource,
  type LocalBoardEventSource } from './board/local-reader.js';
import { commandFile, LocalRequestPreparation, type CommandFile, type CommandOwnership, type LocalRequestSource, type CommandPhase,
  type CommandTarget } from './board/local-requests.js';
import { BoardReadError, projectBoardSpace, type ApprovedBoardSpace, type BoardAttachment, type BoardReadBatch, type CurrentClaim } from './board/read-model.js';
import type { AccessConfig, MembershipRole, SubjectId } from './config.js';
import { agentGuidePage, assistantsPage, boardPage, connectionsPage, deskHtmlHeaders, detailPage, document, homeStates,
  entryDestination, entrySpacesPage, entryStatusPage, environmentPage, environmentPermissions, homeStatusPage, membersPage, settingsPage, setupPage, sharingPage, statusPage,
  readRetryDocument, readRetryMarker, requestPath,
  type DeskPage, type DetailFiles, type HomeSelection, type CreateForm, type DetailDependency, type EnvironmentWriter, type ReplyForm } from './desk-html.js';
import { createSpaceSettings, type SpaceSettingsAuthoritySnapshot,
  type SpaceSettingsObservation } from './space-settings.js';

import { bindBrowserSignIn, deskSessionCookie, namedCookie, type BrowserSignIn } from './browser-sign-in.js';
import { createMemberInvitations } from './member-invitations.js';
import { membershipFields, membershipPages, type MembershipSpaceReader } from './membership-pages.js';
import { bindSelfSession, isSelfSessionPath, type SelfSession } from './self-session.js';
import { createNotificationPreferences } from './notification-preferences.js';
import { mySpaceAccess } from './my-space-access.js';

export { deskSessionCookie };

type ReadSpace = { readonly title: string; readonly rights: BoardSpaceRights };
type ReplyPresentation = Readonly<{
  spaceId: string;
  rootId: string;
  version: number;
  kind: 'plan' | 'progress' | 'work-note';
}>;
type CreatorObservation = Readonly<{ source: object; spaceId: string; rootId: string; version: number; principal: SubjectId }>;

interface BoardDisplay {
  /** Trusted exact-revision display: Board claimant → public local assistant identity. */
  assistants?: ReadonlyMap<string, NonNullable<RequestSnapshot['assistant']>>;
  replyPresentation?: ReadonlyMap<string, ReplyPresentation>;
  creators?: readonly CreatorObservation[];
}

type BoardScope = Pick<AccessConfig, 'tenantId' | 'installationId' | 'boardId'>;
type BoardRevision = Omit<BoardDisplay, 'creators'> & {
  readonly id: string;
  readonly source: LocalBoardEventSource;
  readonly spaces: ReadonlyMap<string, ReadSpace>;
  readonly creatorsByRoot: ReadonlyMap<string, readonly Omit<CreatorObservation, 'source' | 'rootId'>[]>;
};

type GuideScope = ConnectGuideInput['scope'];
type GuideGrant = Readonly<{
  principal: SubjectId;
  scope: GuideScope;
  guideRead?: Pick<ConnectGuideInput['grants'], 'setup' | 'bound'>;
  audienceRead?: ConnectGuideInput['grants']['mappedAudience'];
}>;
export type GuideRegistration = Omit<ConnectGuideInput, 'now' | 'grants'> & { readonly grants: readonly GuideGrant[] };

type AgentPublication = Pick<Parameters<typeof presentLocalAgentPresence>[0]['target'], 'source' | 'revision' | 'generation'>;
type PresenceGrant = NonNullable<Parameters<typeof presentLocalAgentPresence>[0]['disclosure']>;
type TechnicalGrant = NonNullable<Parameters<typeof presentLocalTechnicalDetails>[0]['disclosure']>;
type OwnAgentGrant = NonNullable<Parameters<typeof presentLocalOwnAgentGuide>[0]['disclosure']>;
type RootReference = AgentPublication & Readonly<{ spaceId: string; rootId: string; version: number }>;
type AssistantGrant = Omit<PresenceGrant, 'target' | 'claim'> & Readonly<{
  target: PresenceGrant['target'];
  claim?: RootReference;
}>;
type OwnGuideGrant = Readonly<{
  rootId: string;
  firstMessage?: Omit<NonNullable<OwnAgentGrant['firstMessage']>, 'messages'>;
}>;

/** Per-viewer, per-space grants. Included subsidiary fields are explicit disclosures, not inherited grants. */
export type AgentRegistration = AgentPublication & Readonly<{
  principal: SubjectId;
  spaceId: string;
  list?: readonly AssistantGrant[];
  technical?: readonly Readonly<{ rootId: string; metadata?: TechnicalGrant['metadata'] }>[];
  guides?: readonly OwnGuideGrant[];
}>;

type DeskBoardPolicy = Readonly<{ config: AccessConfig; boardRevision: object }>;
type DeskReadAuthority = Readonly<{
  policy: DeskBoardPolicy;
  integrations: readonly GuideRegistration[];
  agents: readonly AgentRegistration[];
  revision: bigint;
  rosterEpoch: bigint;
  delivery: string;
}>;
const readAuthority = Symbol('readAuthority');
const currentReadAuthority = Symbol('currentReadAuthority');
const activeEntryAuthority = Symbol('activeEntryAuthority');
const bindSignInHandler = Symbol('bindSignInHandler');
const bindCommandHandler = Symbol('bindCommandHandler');
const bindSettingsHandler = Symbol('bindSettingsHandler');
const bindMembersHandler = Symbol('bindMembersHandler');
const joinRosterSettings = Symbol('joinRosterSettings');
const removeMember = 'member.remove';
const setMemberRole = 'member.set-role';
type MemberAction = typeof removeMember | typeof setMemberRole;
declare const membersBrand: unique symbol;
type MembersRegistration = { readonly [membersBrand]: true };
type MembersOptions = Readonly<{
  auth: Parameters<typeof createConfigAuthenticator>[0];
  sessions: Parameters<typeof createCommandAuthenticator>[1];
  origin: string;
}>;
type CommandPublication = Readonly<{ config: AccessConfig; source: LocalRequestSource; rights: ReadonlyMap<string, BoardSpaceRights> }>;
type CommandAuth = {
  authenticateMutation(token: string | undefined, action: string, csrf: string | undefined): Promise<AuthenticatedIdentity | undefined>;
  csrfToken(token: string, action: CommandTarget['operation']): Promise<string | undefined>;
};
type CommandRegistration = Readonly<{ origin: string; source: LocalRequestSource & LocalBoardDownloadSource; auth: CommandAuth;
  observePhase?: (phase: CommandPhase['phase'], flight: string, submissionId?: string) => void;
  observeOwnership?: () => ((entry: CommandOwnership) => void) | undefined;
  /** Trusted loopback delivery observation. A returned commit runs only after final disclosure admission. */
  stageFileResult?: (res: ServerResponse, headers: Record<string, string>, wire: string) => Promise<() => void>;
}>;

declare const settingsBrand: unique symbol;
type SettingsRegistration = { readonly [settingsBrand]: true };
type SettingsOptions = Parameters<typeof createSpaceSettings>[0];
type SettingsPublication = (config: AccessConfig, binding: SettingsOptions['binding']) => object | undefined;
const settingsRegistrations = new WeakMap<SettingsRegistration, {
  store: ReturnType<typeof createSpaceSettings>;
  binding: SettingsOptions['binding'];
  authority: SettingsOptions['authority'];
  now: SettingsOptions['now'];
  csrfToken(token: string, action: 'space.configure'): Promise<string | undefined>;
  rosterBoard: DeskLocalBoard | undefined;
  attach(board: DeskLocalBoard, publication: SettingsPublication): void;
}>();

function rosterClock(source: () => number) {
  let latest = -Infinity;
  return () => {
    const at = source();
    return Number.isFinite(at) ? latest = Math.max(latest, at) : NaN;
  };
}

// Auth samples its clock after a resolved store read, including an absent row.
// A rejected read must count too, without turning a storage failure into a result.
function observeLookup<Args extends unknown[], T>(now: () => number, lookup: (...args: Args) => Promise<T>) {
  const rejected = (error: unknown): never => { now(); throw error; };
  return (...args: Args) => lookup(...args).catch(rejected);
}

/** The handle always resolves to the exact ordinary store and authority constructed here. */
export function createDeskSettings(options: SettingsOptions,
  csrfToken: (token: string, action: 'space.configure') => Promise<string | undefined>, rosterBoard?: DeskLocalBoard) {
  const { binding, authority: sourceAuthority } = options;
  const owner = sourceAuthority.owner;
  const rosterView = rosterBoard?.[joinRosterSettings](binding, sourceAuthority, options.now, options.sessions);
  const now = rosterView?.now ?? options.now;
  const retired = {};
  let attached: DeskLocalBoard | undefined;
  let publicationFor: SettingsPublication | undefined;
  let observed: SpaceSettingsAuthoritySnapshot | undefined;
  let publication: object | undefined;
  let wrapped: SpaceSettingsAuthoritySnapshot;
  let revision = 0n;
  const authority = { owner, current() {
    const snapshot = sourceAuthority.current();
    const joined = rosterView?.resolve(snapshot);
    const config = joined?.config ?? snapshot.config;
    const active = (!rosterView || joined) ? (publicationFor ? publicationFor(config, snapshot.binding) : joined?.token) : undefined;
    const withdrawn = (publicationFor !== undefined || rosterView !== undefined) && active === undefined;
    if (observed !== snapshot || publication !== active) {
      observed = snapshot;
      publication = active;
      wrapped = Object.freeze({ ...snapshot, config, owner: withdrawn ? retired : snapshot.owner, revision: ++revision });
    }
    return wrapped;
  } };
  const operations = createSpaceSettings({ ...options, authority, now });
  if (rosterView) {
    operations.authenticateConfigRead = observeLookup(now, operations.authenticateConfigRead);
    operations.authenticateConfigMutation = observeLookup(now, operations.authenticateConfigMutation);
    const settingsAuth = createAuth({ ...options.auth, lifecycle: options.sessions.lifecycle, now });
    csrfToken = observeLookup(now, settingsAuth.csrfToken);
  }
  const store = Object.freeze(operations);
  const registration = Object.freeze({}) as SettingsRegistration;
  settingsRegistrations.set(registration, { store, binding, authority, now, csrfToken, rosterBoard, attach(board, current) {
    if (attached && attached !== board) throw new Error('Desk settings already registered to another Board');
    attached = board;
    publicationFor = current;
    // Even on the same Board and publication, the next handler cannot inherit old mutation contexts.
    observed = undefined;
  } });
  return { registration, store };
}
type SettingsRead = { context: ConfigReadContext; observation: SpaceSettingsObservation; value?: SpaceSettings };
const configure = 'space.configure';

/** Plain policy and observation records and arrays, copied once at provisioning. */
function own<T>(value: T): T {
  function freeze(node: unknown) {
    if (node === null || typeof node !== 'object') return;
    for (const child of Object.values(node)) freeze(child);
    Object.freeze(node);
  }
  const copy = structuredClone(value);
  freeze(copy);
  return copy;
}

// Capabilities are opaque identity keys, never structured-cloned or frozen in the caller's heap.
function ownBinding<T extends AgentPublication>(value: T): T {
  const { source, revision, ...plain } = value;
  return Object.freeze({ ...own(plain), source, revision }) as T;
}

function ownAssistant(value: AssistantGrant): AssistantGrant {
  const { target, current, history, claim, ...plain } = value;
  function observation<T extends AgentPublication & { fullScope: object }>(value: T): T {
    const { fullScope, ...fact } = value;
    return Object.freeze({ ...ownBinding(fact), fullScope }) as T;
  }
  return Object.freeze({
    ...own(plain), target: observation(target),
    ...(claim && { claim: ownBinding(claim) }),
    ...(current && { current: Object.freeze(current.map(observation)) }),
    ...(history && { history: Object.freeze(history.map(({ offline, resolution }) => Object.freeze({
      offline: Object.freeze(offline.map(observation)),
      ...(resolution && { resolution: Object.freeze({ ...resolution, observations: Object.freeze(resolution.observations.map(observation)) }) }),
    }))) }),
  });
}

function ownAgentRegistration(value: AgentRegistration): AgentRegistration {
  const { list, technical, guides, ...binding } = value;
  return Object.freeze({
    ...ownBinding(binding),
    ...(list && { list: Object.freeze(list.map(ownAssistant)) }),
    ...(technical && { technical: Object.freeze(technical.map(({ rootId, metadata }) => Object.freeze({
      rootId, ...(metadata && { metadata: Object.freeze(metadata.map(ownBinding)) }),
    }))) }),
    ...(guides && { guides: Object.freeze(guides.map(({ rootId, firstMessage }) => Object.freeze({
      rootId, ...(firstMessage && { firstMessage: Object.freeze({
        actor: firstMessage.actor, observations: Object.freeze(firstMessage.observations.map(ownBinding)),
      }) }),
    }))) }),
  });
}

/** Register a provisioned local SDK source and its principal scope, independently of Desk policy. */
export class DeskLocalBoard {
  readonly #scope: BoardScope;
  readonly #source: LocalBoardDownloadSource;
  readonly #revisions = new WeakMap<object, BoardRevision>();
  readonly #policies = new WeakMap<DeskBoardPolicy, bigint>();
  readonly #configEpochs = new WeakMap<AccessConfig, bigint>();
  readonly #rosterLineage = new WeakMap<AccessConfig, object>();
  readonly #authorities = new WeakMap<object, DeskReadAuthority>();
  #revision = 0n;
  #members: { handle: MembersRegistration; options: MembersOptions } | undefined;
  #membersHandler: object | undefined;
  #invitations: ReturnType<typeof createMemberInvitations> | undefined;
  #preferences: ReturnType<typeof createNotificationPreferences> | undefined;
  #ownsMembershipLists = false;
  #rosterSettings: { binding: SettingsOptions['binding']; clock: SettingsOptions['now'];
    now: SettingsOptions['now']; sessions: SettingsOptions['sessions'] } | undefined;
  #retired = false;
  #published: object | undefined;
  #settingsHandler: object | undefined;
  #commandHandler: object | undefined;
  #command: { publications: WeakMap<DeskBoardPolicy, CommandPublication>; owner: LocalRequestPreparation } | undefined;
  readonly #commandRetirements = new Set<Promise<void>>();

  #retireCommand() {
    if (this.#command) {
      const retired = this.#command.owner.retire();
      this.#commandRetirements.add(retired);
      void retired.then(() => this.#commandRetirements.delete(retired));
    }
    this.#command = undefined;
  }

  [bindSignInHandler](signIn: BrowserSignIn, auth: DeskReadOptions['auth']) {
    return bindBrowserSignIn(signIn, auth, this.#scope);
  }

  [bindCommandHandler](commands: CommandRegistration | undefined, auth: DeskReadOptions['auth'],
    teamMember: DeskReadOptions['isCurrentTeamMember']) {
    this.#retireCommand();
    const key = this.#commandHandler = {};
    const registrationFor = (token: object) => {
      if (!commands || this.#retired || this.#commandHandler !== key || this.#published !== token) return;
      const registered = this[readAuthority](token);
      if (!registered || registered.source !== commands.source) return;
      return registered;
    };
    const writerFor = (token: object) => registrationFor(token) && commands?.source;
    const ownerFor = (token: object) => {
      const registered = registrationFor(token);
      if (!registered || !commands) return;
      const { authority: { policy }, binding } = registered;
      if (!this.#command?.publications.has(policy)) {
        this.#retireCommand();
        const publication = Object.freeze({ config: policy.config, source: commands.source,
          rights: new Map(Array.from(binding.spaces, ([id, { rights }]) => [id, rights])) });
        const publications = new WeakMap([[policy, publication]]);
        const owner: LocalRequestPreparation = new LocalRequestPreparation(this.#scope, commands.source, {
          auth: {
            authenticate: (token) => token === undefined ? Promise.resolve(undefined) : auth.authenticate(token),
            authenticateMutation: (token, action, csrf) => commands.auth.authenticateMutation(token, action, csrf),
          },
          publication: (): CommandPublication | undefined => {
            const active = this.#published && registrationFor(this.#published);
            return this.#command?.owner === owner && active ? publications.get(active.authority.policy) : undefined;
          },
          teamMember: (caller) => teamMember(caller.identity),
        });
        this.#command = { publications, owner };
      }
      return this.#command.owner;
    };
    return { writerFor, ownerFor };
  }
  [bindSettingsHandler](options: DeskReadOptions['settings'], currentAuthority: DeskReadOptions['currentAuthority']) {
    const registration = options && settingsRegistrations.get(options.registration);
    const key = {};
    if (options) {
      if (!registration || registration.binding.source !== this.#source ||
          (registration.rosterBoard !== undefined && registration.rosterBoard !== this))
        throw new Error('Mismatched Desk settings source');
      registration.attach(this, (config, binding) => {
        const token = currentAuthority();
        if (this.#retired || this.#settingsHandler !== key || !token || this.#published !== token) return;
        const registered = this[readAuthority](token);
        if (registered?.authority.policy.config === config && binding === registration.binding)
          return token;
      });
    }
    this.#settingsHandler = key;
    const settings = registration && options && { ...registration, origin: options.origin };
    return { settings, settingsFor: (token: object, config: AccessConfig) => {
      if (!settings || this.#settingsHandler !== key || currentAuthority() !== token) return;
      const current = settings.authority.current();
      if (current.owner === settings.authority.owner && current.config === config) return current;
    } };
  }

  activePublication() {
    return this.#retired ? undefined : this.#published;
  }

  [currentReadAuthority](ordinary: () => object | undefined) {
    return this.#members || this.#rosterSettings ? this.activePublication() : ordinary();
  }

  activePolicy() {
    const token = this.activePublication();
    return token && this.#authorities.get(token)?.policy;
  }

  [joinRosterSettings](binding: SettingsOptions['binding'], authority: SettingsOptions['authority'],
    now: SettingsOptions['now'], sessions: SettingsOptions['sessions']) {
    const policy = this.activePolicy();
    if (this.#members) throw new Error('Roster settings must bind before member registration');
    const proof = authority.current();
    const owner = authority.owner;
    if (this.#rosterSettings || !policy || proof.config !== policy.config || proof.owner !== authority.owner ||
        proof.binding !== binding || binding.source !== this.#source || binding.auth !== sessions.lifecycle.binding ||
        !sameBoardScope(binding.auth, this.#scope) || !this.#revisions.has(policy.boardRevision))
      throw new Error('Mismatched roster settings authority');
    const sample = rosterClock(now);
    this.#rosterSettings = { binding, clock: now, now: sample, sessions };
    const { boardRevision } = policy;
    const resolve = (snapshot: SpaceSettingsAuthoritySnapshot) => {
      const token = this.activePublication();
      const current = token && this.#authorities.get(token)?.policy;
      if (!token || !current || current.boardRevision !== boardRevision || snapshot.owner !== owner ||
          snapshot.binding !== binding) return;
      const lineage = this.#rosterLineage.get(current.config);
      if (snapshot.config !== current.config && (!lineage || lineage !== this.#rosterLineage.get(snapshot.config))) return;
      return { token, config: current.config };
    };
    return { now: sample, resolve };
  }

  registerMembers(options: MembersOptions): MembersRegistration {
    const { auth, sessions, origin } = options;
    const { binding } = sessions;
    const policy = this.activePolicy();
    if (this.#members || !policy ||
        !sameBoardScope(binding, this.#scope) || auth.installation.tenantId !== binding.tenantId ||
        auth.installation.installationId !== binding.installationId ||
        auth.lifecycle !== sessions.lifecycle || auth.lifecycle.binding !== binding ||
        auth.issuer !== binding.issuer || auth.audience !== binding.audience || !binding.resource || binding.incarnation <= 0n ||
        typeof sessions.inspectCurrentSession !== 'function' || !/^https?:/u.test(origin) || new URL(origin).origin !== origin ||
        (this.#rosterSettings && (this.#rosterSettings.binding.auth !== binding || this.#rosterSettings.clock !== auth.now ||
          this.#rosterSettings.sessions !== sessions)))
      throw new Error('Mismatched Desk member registration');
    checkRosterBodyBound(policy.config);
    const handle = Object.freeze({}) as MembersRegistration;
    const now = this.#rosterSettings?.now ?? rosterClock(auth.now);
    this.#members = { handle, options: Object.freeze({ ...options,
      auth: Object.freeze({ ...auth, now, installation: Object.freeze({ ...auth.installation }) }) }) };
    return handle;
  }

  [bindMembersHandler](handle: MembersRegistration | undefined, settings: DeskReadOptions['settings'],
    currentAuthority: DeskReadOptions['currentAuthority'], teamMember: DeskReadOptions['isCurrentTeamMember']) {
    const registration = this.#members;
    if (handle && (registration?.handle !== handle || currentAuthority() !== this.activePublication() ||
        (settings && (settings.origin !== registration.options.origin ||
          settingsRegistrations.get(settings.registration)?.rosterBoard !== this)) ||
        (!!settings !== !!this.#rosterSettings)))
      throw new Error('Mismatched Desk member handler');
    const key = this.#membersHandler = {};
    this.#invitations?.clear();
    this.#invitations = undefined;
    this.#preferences?.clear();
    this.#preferences = undefined;
    if (!registration || !handle) return;
    const active = () => {
      const token = this.activePublication();
      if (!token || this.#membersHandler !== key) return;
      const authority = this.#authorities.get(token);
      if (authority && this[readAuthority](token)) return { token, authority };
    };
    const invitations = this.#invitations = createMemberInvitations();
    const preferences = this.#preferences = createNotificationPreferences();
    const initial = active();
    if (initial) preferences.prune(initial.authority.policy.config);
    const replace = (original: MemberPublication, nextConfig: AccessConfig) => {
      if (this.#retired || this.#membersHandler !== key || this.#published !== original.token) return;
      const { policy } = original.authority;
      const { config } = policy;
      checkRosterBodyBound(nextConfig);
      const successor = Object.freeze({ config: nextConfig, boardRevision: policy.boardRevision });
      const token = Object.freeze({});
      const rosterEpoch = original.authority.rosterEpoch + 1n;
      const authority = Object.freeze({ ...original.authority, policy: successor, rosterEpoch,
        revision: ++this.#revision, delivery: randomUUID() });
      const publications = this.#command?.publications;
      const command = publications?.get(policy);
      if (command) publications!.set(successor, Object.freeze({ ...command, config: nextConfig }));
      this.#policies.set(successor, rosterEpoch);
      this.#configEpochs.set(nextConfig, rosterEpoch);
      const lineage = this.#rosterLineage.get(config) ?? {};
      this.#rosterLineage.set(config, lineage);
      this.#rosterLineage.set(nextConfig, lineage);
      this.#authorities.set(token, authority);
      // No callbacks or yield between the owner comparison and the canonical switch.
      if (this.#retired || this.#membersHandler !== key || this.#published !== original.token) return;
      this.#published = token;
      return token;
    };
    return memberAccess(registration.options, active, teamMember, (original, target, role) => {
      const { config } = original.authority.policy;
      const keep = (identity: SubjectId) => !sameSubject(target, identity);
      const spaces = role !== undefined ? config.spaces : Object.freeze(config.spaces.map((space) => {
        const { audience, approvers } = space;
        const keptAudience = audience.every(keep) ? audience : Object.freeze(audience.filter(keep));
        const keptApprovers = approvers.every(keep) ? approvers : Object.freeze(approvers.filter(keep));
        return keptAudience === audience && keptApprovers === approvers ? space :
          Object.freeze({ ...space, audience: keptAudience, approvers: keptApprovers });
      }));
      const roster = role === undefined ? config.roster.filter(({ identity }) => keep(identity)) :
        config.roster.map(entry => keep(entry.identity) ? entry : Object.freeze({ ...entry, role }));
      const next = Object.freeze({ ...config, roster: Object.freeze(roster), spaces });
      const result = replace(original, next);
      if (result) {
        invitations.pruneAdmins(next);
        preferences.prune(next);
      }
      return result;
    }, invitations, preferences, (expected, next) => {
      const original = active();
      if (!original || original.token !== expected || !sameBoardScope(next, this.#scope)) return;
      const successor = replace(original, own(next));
      if (successor) {
        this.#ownsMembershipLists = true;
        invitations.pruneAdmins(next);
        preferences.prune(next);
      }
      return successor;
    });
  }

  /** Trusted owner calls this before withdrawing the token or replacing the handler. */
  retireDownloads() {
    this.#retireCommand();
    this.#retired = true;
    this.#published = undefined;
    this.#membersHandler = undefined;
    this.#invitations?.clear();
    this.#invitations = undefined;
    this.#preferences?.clear();
    this.#preferences = undefined;
    return Promise.all(this.#commandRetirements);
  }

  deliveryGeneration(publication: object) {
    return !this.#retired && this.#published === publication ? this.#authorities.get(publication)?.delivery : undefined;
  }

  constructor(scope: BoardScope, source: LocalBoardDownloadSource) {
    this.#scope = { ...scope };
    this.#source = source;
  }

  /** Trusted provisioning supplies rights observed for this source's principal, not browser claims. */
  revise(spaces: ReadonlyMap<string, ReadSpace>, display: BoardDisplay = {}): object {
    const creatorsByRoot = new Map<string, Omit<CreatorObservation, 'source' | 'rootId'>[]>();
    for (const { source, spaceId, rootId, version, principal } of display.creators ?? []) {
      if (source !== this.#source) continue;
      let facts = creatorsByRoot.get(rootId);
      if (!facts) creatorsByRoot.set(rootId, facts = []);
      facts.push({ spaceId, version, principal: { issuer: principal.issuer, subject: principal.subject } });
    }
    const revision = Object.freeze({});
    this.#revisions.set(revision, {
      id: randomUUID(),
      source: this.#source,
      creatorsByRoot,
      spaces: new Map(Array.from(spaces, ([id, { title, rights }]) => [
        id, { title, rights: { ...rights, actions: [...rights.actions] } },
      ])),
      ...(display.assistants && { assistants: new Map(Array.from(
        display.assistants, ([claimant, assistant]) => [claimant, { ...assistant }],
      )) }),
      ...(display.replyPresentation && { replyPresentation: new Map(Array.from(
        display.replyPresentation, ([id, observation]) => [id, { ...observation }],
      )) }),
    });
    return revision;
  }

  observationRevision(revision: object) {
    return this.#revisions.get(revision)?.id;
  }

  registerPolicy(config: AccessConfig, boardRevision: object): DeskBoardPolicy {
    const current = this.activePublication();
    const active = current && this.#authorities.get(current);
    const epoch = active?.rosterEpoch ?? 0n;
    const issued = this.#configEpochs.get(config);
    if ((this.#members || this.#rosterSettings) && (this.#retired ||
        (issued !== undefined && issued !== epoch) ||
        (epoch > 0n && config.roster.some(({ identity, role }) =>
          !active?.policy.config.roster.some(entry => entry.role === role && sameSubject(entry.identity, identity))))))
      throw new Error('Stale Desk roster config');
    if (this.#ownsMembershipLists && (!isDeepStrictEqual(config.spaces, active?.policy.config.spaces) ||
        !isDeepStrictEqual(config.roster, active?.policy.config.roster)))
      throw new Error('Use the current Desk membership and space lists when replacing Board policy');
    // An ordinary registration starts a new settings-proof lineage, even with the same input.
    const policy = Object.freeze({ config: own(config), boardRevision });
    this.#policies.set(policy, epoch);
    this.#configEpochs.set(config, epoch);
    this.#configEpochs.set(policy.config, epoch);
    return policy;
  }

  publish(policy: DeskBoardPolicy, integrations: readonly GuideRegistration[] = [], agents: readonly AgentRegistration[] = []): object {
    const epoch = this.#policies.get(policy);
    const current = this.activePublication();
    if (epoch === undefined) throw new Error('Unregistered Desk Board policy');
    if ((this.#members || this.#rosterSettings) &&
        (this.#retired || !current || this.#authorities.get(current)?.rosterEpoch !== epoch))
      throw new Error('Stale Desk roster policy');
    if (this.#members || this.#rosterSettings) checkRosterBodyBound(policy.config);
    const token = Object.freeze({});
    this.#authorities.set(token, Object.freeze({
      policy, integrations: own(integrations), agents: Object.freeze(agents.map(ownAgentRegistration)),
      revision: ++this.#revision, rosterEpoch: epoch, delivery: randomUUID(),
    }));
    this.#retireCommand();
    this.#invitations?.clear();
    this.#preferences?.prune(policy.config);
    this.#published = token;
    return token;
  }

  /** Replace one disclosure family; the other is already owned by this publication. */
  republish(token: object, replacement: { integrations: readonly GuideRegistration[] } | { agents: readonly AgentRegistration[] }): object {
    const current = this.#authorities.get(token);
    if (!current) throw new Error('Unregistered Desk read publication');
    if ((this.#members || this.#rosterSettings) && (this.#retired || token !== this.#published))
      throw new Error('Stale Desk read publication');
    if (!this.#command?.publications.has(current.policy)) this.#retireCommand();
    const next = Object.freeze({});
    this.#authorities.set(next, Object.freeze({
      policy: current.policy,
      revision: ++this.#revision, rosterEpoch: current.rosterEpoch, delivery: randomUUID(),
      integrations: 'integrations' in replacement ? own(replacement.integrations) : current.integrations,
      agents: 'agents' in replacement ? Object.freeze(replacement.agents.map(ownAgentRegistration)) : current.agents,
    }));
    this.#published = next;
    return next;
  }

  [activeEntryAuthority](token: object | undefined) {
    if (this.#retired) return 'retired' as const;
    if (token && token === this.#published) return this[readAuthority](token);
  }

  [readAuthority](token: object) {
    const authority = this.#authorities.get(token);
    if (!authority) return undefined;
    const { config, boardRevision } = authority.policy;
    const { tenantId, installationId, boardId } = this.#scope;
    if (config.tenantId !== tenantId || config.installationId !== installationId || config.boardId !== boardId) return undefined;
    const binding = this.#revisions.get(boardRevision);
    if (binding) return { authority, binding, source: this.#source };
  }
}

interface DeskReadOptions {
  auth: { authenticate(token: string): Promise<AuthenticatedIdentity | undefined> };
  signIn?: BrowserSignIn;
  selfSession?: SelfSession;
  /** One registered publication token; disclosure changes do not rekey Board policy. */
  currentAuthority: () => object | undefined;
  isCurrentTeamMember: (identity: SubjectId) => boolean;
  board: DeskLocalBoard;
  commands?: CommandRegistration;
  settings?: Readonly<{ registration: SettingsRegistration; origin: string }>;
  members?: MembersRegistration;
  observationNow?: () => number;
  /** Elapsed milliseconds, with a stable origin for the lifetime of this handler. */
  readNow?: () => number;
}

type ProtectedSurface = 'setup' | 'bound' | 'mappedAudience';
type Target = { home: HomeSelection; spaceId?: never; requestId?: never; surface?: never; agent?: never } |
  { home?: never; spaceId: string; requestId?: never; surface?: never; agent?: 'list'; settings?: true } |
  { home?: never; spaceId: string; requestId: string; surface?: never; agent?: 'guide' } |
  { home?: never; spaceId: string; requestId?: never; surface: ProtectedSurface; agent?: never };
type RequestRow = {
  snapshot: RequestSnapshot;
  claimed: boolean;
  currentClaim: CurrentClaim;
  result: string | null;
  blockedReason: string | undefined;
  requeue: ObservedRequeue | undefined;
};

const assistantId = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}(?![^])/u;
const channelPath = /^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*)*(?![^])/u;

function homeQuery(query: string): HomeSelection | undefined {
  const home: { view: 'board' | 'list' } & { -readonly [K in keyof RequestFilters]: RequestFilters[K] } = { view: 'board' };
  if (query === '') return home;
  const seen = new Set<string>();
  const decode = (part: string) => decodeURIComponent(part.replaceAll('+', ' '));
  try {
    for (const pair of query.split('&')) {
      const split = pair.indexOf('=');
      if (split < 1 || split === pair.length - 1) return undefined;
      const key = decode(pair.slice(0, split));
      const value = decode(pair.slice(split + 1));
      if (seen.has(key)) return undefined;
      seen.add(key);
      switch (key) {
        case 'view':
          if (value !== 'board' && value !== 'list') return undefined;
          home.view = value;
          break;
        case 'space':
          if (value.length > 2048 || !channelPath.test(value)) return undefined;
          home.spaceId = value;
          break;
        case 'assistant':
          if (value !== '~none' && !assistantId.test(value)) return undefined;
          home.assistantId = value;
          break;
        case 'state': {
          const state = homeStates.find(([id]) => id === value);
          if (!state) return undefined;
          home.state = state[0];
          break;
        }
        case 'mine':
          if (value !== '1') return undefined;
          home.mine = true;
          break;
        default: return undefined;
      }
    }
  } catch {
    return undefined;
  }
  return home;
}

function creatorOf(binding: BoardRevision, spaceId: string, rootId: string, version: number): SubjectId | undefined {
  let creator: SubjectId | undefined;
  for (const fact of binding.creatorsByRoot.get(rootId) ?? []) {
    if (fact.spaceId !== spaceId || fact.version !== version) continue;
    if (creator && (creator.issuer !== fact.principal.issuer || creator.subject !== fact.principal.subject)) return undefined;
    creator = fact.principal;
  }
  return creator;
}

/** Normalization can mark an alias missing; it must never select a login handler. */
function isLoginAlias(target: string) {
  if (target.startsWith('/login/')) return true;
  const query = target.indexOf('?');
  const path = query < 0 ? target : target.slice(0, query);
  if (path.startsWith('/') && !path.startsWith('//') && !/[%.\\]/u.test(path)) return false;
  const base = 'https://desk.invalid';
  if (URL.parse(path, base)?.pathname.startsWith('/login/')) return true;
  if (!path.includes('%')) return false;
  const decoded = path.replace(/%([a-f\d]{2})/gi, (escaped, byte: string) => {
    const char = String.fromCharCode(Number.parseInt(byte, 16));
    // These were path data, not a query or fragment introduced by the request.
    return char === '?' || char === '#' ? escaped : char;
  });
  return URL.parse(decoded, base)?.pathname.startsWith('/login/') === true;
}

function isMembersPath(url: string) {
  const path = url.split(/[?#]/u, 1)[0]!;
  if (path === '/members' || path.startsWith('/members/')) return true;
  if (!/[%.\\]/u.test(path) && !path.startsWith('//') && !path.includes('://')) return false;
  try {
    const decoded = decodeURIComponent(path).replaceAll('\\', '/').replace(/^\/+/u, '/');
    const canonical = URL.parse(decoded, 'http://desk.invalid')?.pathname;
    return canonical === '/members' || canonical?.startsWith('/members/') === true;
  } catch { return false; }
}

function settingsTarget(url: string | undefined) {
  const match = url && /^\/spaces\/([^/?]+)\/settings(?![^])/u.exec(url);
  if (!match) return;
  try {
    const id = decodeURIComponent(match[1]!);
    if (channelPath.test(id) && id.length <= 2048 && encodeURIComponent(id) === match[1]) return id;
  } catch { /* Not a canonical space path. */ }
}

function targetOf(url: string | undefined): Target | { environment: string } | undefined {
  if (url === undefined) return undefined;
  const split = url.indexOf('?');
  const path = split < 0 ? url : url.slice(0, split);
  if (path === '/') {
    const home = homeQuery(split < 0 ? '' : url.slice(split + 1));
    return home && { home };
  }
  const match = /^\/spaces\/([^/]+)(?:\/(?:requests\/([1-9]\d{0,15})(\/connect-agent)?|(assistants|setup\/slack|connections\/slack|sharing|environment)))?(?![^])/u.exec(path);
  if (!match) return undefined;
  try {
    const encoded = match[1]!;
    const spaceId = decodeURIComponent(encoded);
    if (encodeURIComponent(spaceId) !== encoded) return undefined;
    if (match[2] !== undefined) {
      const requestId = match[2];
      if (match[3]) return Number.isSafeInteger(Number(requestId)) ? { spaceId, requestId, agent: 'guide' } : undefined;
      return { spaceId, requestId };
    }
    switch (match[4]) {
      case 'assistants': return { spaceId, agent: 'list' };
      case 'setup/slack': return { spaceId, surface: 'setup' };
      case 'connections/slack': return { spaceId, surface: 'bound' };
      case 'sharing': return { spaceId, surface: 'mappedAudience' };
      case 'environment':
        return split < 0 && spaceId.length <= 2048 && channelPath.test(spaceId) ? { environment: spaceId } : undefined;
      default: return { spaceId };
    }
  } catch {
    return undefined;
  }
}

type DocumentReadRetry = { path: string; consumed: boolean };

function documentReadRetry(req: IncomingMessage, target: Target): DocumentReadRetry | undefined {
  if (target.spaceId === undefined || target.surface || target.agent || ('settings' in target && target.settings) ||
      req.headers['sec-fetch-mode'] !== 'navigate' || req.headers['sec-fetch-dest'] !== 'document' ||
      req.headers['sec-purpose'] !== undefined || req.headers.purpose !== undefined) return undefined;
  const root = target.requestId;
  if (root !== undefined && !Number.isSafeInteger(Number(root))) return undefined;
  const path = root === undefined ? entryDestination(target.spaceId, false) : requestPath(target.spaceId, root);
  if (req.url === path) return { path, consumed: false };
  if (req.url === path + readRetryMarker) return { path, consumed: true };
}

function sendReadFailure(res: ServerResponse, retry: DocumentReadRetry, { reader, observed }: ReadWitness, now: () => number) {
  if (observed.kind !== 'error') return false;
  const { error, retryAt } = observed;
  const at = reader.currentReadFailure(observed);
  if (at === undefined) return false;
  const status = error.status;
  if (status !== 429 && status !== 503) return false;
  const current = now();
  const reliableClock = (value: number) => Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER;
  let seconds: number | undefined;
  if (reliableClock(at) && reliableClock(current) && current >= at) {
    if (status === 503) seconds = 0;
    else if (retryAt !== undefined && reliableClock(retryAt) && retryAt === at + (error.retryAfter ?? 1) * 1000)
      seconds = Math.ceil(Math.max(0, retryAt - current) / 1000);
  }
  const bound = seconds !== undefined && Number.isSafeInteger(seconds) && seconds <= 999_999 ? seconds : undefined;
  const retryAfter = status === 429 && error.retryAfter !== undefined ? bound : undefined;
  const { html, csp } = readRetryDocument(status === 429 ? 'throttled' : 'unavailable', retry.path,
    retry.consumed || bound === undefined ? undefined : Math.max(1, bound));
  res.writeHead(status, {
    ...deskHtmlHeaders,
    'Content-Security-Policy': csp,
    ...(retryAfter !== undefined && { 'Retry-After': String(retryAfter) }),
  });
  res.end(html);
  return true;
}

function observeWriter(value: Awaited<ReturnType<LocalRequestSource['me']>>, spaceId: string): EnvironmentWriter | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return;
  const { actor, principal, profile, name, can } = value;
  const valid = (field: unknown): field is string => typeof field === 'string' && field.length <= 255 && field.trim().length > 0 &&
    field.isWellFormed() && !/[\p{Cc}\p{Bidi_Control}]/u.test(field);
  if (!valid(actor) || !valid(principal) || !valid(name) || (profile !== null && !valid(profile))) return;
  if (can === null || typeof can !== 'object') return;
  const prototype = Object.getPrototypeOf(can);
  if (prototype !== null && prototype !== Object.prototype) return;
  for (const key of Reflect.ownKeys(can)) {
    const field = Object.getOwnPropertyDescriptor(can, key);
    if (typeof key !== 'string' || !field?.enumerable || !('value' in field) || !Array.isArray(field.value)) return;
    const seen = new Set<unknown>();
    for (const permission of field.value as unknown[]) {
      if (!PERMISSIONS.some((known) => known === permission) || seen.has(permission)) return;
      seen.add(permission);
    }
  }
  const access = compileAccess(can);
  return { actor, principal, name, profile, permissions: environmentPermissions.map(([permission]) => access.can(permission, spaceId)) };
}

const guideScopeKeys = ['tenantId', 'deskInstallationId', 'boardId', 'boardRevision', 'spaceId',
  'sourceId', 'sourceClass', 'observationGeneration'] as const satisfies readonly (keyof GuideScope)[];

type SetupGrant = NonNullable<ConnectGuideInput['grants']['setup']>;
type CheckSubjectKey = keyof SetupGrant['candidates'][number];
const creationSubject = ['connectorId', 'ownerProjectId'] as const;
const slackSubject = ['slackInstallId', 'workspaceId', 'appId'] as const;
const installationSubject = [...creationSubject, ...slackSubject] as const;
const checkSubjects = {
  creation: creationSubject,
  installation: installationSubject,
  attachment: [...installationSubject, 'projectId', 'environmentId'],
  membership: [...slackSubject, 'channelId'],
} as const satisfies Record<SetupGrant['checks'][number], readonly CheckSubjectKey[]>;

function admitsSetup(setup: SetupGrant): boolean {
  const context: Partial<SetupGrant['candidates'][number]> | undefined = setup.context;
  return context !== undefined && setup.checks.some(field => checkSubjects[field].every(key => context[key] !== undefined));
}

function guideFor(authority: DeskReadAuthority, boardRevision: string, spaceId: string, principal: SubjectId,
  surface: ProtectedSurface | undefined, now: () => number): ConnectGuideView {
  const { config } = authority.policy;
  const registrations = authority.integrations.filter(({ scope }) => scope.spaceId === spaceId &&
    scope.tenantId === config.tenantId && scope.deskInstallationId === config.installationId &&
    scope.boardId === config.boardId && scope.boardRevision === boardRevision);
  const registration = registrations[0];
  if (!registration || registrations.length !== 1) return {};
  const { scope } = registration;
  const matches = registration.grants.filter(grant => grant.principal.issuer === principal.issuer &&
    grant.principal.subject === principal.subject && guideScopeKeys.every(key => grant.scope[key] === scope[key]));
  const grant = matches[0];
  if (!grant || matches.length !== 1) return {};
  const { setup, bound } = grant.guideRead ?? {};
  const audience = grant.audienceRead;
  const grants: ConnectGuideInput['grants'] = {
    ...((!surface || surface === 'setup') && setup && admitsSetup(setup) ? { setup } : {}),
    ...((!surface || surface === 'bound') && bound ? { bound } : {}),
    ...((!surface || surface === 'mappedAudience') && audience?.length ? { mappedAudience: audience } : {}),
  };
  return presentConnectGuide({ ...registration, grants, now: now() });
}

function only<T>(items: readonly T[] | undefined, matches: (item: T) => boolean): T | undefined {
  let found: T | undefined;
  for (const item of items ?? []) {
    if (!matches(item)) continue;
    if (found !== undefined) return undefined;
    found = item;
  }
  return found;
}

function assistantGrant(registration: AgentRegistration | undefined, actor: string) {
  if (!registration) return;
  const grant = only(registration.list, ({ target }) => target.actor === actor);
  const target = grant?.target;
  if (target?.mode === 'local' && target.source === registration.source && target.revision === registration.revision &&
      target.generation === registration.generation) return grant;
}

/** Only used after the ready-batch and publication fence. No supplemental Board acquisition. */
function agentViews(registration: AgentRegistration, batch: BoardReadBatch, now: number, allows: (spaceId: string) => boolean) {
  const { source, revision, generation, spaceId } = registration;
  const binding = { mode: 'local', source, revision, generation };
  function liveRoot(rootId: string) {
    const record = batch.records.get(rootId);
    if (batch.source !== source || batch.space.id !== spaceId || !allows(spaceId) || !batch.selectedRootIds.has(rootId) ||
        !record || record.deleted || !record.task || record.channel !== spaceId || record.rootId !== rootId) return;
    const target = { ...binding, spaceId, rootId, version: record.version };
    const root = { ...target, messageId: rootId, messageVersion: record.version, deleted: false, observedAt: now, task: record.task };
    return { target, root, now };
  }
  const guideGrant = (rootId: string) => only(registration.guides, (grant) => grant.rootId === rootId);
  function assistant(grant: AssistantGrant, includeClaim: boolean) {
    const { target, claim, visibleScope, ...facts } = grant;
    const bound = { ...binding, actor: target.actor, fullScope: target.fullScope };
    if (assistantGrant(registration, target.actor) !== grant) return;
    const live = includeClaim && claim?.spaceId === spaceId && claim.source === source && claim.revision === revision &&
      claim.generation === generation ? liveRoot(claim.rootId) : undefined;
    return presentLocalAgentPresence({ target: bound, now, disclosure: {
      ...facts, target, ...(visibleScope && { visibleScope: [...new Set(visibleScope.filter((id) => allows(id)))] }),
      ...(live && live.target.version === claim?.version && { claim: live }),
    } });
  }
  return {
    hasGuide: (rootId: string) => !!guideGrant(rootId) && !!liveRoot(rootId),
    technical(rootId: string) {
      const grant = only(registration.technical, (grant) => grant.rootId === rootId);
      const live = grant && liveRoot(rootId);
      if (!grant || !live) return;
      const view = presentLocalTechnicalDetails({ ...live, disclosure: {
        target: live.target, ...(grant.metadata && { metadata: grant.metadata }),
      } });
      if (view.reference) return view;
    },
    list() {
      return (registration.list ?? []).flatMap((grant) => {
        const view = assistant(grant, true);
        if (!view) return [];
        const claim = view.currentRequest;
        return [{ view, guide: claim.kind === 'observed' && !!guideGrant(claim.rootId) }];
      });
    },
    guide(rootId: string) {
      const grant = guideGrant(rootId);
      const live = grant && liveRoot(rootId);
      if (!grant || !live) return;
      const observation = grant.firstMessage;
      const firstMessage = observation && {
        ...observation,
        messages: observation.observations.flatMap(({ messageId }) => {
          const message = batch.records.get(messageId);
          if (!message || message.deleted || message.rootId !== rootId || message.channel !== spaceId) return [];
          return [{ ...live.target, messageId, messageVersion: message.version, deleted: false }];
        }),
      };
      const view = presentLocalOwnAgentGuide({ ...live, disclosure: { target: live.target, ...(firstMessage && { firstMessage }) } });
      if (!view) return;
      const actorGrant = observation && only(registration.list, ({ target }) => target.actor === observation.actor);
      return { view, ...(actorGrant && { incidents: assistant(actorGrant, false)?.incidents }) };
    },
  };
}

function sessionFrom(cookie: string | undefined) {
  const session = namedCookie(cookie, deskSessionCookie);
  return session.ambiguous ? undefined : session.value;
}

function send(res: ServerResponse, status: number, page: DeskPage, sessionLink = false, preferencesLink = false) {
  const { html, csp } = document(sessionLink || preferencesLink ? { ...page, sessionLink, preferencesLink } : page);
  res.writeHead(status, {
    ...deskHtmlHeaders,
    ...(page.signInOrigin !== undefined || page.privateForm ? { 'referrer-policy': 'same-origin' } : {}),
    'Content-Security-Policy': csp,
    ...(page.home?.retryAfter !== undefined && { 'Retry-After': String(page.home.retryAfter) }),
    ...(status === 405 ? { Allow: 'GET' } : {}),
  });
  res.end(html);
}

const deliveryLimit = 4_194_304;
let deliveryReserved = false;
const fileNamespace = /^\/spaces\/[^?]*\/attachments(?:[/?]|$)/u;
const fileConditionals = ['range', 'if-range', 'if-match', 'if-none-match', 'if-modified-since', 'if-unmodified-since'] as const;
const generationPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}(?![^])/u;
const localPositive = '[1-9]\\d{0,15}';
const positiveIndex = new RegExp(`^${localPositive}(?![^])`, 'u');
const filePath = new RegExp(`^/spaces/([^/]+)/requests/(${localPositive})/messages/(${localPositive})/attachments/([^/]+)(?![^])`, 'u');
const commandPath = new RegExp(`^/spaces/([^/]+)/requests(?:/(${localPositive})/replies)?(?![^])`, 'u');
const flightPattern = /^[a-f0-9]{32}(?![^])/u;
const contextPattern = /^[a-f0-9]{64}(?![^])/u;
const commandIngressLimit = 128 * 1024;
const commandComplete = 'desk-command:v1';

function commandTarget(path: string): CommandTarget | undefined {
  const match = commandPath.exec(path);
  if (!match || (match[2] !== undefined && !Number.isSafeInteger(Number(match[2])))) return;
  try {
    const spaceId = decodeURIComponent(match[1]!);
    if (encodeURIComponent(spaceId) === match[1] && channelPath.test(spaceId))
      return match[2] ? { operation: 'reply', spaceId, rootId: match[2] } : { operation: 'create', spaceId };
  } catch { /* Noncanonical encoding. */ }
}

function readCommandBody(req: IncomingMessage, limit = commandIngressLimit, parse: (text: string) => unknown = JSON.parse): Promise<unknown> {
  const { promise, resolve } = Promise.withResolvers<unknown>();
  const chunks: Buffer[] = [];
  let size = 0;
  const deadline = performance.now() + 10_000;
  const timer = setTimeout(stop, 10_000);
  function finish(value?: unknown) {
    clearTimeout(timer);
    req.off('data', data).off('end', end).off('error', stop).off('close', stop);
    resolve(value);
  }
  function stop() { finish(); }
  function data(chunk: Buffer) {
    size += chunk.length;
    if (size > limit || performance.now() >= deadline) return stop();
    chunks.push(chunk);
  }
  function end() {
    if (!req.complete || performance.now() >= deadline) return stop();
    try {
      finish(parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks, size))));
    } catch { stop(); }
  }
  req.on('data', data).once('end', end).once('error', stop).once('close', stop);
  return promise;
}

type CommandInput = { flight: string; context: string; input: CommandPhase };

function commandInput(value: unknown, operation: CommandTarget['operation'], framed = false): CommandInput | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const record = value as Record<string, unknown>;
  const { version, phase, flight, context, submissionId, text, noSync, needs } = record;
  if (version !== 1 || typeof flight !== 'string' || !flightPattern.test(flight) ||
      typeof context !== 'string' || !contextPattern.test(context)) return;
  const keys = Object.keys(record).length - (framed ? 1 : 0);
  if (!framed && phase === 'reconcile' && keys === 5 && typeof submissionId === 'string' && generationPattern.test(submissionId))
    return { flight, context, input: { phase, submissionId } };
  if (typeof text !== 'string' || typeof noSync !== 'boolean' ||
    (framed && (text.length > 10_000 || !text.trim()))) return;
  const create = operation === 'create';
  if (create && (!Array.isArray(needs) || needs.length > 20 || new Set(needs).size !== needs.length ||
    needs.some((id) => typeof id !== 'string' || !positiveIndex.test(id) || !Number.isSafeInteger(Number(id))))) return;
  const intent = { text, noSync, ...(create ? { needs: needs as string[] } : {}) };
  const prepareKeys = create ? 7 : 6;
  if (phase === 'prepare' && keys === prepareKeys) return { flight, context, input: { phase, intent } };
  if (phase === 'send' && keys === prepareKeys + 1 && typeof submissionId === 'string' && generationPattern.test(submissionId))
    return { flight, context, input: { phase, submissionId, intent } };
}

class CommandTransport {
  readonly #finished = Promise.withResolvers<void>();
  readonly #deadline: number;
  readonly #timer: NodeJS.Timeout | undefined;
  readonly #stop: () => void;
  readonly #socket: IncomingMessage['socket'];
  #closed = false;
  #eof = false;

  constructor(private readonly req: IncomingMessage, private readonly res: ServerResponse, readonly signal: AbortSignal,
    stop: () => void, framed: boolean) {
    this.#stop = stop;
    this.#socket = req.socket;
    this.#deadline = performance.now() + 10_000;
    this.#timer = framed ? setTimeout(stop, 10_000) : undefined;
    req.once('aborted', stop).on('error', stop).once('close', this.#requestClosed);
    res.once('finish', this.#finish).once('close', this.#responseClosed).on('error', this.#responseClosed);
    this.#socket.once('close', this.#responseClosed).on('error', this.#responseClosed);
    signal.addEventListener('abort', this.#abort);
    if (req.destroyed || res.destroyed) stop();
  }

  #abort = () => { if (!this.req.complete) this.req.destroy(); };
  #requestClosed = () => { if (!this.req.complete || !this.req.readableEnded) this.#stop(); };
  #finish = () => { this.#finished.resolve(); };
  #responseClosed = () => {
    this.#closed = true;
    if (!this.res.writableFinished) this.#stop();
    this.#finish();
  };

  ingressCurrent() {
    if (!this.#eof && performance.now() >= this.#deadline) this.#stop();
    return !this.signal.aborted;
  }

  acceptEof() {
    if (!this.ingressCurrent() || !this.req.complete || !this.req.readableEnded) return false;
    this.#eof = true;
    clearTimeout(this.#timer);
    return true;
  }

  async joinedDelivery() {
    if (!this.res.writableFinished && !this.res.destroyed && !this.#closed) await this.#finished.promise;
  }

  dispose() {
    clearTimeout(this.#timer);
    this.signal.removeEventListener('abort', this.#abort);
    this.req.off('aborted', this.#stop).off('error', this.#stop).off('close', this.#requestClosed);
    this.res.off('finish', this.#finish).off('close', this.#responseClosed).off('error', this.#responseClosed);
    this.#socket.off('close', this.#responseClosed).off('error', this.#responseClosed);
  }
}

type Frame = { parsed: CommandInput; files: readonly CommandFile[]; payload: Uint8Array<ArrayBuffer> };

/** One pass over native chunks; payload storage is allocated only after full manifest admission. */
async function readCommandFrame(req: IncomingMessage, transport: CommandTransport, operation: CommandTarget['operation'],
  admit: (parsed: CommandInput, size: number) => Promise<boolean>, allocated: (size: number) => void): Promise<Frame | undefined> {
  const length = req.headersDistinct['content-length'];
  if (length && (length.length !== 1 || !/^[1-9]\d{0,7}(?![^])/u.test(length[0]!) ||
    Number(length[0]) > 42_074_116)) return;
  const declared = length ? Number(length[0]) : undefined;
  let prefix = 0, metadataSize = 0, offset = 0;
  let metadata: Uint8Array<ArrayBuffer> | undefined;
  let frame: Frame | undefined;
  for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    if (!transport.ingressCurrent()) return;
    let at = 0;
    while (at < chunk.length && prefix < 4) {
      metadataSize = metadataSize * 256 + chunk[at++]!;
      if (++prefix === 4) {
        if (metadataSize < 1 || metadataSize > commandIngressLimit) return;
        metadata = new Uint8Array(metadataSize);
      }
    }
    if (metadata) {
      const n = Math.min(metadata.length - offset, chunk.length - at);
      metadata.set(chunk.subarray(at, at + n), offset);
      offset += n;
      at += n;
      if (offset === metadata.length) {
        let raw: Record<string, unknown>;
        try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(metadata)) as typeof raw; }
        catch { return; }
        metadata = undefined;
        const parsed = commandInput(raw, operation, true);
        if (!parsed || parsed.input.phase === 'reconcile' || !Array.isArray(raw.files) ||
          raw.files.length < 1 || raw.files.length > 10 || !raw.files.every(commandFile)) return;
        const files = raw.files as CommandFile[];
        let size = 0;
        for (const file of files) size += file.size;
        if (size > 41_943_040 || (declared !== undefined && declared !== size + metadataSize + 4) ||
          !await admit(parsed, size) || !transport.ingressCurrent()) return;
        frame = { parsed, files, payload: new Uint8Array(size) };
        allocated(size);
        offset = 0;
      }
    }
    if (frame) {
      const n = chunk.length - at;
      if (n > frame.payload.length - offset) return;
      frame.payload.set(chunk.subarray(at), offset);
      offset += n;
    }
  }
  if (transport.acceptEof() && frame && offset === frame.payload.length) return frame;
}

function commandWire(fields: object) {
  return JSON.stringify({ ...fields, complete: commandComplete }) + '\n';
}

function commandHeaders(wire: string) {
  return {
    ...deskHtmlHeaders,
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(wire)),
    'content-security-policy': "sandbox; default-src 'none'; form-action 'none'",
  };
}

function sendCommand(res: ServerResponse, status: 200 | 404 | 429 | 503, wire: string) {
  if (res.destroyed || res.headersSent || res.writableEnded) return;
  res.writeHead(status, commandHeaders(wire));
  res.end(wire);
}

function commandError(res: ServerResponse, status: 404 | 429 | 503) {
  sendCommand(res, status, commandWire({ kind: status === 404 ? 'denied' : status === 429 ? 'throttled' : 'unavailable' }));
}

const renameLimit = 16_384;
function parseRenameJson(text: string): unknown {
  // A valid record of three string pairs contains exactly six string tokens, including keys.
  // JSON.parse alone silently drops duplicate keys, including escape-equivalent keys.
  const value: unknown = JSON.parse(text);
  if (text.match(/"(?:[^"\\]|\\[\s\S])*"/gu)?.length === 6) return value;
}

function renameInput(value: unknown): (SpaceSettingsRef & { displayName: string }) | undefined {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 3) return;
  const { settingsId, revision, displayName } = value as Record<string, unknown>;
  if (typeof settingsId !== 'string' || !settingsId || typeof revision !== 'string' ||
      !/^[1-9][0-9]{0,18}(?![^])/u.test(revision) ||
      (revision.length === 19 && revision > '9223372036854775807') ||
      typeof displayName !== 'string' || !displayName || /[\r\n\0]/u.test(displayName) || !displayName.isWellFormed()) return;
  return { settingsId, revision: BigInt(revision), displayName };
}

function renameResponse(res: ServerResponse, kind: 'saved' | 'conflict' | 'invalid' | 'unavailable' | 'unknown') {
  if (res.destroyed) return;
  const wire = JSON.stringify({ kind, complete: 'desk-space-name:v1' }) + '\n';
  const status = { saved: 200, conflict: 409, invalid: 400, unavailable: 503, unknown: 503 }[kind];
  res.writeHead(status, {
    ...deskHtmlHeaders, 'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(wire)), 'content-security-policy': "sandbox; default-src 'none'; form-action 'none'",
  });
  res.end(wire);
}

const memberLimit = 16_384;
// The full removal identity budget remains available for the larger set-role envelope.
const memberRoleLimit = memberLimit + ',"role":"member"'.length;
const memberContext = /^([1-9][0-9]{0,18})\.([a-f0-9]{64})(?![^])/u;
const memberStatuses = { removed: 200, 'role-changed': 200, conflict: 409, blocked: 409, unavailable: 503, unknown: 503 } as const;
type MemberInput = { target: SubjectId; context: string; role?: MembershipRole };
type MemberPublication = { token: object; authority: DeskReadAuthority };

function checkRosterBodyBound(config: AccessConfig) {
  // Size the exact mutation grammar at its largest issued revision.
  const context = `9223372036854775807.${'0'.repeat(64)}`;
  for (const { identity: { issuer, subject } } of config.roster) {
    if (Buffer.byteLength(JSON.stringify({ target: { issuer, subject }, context })) > memberLimit)
      throw new Error('Desk member identity exceeds removal body bound');
  }
}

function sameSubject(a: SubjectId, b: SubjectId) {
  return a.issuer === b.issuer && a.subject === b.subject;
}

function sameBoardScope(a: BoardScope, b: BoardScope) {
  return a.tenantId === b.tenantId && a.installationId === b.installationId && a.boardId === b.boardId;
}

function parseMemberInput(text: string, action: MemberAction): MemberInput | undefined {
  const changingRole = action === setMemberRole;
  const value: unknown = JSON.parse(text);
  if (text.match(/"(?:[^"\\]|\\[\s\S])*"/gu)?.length !== (changingRole ? 9 : 7) ||
      !value || typeof value !== 'object' || Object.keys(value).length !== (changingRole ? 3 : 2)) return;
  const { target, context, role } = value as Record<string, unknown>;
  if (!target || typeof target !== 'object' || Object.keys(target).length !== 2 ||
      typeof context !== 'string' || !memberContext.test(context)) return;
  const { issuer, subject } = target as Record<string, unknown>;
  if (typeof issuer !== 'string' || typeof subject !== 'string') return;
  if (!changingRole) return { target: { issuer, subject }, context };
  if (role === 'admin' || role === 'member') return { target: { issuer, subject }, context, role };
}

function memberAccess({ auth, sessions, origin }: MembersOptions, active: () => MemberPublication | undefined,
  teamMember: DeskReadOptions['isCurrentTeamMember'],
  activate: (prior: MemberPublication, target: SubjectId, role: MembershipRole | undefined) => object | undefined,
  invitations: ReturnType<typeof createMemberInvitations>, preferences: ReturnType<typeof createNotificationPreferences>,
  change: (token: object, next: AccessConfig) => object | undefined) {
  const { binding, inspectCurrentSession } = sessions;
  const { lifecycle, now } = auth;
  const { host } = new URL(origin);
  const csrfToken = observeLookup(now, createAuth(auth).csrfToken);
  const authenticator = createConfigAuthenticator(auth, { observe() {
    const current = active();
    if (current) return { binding, revision: current.authority.revision };
  } });
  const readCredential = observeLookup(now, authenticator.authenticateConfigRead);
  const checkAction = observeLookup(now, authenticator.authenticateConfigMutation);
  const key = randomBytes(32);
  const handles = new WeakMap<StoredSessionContext, string>();

  function admit(handle: StoredSessionContext, expected?: SubjectId, admin = true) {
    if (sessions.lifecycle !== lifecycle || sessions.binding !== binding ||
        lifecycle.binding !== binding || sessions.inspectCurrentSession !== inspectCurrentSession) return;
    try {
      const current = active();
      const record = current && inspectCurrentSession.call(sessions, handle);
      const at = now();
      if (!Number.isFinite(at) || !current || record?.binding !== binding ||
          !Number.isFinite(record.expiresAt) || record.expiresAt <= at ||
          record.identity.issuer !== binding.issuer || (expected && !sameSubject(expected, record.identity))) return;
      const { config } = current.authority.policy;
      if (!teamMember(record.identity)) return;
      const caller = { ...binding, identity: record.identity, teamMember: true as const };
      if (admin && (!authorizeInstallationRead(config, caller).allowed ||
          !config.roster.some((entry) => entry.role === 'admin' && sameSubject(entry.identity, caller.identity)))) return;
      if (active()?.token === current.token) return { ...current, caller, at };
    } catch { /* Incomplete trusted evidence never admits. */ }
  }

  function mac(action: MemberAction, nonce: string, revision: string, target: SubjectId, role?: MembershipRole) {
    const fields = [action, nonce, revision, target.issuer, target.subject];
    if (role !== undefined) fields.push(role);
    return createHmac('sha256', key).update(JSON.stringify(fields)).digest();
  }

  function outcome(res: ServerResponse, kind: keyof typeof memberStatuses) {
    if (res.destroyed) return;
    const wire = JSON.stringify({ kind, complete: 'desk-members:v1' }) + '\n';
    res.writeHead(memberStatuses[kind], { ...deskHtmlHeaders, 'content-type': 'application/json; charset=utf-8',
      'content-length': String(Buffer.byteLength(wire)), 'content-security-policy': "sandbox; default-src 'none'; form-action 'none'" });
    res.end(wire);
  }

  const missing = (res: ServerResponse) => { if (!res.destroyed) send(res, 404, statusPage('missing')); };
  async function evidence(token: string) {
    const context = await readCredential(token);
    return context && authenticator.resolveRead(context);
  }

  return {
    forms: membershipPages({
      origin, issuer: binding.issuer, eligible: teamMember, change, invitations, preferences, now,
      active: () => active()?.token,
      read: async token => (await evidence(token))?.session,
      mutation: async (token, action, csrf) => {
        const checked = await checkAction(token, action, csrf);
        return checked && authenticator.resolve(checked, action)?.session;
      },
      csrf: csrfToken,
      admit(handle, admin) {
        const value = admit(handle, undefined, admin);
        return value && { token: value.token, config: value.authority.policy.config, revision: value.authority.revision,
          caller: value.caller, at: value.at };
      },
    }, send, req => readCommandBody(req, 65536, membershipFields), channelPath),
    issuer: binding.issuer,
    homeEvidence: evidence,
    homeLink(read: Awaited<ReturnType<typeof evidence>>, identity: SubjectId, publication: object) {
      if (!read) return 'denied';
      const current = admit(read.session, identity);
      if (!current) return 'denied';
      return current.token === publication && current.authority.revision === read.authority.revision ? 'ready' : 'stale';
    },
    async get(req: IncomingMessage, res: ServerResponse) {
      const headers = req.headersDistinct;
      const token = headers.cookie?.length === 1 && sessionFrom(headers.cookie[0]);
      if (!token || headers.host?.length !== 1 || headers.host[0] !== host) return missing(res);
      const read = await evidence(token).catch(() => undefined);
      const opening = read && admit(read.session, read.identity);
      if (!read || !opening) return missing(res);
      const csrf = await csrfToken(token, removeMember).catch(() => undefined);
      const roleCsrf = await csrfToken(token, setMemberRole).catch(() => undefined);
      const final = await evidence(token).catch(() => undefined);
      const current = admit(read.session, read.identity);
      if (!current || (final && final.session !== read.session)) return missing(res);
      if (res.destroyed) return;
      if (!csrf || !roleCsrf || !final || current.token !== opening.token || current.authority.revision !== read.authority.revision)
        return send(res, 503, statusPage('unavailable'));
      let nonce = handles.get(read.session);
      if (!nonce) handles.set(read.session, nonce = randomUUID());
      const revision = current.authority.revision.toString();
      const rows = current.authority.policy.config.roster.map(({ identity, role }) => {
        if (sameSubject(identity, current.caller.identity)) return { identity, role };
        const target = { issuer: identity.issuer, subject: identity.subject };
        const nextRole: MembershipRole = role === 'admin' ? 'member' : 'admin';
        const grants = {
          remove: { target, context: `${revision}.${mac(removeMember, nonce, revision, target).toString('hex')}` },
          setRole: { target, role: nextRole, context: `${revision}.${mac(setMemberRole, nonce, revision, target, nextRole).toString('hex')}` },
        };
        return { identity, role, grants };
      });
      return send(res, 200, membersPage(rows, csrf, roleCsrf));
    },
    async post(req: IncomingMessage, res: ServerResponse, action: MemberAction) {
      const limit = action === setMemberRole ? memberRoleLimit : memberLimit;
      const headers = req.headersDistinct;
      const csrf = headers['x-desk-csrf']?.[0];
      const token = headers.cookie?.length === 1 && sessionFrom(headers.cookie[0]);
      if (!token || !csrf || headers['x-desk-csrf']?.length !== 1 || headers.origin?.length !== 1 ||
          headers.origin[0] !== origin || headers.host?.length !== 1 || headers.host[0] !== host ||
          headers['content-encoding'] !== undefined || headers['content-type']?.length !== 1 ||
          !/^application\/json(?:; charset=utf-8)?$/iu.test(headers['content-type'][0]!) ||
          Number(req.headers['content-length']) > limit) return missing(res);
      const input = await readCommandBody(req, limit, text => parseMemberInput(text, action)) as MemberInput | undefined;
      if (!input || res.destroyed || !req.complete) return missing(res);
      const read = await evidence(token).catch(() => undefined);
      if (!read || !admit(read.session, read.identity)) return missing(res);
      const nonce = handles.get(read.session);
      const [, revision, signature] = memberContext.exec(input.context)!;
      if (!nonce || !timingSafeEqual(mac(action, nonce, revision!, input.target, input.role), Buffer.from(signature!, 'hex'))) return missing(res);
      let checked;
      try {
        checked = await checkAction(token, action, csrf);
      } catch {
        return admit(read.session, read.identity) ? outcome(res, 'unavailable') : missing(res);
      }
      const mutation = checked && authenticator.resolve(checked, action);
      if (!mutation || mutation.authority.binding !== binding || mutation.session !== read.session || res.destroyed) return missing(res);
      const current = admit(mutation.session, read.identity);
      if (!current) return missing(res);
      if (current.authority.revision.toString() !== revision) return outcome(res, 'conflict');
      const { config } = current.authority.policy;
      const { target, role } = input;
      const edit = role === undefined ? { kind: 'remove' as const, target } : { kind: 'set-role' as const, target, role };
      if (sameSubject(current.caller.identity, target) || !authorizeMembershipEdit(config, current.caller, edit).allowed ||
          (role !== undefined && config.roster.some(row => sameSubject(row.identity, target) && row.role === role)))
        return outcome(res, 'blocked');
      let committed: object | undefined;
      try { committed = activate(current, target, role); } catch { /* Staging failed before the switch. */ }
      if (!committed) return outcome(res, 'unavailable');

      const final = await evidence(token).catch(() => undefined);
      const receipt = admit(mutation.session, read.identity);
      if (!receipt || (final && final.session !== mutation.session)) return missing(res);
      if (!final || receipt.token !== committed || final.authority.revision !== receipt.authority.revision ||
          receipt.authority.policy.config.roster.find(row => sameSubject(row.identity, target))?.role !== role)
        return outcome(res, 'unknown');
      return outcome(res, role === undefined ? 'removed' : 'role-changed');
    },
  };
}

function sameIdentity(a: AuthenticatedIdentity, b: AuthenticatedIdentity) {
  return a.tenantId === b.tenantId && a.installationId === b.installationId &&
    a.identity.issuer === b.identity.issuer && a.identity.subject === b.identity.subject;
}

function allowsCommand(binding: BoardRevision, config: AccessConfig, identity: AuthenticatedIdentity,
  { spaceId, operation }: CommandTarget) {
  const caller = { ...identity, teamMember: true };
  const rights = binding.spaces.get(spaceId)?.rights;
  return authorizeSpaceAction(config, caller, { spaceId, action: 'read' }, rights).allowed &&
    authorizeSpaceAction(config, caller, { spaceId, action: operation }, rights).allowed;
}

function prerequisite(batch: BoardReadBatch, id: string) {
  const root = batch.records.get(id);
  if (batch.selectedRootIds.has(id) && root && root.deleted === false && root.id === id &&
    root.channel === batch.space.id && root.rootId === id && root.replyTo === null && root.thread &&
    root.task?.owner) return root;
}

type ReadWitness = { reader: LocalBoardReconciler; observed: LocalBoardRefresh };

function witnessesCurrent(witnesses: ReadonlyMap<string, ReadWitness> | undefined) {
  if (witnesses) for (const { reader, observed } of witnesses.values()) if (!reader.isCurrent(observed)) return false;
  return true;
}

type ReadCaller = AuthenticatedIdentity & { teamMember: true };

function allowsRead(config: AccessConfig, binding: BoardRevision, caller: ReadCaller, id: string) {
  return authorizeSpaceAction(config, caller, { spaceId: id, action: 'read' }, binding.spaces.get(id)?.rights).allowed;
}

function readableSpaces(config: AccessConfig, binding: BoardRevision, caller: ReadCaller, admitted?: (id: string) => boolean) {
  const spaces: ApprovedBoardSpace[] = [];
  for (const { id } of config.spaces) {
    const space = binding.spaces.get(id);
    if (space && allowsRead(config, binding, caller, id) && (!admitted || admitted(id)))
      spaces.push({ id, title: space.title });
  }
  return spaces;
}

function refreshSpace(reader: LocalBoardReconciler, root?: string, selectedDocument = false) {
  return reader.refresh(root, undefined, selectedDocument)
    .catch((): LocalBoardRefresh => ({ kind: 'error', error: new BoardReadError('unavailable') }));
}

function detailDependencies(needs: readonly string[], selected: BoardReadBatch,
  observations: ReadonlyMap<string, ReadWitness>, includeSiblings: boolean): DetailDependency[] {
  if (!needs.length) return [];
  const matches = new Map<string, DetailDependency | null>();
  function match(batch: BoardReadBatch, id: string, include: boolean) {
    if (!batch.selectedRootIds.has(id)) return;
    // Even an admitted tombstone can veto a conflicting association in another space.
    if (matches.has(id)) {
      matches.set(id, null);
      return;
    }
    const root = prerequisite(batch, id);
    matches.set(id, include && root?.task ? { spaceId: batch.space.id, rootId: id, title: root.text, state: root.task.state } : null);
  }
  const ids = new Set(needs);
  for (const id of ids) match(selected, id, true);
  for (const [space, { observed }] of observations) {
    if (space === selected.space.id || observed.kind !== 'ready') continue;
    for (const id of ids) match(observed.batch, id, includeSiblings);
  }
  const rows: DetailDependency[] = [];
  for (const id of needs) {
    const row = matches.get(id);
    if (row) rows.push(row);
  }
  return rows;
}

function fileTarget(url: string) {
  const [path, query, extra] = url.split('?');
  const route = filePath.exec(path!);
  if (!route || query === undefined || extra !== undefined) return undefined;
  const encoded = route[1]!, rootId = route[2]!, messageId = route[3]!, attachmentId = route[4]!;
  if (!localAttachmentId.test(attachmentId)) return undefined;
  const parameters = /^(version|generation)=([^&]+)&(version|generation)=([^&]+)(?![^])/u.exec(query);
  if (!parameters || parameters[1] === parameters[3]) return undefined;
  const [version, generation] = parameters[1] === 'version' ? [parameters[2]!, parameters[4]!] : [parameters[4]!, parameters[2]!];
  if (!positiveIndex.test(version) || !generationPattern.test(generation) ||
      ![rootId, messageId, version].every((id) => Number.isSafeInteger(Number(id)))) return undefined;
  try {
    const spaceId = decodeURIComponent(encoded);
    if (channelPath.test(spaceId) && encodeURIComponent(spaceId) === encoded)
      return { spaceId, rootId, messageId, attachmentId, version: Number(version), generation };
  } catch { /* Noncanonical or malformed encoding. */ }
}

type FileTarget = NonNullable<ReturnType<typeof fileTarget>>;

function fileAssociation(batch: BoardReadBatch, source: object, target: FileTarget) {
  const { spaceId, rootId, messageId, attachmentId, version } = target;
  if (batch.source !== source || batch.space.id !== spaceId || !batch.selectedRootIds.has(rootId)) return undefined;
  const root = batch.records.get(rootId);
  const message = batch.records.get(messageId);
  if (!root || root.deleted || !root.task || root.channel !== spaceId || root.rootId !== rootId ||
      !message || message.deleted || message.rootId !== rootId || message.channel !== spaceId ||
      message.thread !== root.thread || message.version !== version) return undefined;
  const file = message.attachments.find(({ id }) => id === attachmentId);
  if (file) return { rootVersion: root.version, thread: root.thread, attachments: message.attachments, file };
}

function detailFiles(batch: BoardReadBatch, rootId: string, generation: string): DetailFiles {
  const files = new Map<string, DetailFiles extends ReadonlyMap<string, infer V> ? V : never>();
  const base = `/spaces/${encodeURIComponent(batch.space.id)}/requests/${rootId}`;
  for (const record of batch.records.values()) {
    if (record.deleted || record.rootId !== rootId || !record.attachments.length) continue;
    files.set(record.id, record.attachments.map(({ id, name, size }) => ({
      name, size, href: size >= 1 && size <= deliveryLimit
        ? `${base}/messages/${record.id}/attachments/${encodeURIComponent(id)}?version=${record.version}&generation=${generation}`
        : undefined,
    })));
  }
  return files;
}

class DeliveryStop extends Error {
  constructor(readonly reason: 'missing' | 'unavailable' | 'closed') { super(reason); }
}

/** Owns one private bounded buffer and every unsettled body operation through HTTP completion. */
class DeliveryBody {
  readonly abort = new AbortController();
  #body: ReadableStream<Uint8Array> | null = null;
  #reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  #cancelling: Promise<void> | undefined;

  stop() {
    this.abort.abort();
    this.#cancel();
  }

  #cancel() {
    if (!this.#cancelling && this.#body) {
      this.#cancelling = (this.#reader ? this.#reader.cancel() : this.#body.cancel()).catch(() => {});
    }
  }

  async buffer(source: LocalBoardDownloadSource, file: BoardAttachment, acquire: LocalAcquisition, current: () => boolean) {
    let complete = false;
    try {
      const response = await acquire(async () => {
        if (!current()) throw new DeliveryStop('unavailable');
        const response = await source.download(file.id, { signal: this.abort.signal });
        this.#body = response.body; // Own even a late response rejected by the post-read guard.
        if (this.abort.signal.aborted) this.#cancel();
        return response;
      });
      const { headers } = response;
      const length = headers.get('content-length');
      const encoding = headers.get('content-encoding');
      if (response.status !== 200 || response.redirected || headers.has('location') ||
          (encoding !== null && encoding !== 'identity') || headers.get('content-type') !== file.type ||
          (length !== null && length !== String(file.size)) || !this.#body) throw new Error('Invalid local file response');
      const reader = this.#reader = this.#body.getReader();
      const bytes = Buffer.allocUnsafe(file.size);
      let offset = 0;
      for (;;) {
        const { value, done } = await acquire(() => reader.read());
        if (done) break;
        if (value.byteLength === 0 || value.byteLength > bytes.length - offset) throw new Error('Invalid local file chunk');
        bytes.set(value, offset);
        offset += value.byteLength;
      }
      if (offset !== bytes.length) throw new Error('Invalid local file length');
      complete = true;
      return bytes;
    } finally {
      if (!complete) {
        this.stop();
        await this.#cancelling;
      }
      this.#reader?.releaseLock();
      this.#reader = undefined;
      this.#body = null;
    }
  }
}

function sendFile(res: ServerResponse, bytes: Buffer, { name }: BoardAttachment) {
  const filename = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  res.writeHead(200, {
    'Cache-Control': 'private, no-store',
    'Content-Security-Policy': "sandbox; default-src 'none'",
    'Content-Type': 'application/octet-stream',
    'Content-Length': bytes.length,
    'Content-Disposition': `attachment; filename="download"; filename*=UTF-8''${filename}`,
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(bytes);
}

const sessionBindings = new WeakMap<DeskLocalBoard, object>();

export type DeskRequestHandler = (req: IncomingMessage, res: ServerResponse) => void | Promise<unknown>;

/** HTTP composition; inert without the registered read policy and optional local command owner. */
export function createDeskReadHandler(options?: DeskReadOptions, isServing?: () => boolean): DeskRequestHandler {
  if (options === undefined) return (req, res) => req.url !== '/entry' ? send(res, 404, statusPage('missing')) :
    req.method !== 'GET' ? send(res, 405, statusPage('method')) : send(res, 503, entryStatusPage('unavailable'));
  const { auth, board, isCurrentTeamMember: teamEligibility, observationNow = Date.now,
    readNow = () => performance.now() } = options;
  const currentAuthority = () => board[currentReadAuthority](options.currentAuthority);
  function isCurrentTeamMember(identity: SubjectId): boolean {
    const result: unknown = teamEligibility(identity);
    if (typeof result === 'boolean') return result;
    // An accidentally async supplier cannot authorize this check. Consume only native Promise rejections.
    if (types.isPromise(result)) void Promise.prototype.then.call(result, undefined, () => undefined);
    return false;
  }
  const members = board[bindMembersHandler](options.members, options.settings, options.currentAuthority, isCurrentTeamMember);
  const signIn = options.signIn === undefined ? undefined : board[bindSignInHandler](options.signIn, auth);
  const sessionBinding = {};
  if (options.selfSession || sessionBindings.has(board)) sessionBindings.set(board, sessionBinding);
  const selfSession = options.selfSession && bindSelfSession(options.selfSession, auth,
    () => sessionBindings.get(board) === sessionBinding && (isServing === undefined || isServing()));
  const commands = options.commands && { ...options.commands };
  const { settings, settingsFor } = board[bindSettingsHandler](options.settings, currentAuthority);
  const { writerFor, ownerFor } = board[bindCommandHandler](commands, auth, isCurrentTeamMember);
  const ownerIds = new WeakMap<LocalRequestPreparation, string>();
  const contextKey = randomBytes(32);
  const policyIds = new WeakMap<DeskBoardPolicy, number>();
  let nextPolicyId = 0;

  function homeContext(token: string, policy: DeskBoardPolicy) {
    let id = policyIds.get(policy);
    if (id === undefined) policyIds.set(policy, id = ++nextPolicyId);
    // Policy identifies this installation, registered source and Board revision.
    return createHmac('sha256', contextKey).update(String(id)).update('\0').update(token).digest('hex');
  }

  function commandContext(token: string, owner: LocalRequestPreparation, path: string) {
    let id = ownerIds.get(owner);
    if (id === undefined) ownerIds.set(owner, id = randomUUID());
    return createHmac('sha256', contextKey).update(id).update('\0').update(token).update('\0').update(path).digest('hex');
  }
  const reconcilers = new WeakMap<DeskBoardPolicy, Map<string, LocalBoardReconciler>>();

  function readerFor(authority: DeskBoardPolicy, source: LocalBoardEventSource, space: ApprovedBoardSpace) {
    let readers = reconcilers.get(authority);
    if (!readers) reconcilers.set(authority, readers = new Map());
    let reader = readers.get(space.id);
    if (!reader) readers.set(space.id, reader = reconcileLocalBoard(source, space, { now: readNow }));
    return reader;
  }
  function accessSettings(publication: object, config: AccessConfig, viewer: AuthenticatedIdentity, id: string, admin = false) {
    const snapshot = settingsFor(publication, config);
    if (!snapshot || !settings || !isCurrentTeamMember(viewer.identity) ||
        viewer.identity.issuer !== settings.binding.auth.issuer) return false;
    const { identity } = viewer;
    const now = settings.now();
    const matches = (proof: SpaceSettingsAuthoritySnapshot['eligibility'][number] |
      SpaceSettingsAuthoritySnapshot['rights'][number]) =>
      proof.binding === settings.binding && proof.identity.issuer === identity.issuer &&
      proof.identity.subject === identity.subject;
    const live = ({ validFrom, expiresAt }: { validFrom: number; expiresAt: number }) =>
      Number.isFinite(now) && Number.isFinite(validFrom) && Number.isFinite(expiresAt) && validFrom <= now && now < expiresAt;
    const eligible = only(snapshot.eligibility, matches);
    const rights = only(snapshot.rights, (proof) => proof.spaceId === id && proof.principal === settings.binding.principal && matches(proof));
    return eligible?.eligible === true && live(eligible) && rights !== undefined && live(rights) &&
      (!admin || isAdmin(config, identity)) &&
      authorizeSpaceAction(config, { ...viewer, teamMember: true }, { spaceId: id, action: 'read' }, rights).allowed;
  }

  // This workspace edits Desk policy, not Board grants. Independently witness the actor's
  // actual Board visibility before showing an existing space or changing its audience.
  const membershipSpaces: MembershipSpaceReader = async (opening, selected, current) => {
    const unavailable = { access: () => false, check: (): 503 => 503 };
    const missing = { access: () => false, check: (): 404 => 404 };
    const registered = board[readAuthority](opening.token);
    if (!registered || !current()) return missing;
    const { authority: { policy }, binding } = registered;
    const { caller, config } = opening;
    const eligible = (id: string) => allowsRead(config, binding, caller, id) &&
      (!settings || accessSettings(opening.token, config, caller, id, true));
    const candidates = config.spaces.filter(({ id }) => (selected === undefined || selected === id) && eligible(id));
    if (selected !== undefined && !candidates.length) return missing;
    const evidence = new Map<string, ReadWitness>();
    const allowed = new Set<string>();
    for (const { id } of candidates) {
      if (!eligible(id) || !current()) return missing;
      const reader = readerFor(policy, binding.source, { id, title: binding.spaces.get(id)!.title });
      const observed = await refreshSpace(reader);
      evidence.set(id, { reader, observed });
      if (!reader.isCurrent(observed)) return unavailable;
      if (observed.kind === 'error' && observed.error.kind === 'not-visible') continue;
      if (observed.kind === 'ready' && observed.batch.source === binding.source && observed.batch.space.id === id) {
        allowed.add(id);
      } else return unavailable;
    }
    return { access: id => allowed.has(id), check() {
      if (candidates.some(({ id }) => !eligible(id))) return 404;
      if (selected === undefined && config.spaces.some(({ id }) => !evidence.has(id) && eligible(id))) return 503;
      if (!witnessesCurrent(evidence)) return 503;
      return selected !== undefined && !allowed.has(selected) ? 404 : 200;
    }, receipt(now) {
      if (selected === undefined) return 200;
      const latest = board[readAuthority](now.token);
      if (!latest || !allowsRead(now.config, latest.binding, now.caller, selected) ||
          (settings && !accessSettings(now.token, now.config, now.caller, selected, true))) return 404;
      return latest.binding === binding && witnessesCurrent(evidence) ? 200 : 503;
    } };
  };

  function isAdmin(config: AccessConfig, identity: SubjectId) {
    return config.roster.find((entry) => entry.identity.issuer === identity.issuer &&
      entry.identity.subject === identity.subject)?.role === 'admin';
  }

  async function readSettings(token: string, id: string): Promise<SettingsRead | undefined> {
    if (!settings) return;
    const context = await settings.store.authenticateConfigRead(token);
    if (!context) return;
    const result = await settings.store.readSpaceSettings(context, id);
    if (result.kind !== 'present' && result.kind !== 'absent') return;
    const { auth: realm, resource, incarnation } = settings.binding;
    const { scope, observation } = result;
    if (scope.tenantId !== realm.tenantId || scope.installationId !== realm.installationId || scope.boardId !== realm.boardId ||
        scope.issuer !== realm.issuer || scope.audience !== realm.audience || scope.resource !== resource ||
        scope.incarnation !== incarnation || (result.kind === 'present' && result.value.spaceId !== id)) return;
    return { context, observation, ...(result.kind === 'present' && { value: result.value }) };
  }

  const currentSettings = ({ context, observation }: SettingsRead) => !!settings?.store.isCurrent(context, observation);

  async function readEnvironment(res: ServerResponse, id: string, token: string | undefined) {
    const missing = () => send(res, 404, statusPage('missing'));
    const retry = () => send(res, 503, statusPage('unavailable'));
    if (token === undefined) return missing();
    const opening = await auth.authenticate(token);
    if (!opening) return missing();

    function admission(current: AuthenticatedIdentity | undefined) {
      if (!current || !sameIdentity(opening!, current) || !isCurrentTeamMember(current.identity)) return;
      const publication = currentAuthority();
      const registered = publication && board[readAuthority](publication);
      const writer = publication && writerFor(publication);
      if (!publication || !registered || !writer) return;
      const { authority: { policy }, binding } = registered;
      const { config } = policy;
      const space = binding.spaces.get(id);
      const viewer = { ...current, teamMember: true };
      if (!space || !isAdmin(config, current.identity) || !authorizeInstallationRead(config, viewer).allowed ||
          !authorizeSpaceAction(config, viewer, { spaceId: id, action: 'read' }, space.rights).allowed ||
          (settings && !accessSettings(publication, config, current, id))) return;
      return { publication, policy, binding, writer, space: { id, title: space.title } };
    }

    const admitted = admission(opening);
    if (!admitted) return missing();
    const { publication, policy, binding, writer, space } = admitted;
    const reader = readerFor(policy, binding.source, space);
    let witness: LocalBoardRefresh;
    let verified: AuthenticatedIdentity | undefined;
    function lookupFailed() {
      // The opening identity can veto disclosure, never permit it after a failed lookup.
      const current = admission(opening);
      if (!current || (current.publication === publication && witness.kind === 'error' &&
          witness.error.kind === 'not-visible' && reader.isCurrent(witness))) return missing();
      return retry();
    }
    do {
      witness = await reader.refresh().catch((): LocalBoardRefresh => ({
        kind: 'error', error: new BoardReadError('unavailable'),
      }));
      try { verified = await auth.authenticate(token); } catch { return lookupFailed(); }
      const active = admission(verified);
      if (!active) return missing();
      if (active.publication !== publication) return retry();
    } while (witness.kind === 'retry');
    if (!reader.isCurrent(witness)) return retry();
    if (witness.kind === 'error' && witness.error.kind === 'not-visible') return missing();
    if (witness.kind !== 'ready' || witness.batch.source !== binding.source || witness.batch.space.id !== id) return retry();
    const readAt = observationNow();

    let reported: EnvironmentWriter | undefined;
    try { reported = observeWriter(await writer.me(), id); } catch { /* The writer report alone is unconfirmed. */ }
    const checkedAt = observationNow();
    const name = settings ? await readSettings(token, id).catch(() => undefined) : undefined;
    // The original opaque cookie is the last asynchronous authority check.
    try { verified = await auth.authenticate(token); } catch { return lookupFailed(); }
    const active = admission(verified);
    if (!active || active.writer !== writer) return missing();
    if (active.publication !== publication || !reader.isCurrent(witness) ||
        (settings && (!name || !currentSettings(name)))) return retry();
    return send(res, 200, environmentPage({
      id, title: settings ? name?.value?.displayName ?? id : space.title,
    }, readAt, checkedAt, reported));
  }

  async function rename(req: IncomingMessage, res: ServerResponse, id: string, registration: NonNullable<typeof settings>) {
    const missing = () => { if (!res.destroyed) send(res, 404, statusPage('missing')); };
    const headers = req.headersDistinct;
    const csrf = headers['x-desk-csrf']?.[0];
    const token = sessionFrom(req.headers.cookie);
    if (!token || !csrf || headers.cookie?.length !== 1 || headers['x-desk-csrf']?.length !== 1 ||
        headers.origin?.length !== 1 || req.headers.origin !== registration.origin || headers.host?.length !== 1 ||
        req.headers.host !== new URL(registration.origin).host || headers['content-encoding'] !== undefined ||
        headers['content-type']?.length !== 1 || !/^application\/json(?:; charset=utf-8)?$/iu.test(req.headers['content-type'] ?? ''))
      return missing();
    const opening = await auth.authenticate(token);
    const admission = (viewer: AuthenticatedIdentity | undefined) => {
      const publication = currentAuthority();
      const registered = publication && board[readAuthority](publication);
      if (!publication || !registered || !opening || !viewer || !sameIdentity(opening, viewer)) return;
      const { authority: { policy }, binding } = registered;
      if (!accessSettings(publication, policy.config, viewer, id, true) ||
          !authorizeSpaceAction(policy.config, { ...viewer, teamMember: true }, { spaceId: id, action: 'read' },
            binding.spaces.get(id)?.rights).allowed) return;
      return { publication, policy, binding };
    };
    const admitted = admission(opening);
    if (!admitted) return missing();
    if (res.destroyed) return;
    const { publication, policy, binding } = admitted;
    const length = req.headers['content-length'];
    const input = renameInput(length !== undefined && Number(length) > renameLimit
      ? undefined : await readCommandBody(req, renameLimit, parseRenameJson));
    if (res.destroyed) return;
    const mutation = await registration.store.authenticateConfigMutation(token, configure, csrf);
    if (!mutation) return missing();
    const beforeRead = admission(await auth.authenticate(token));
    if (!beforeRead) return missing();
    if (beforeRead.publication !== publication) return renameResponse(res, 'unavailable');
    if (!input) return renameResponse(res, 'invalid');
    const reader = readerFor(policy, binding.source, { id, title: binding.spaces.get(id)!.title });
    const boardFence = (active: ReturnType<typeof admission>, witness: LocalBoardRefresh) => {
      if (!active) return 'missing';
      if (active.publication !== publication || !reader.isCurrent(witness)) return 'unavailable';
      if (witness.kind === 'error' && witness.error.kind === 'not-visible') return 'missing';
      return witness.kind === 'ready' && witness.batch.source === binding.source && witness.batch.space.id === id
        ? 'ready' : 'unavailable';
    };
    let possibleEffect = false;
    try {
      let witness = await reader.refresh();
      while (witness.kind === 'retry' && !res.destroyed) {
        const active = admission(await auth.authenticate(token));
        if (!active) return missing();
        if (active.publication !== publication) return renameResponse(res, 'unavailable');
        if (res.destroyed) return;
        witness = await reader.refresh();
      }
      if (res.destroyed) return;
      const observed = witness.kind === 'ready' ? await readSettings(token, id) : undefined;
      const state = boardFence(admission(await auth.authenticate(token)), witness);
      if (state === 'missing') return missing();
      if (state !== 'ready' || !observed || !currentSettings(observed)) return renameResponse(res, 'unavailable');
      const row = observed.value;
      if (!row || row.settingsId !== input.settingsId || row.revision !== input.revision) return renameResponse(res, 'conflict');
      if (res.destroyed) return;
      const { settingsId, revision, displayName } = input;
      const intended = { schemaVersion: row.schemaVersion, displayName, template: row.template };
      possibleEffect = true;
      const result = await registration.store.editSpaceSettings(mutation, id, { settingsId, revision }, intended);
      possibleEffect = result.kind !== 'conflict' && result.kind !== 'denied' &&
        result.kind !== 'incompatible' && result.kind !== 'unavailable';
      const receipt = result.kind === 'edited' ? await readSettings(token, id) : undefined;
      const final = boardFence(admission(await auth.authenticate(token)), witness);
      if (final === 'missing') return missing();
      if (!possibleEffect) return renameResponse(res, final === 'ready' && result.kind === 'conflict' ? 'conflict' : 'unavailable');
      if (result.kind === 'edited' && final === 'ready' && receipt?.value && currentSettings(receipt) &&
          isDeepStrictEqual(receipt.value, { ...intended, ...result.ref, spaceId: id })) return renameResponse(res, 'saved');
      return renameResponse(res, 'unknown');
    } catch {
      try { if (!admission(await auth.authenticate(token))) return missing(); }
      catch { /* A failed final lookup cannot authorize a receipt. */ }
      return renameResponse(res, possibleEffect ? 'unknown' : 'unavailable');
    }
  }

  async function command(req: IncomingMessage, res: ServerResponse, path: string, target: CommandTarget,
    { auth: commandAuth, origin, observePhase, observeOwnership, stageFileResult }: CommandRegistration) {
    const session = sessionFrom(req.headers.cookie);
    const csrf = req.headersDistinct['x-desk-csrf']?.[0];
    const publication = currentAuthority();
    const registered = publication && board[readAuthority](publication);
    const owner = publication && ownerFor(publication);
    const type = req.headers['content-type'] ?? '';
    const framed = type === 'application/octet-stream';
    if (!session || !csrf || req.headersDistinct['x-desk-csrf']?.length !== 1 || !publication || !registered || !owner ||
        req.headersDistinct.origin?.length !== 1 || req.headers.origin !== origin ||
        req.headers.host !== new URL(origin).host || req.headers['content-encoding'] !== undefined ||
        req.headersDistinct['content-type']?.length !== 1 ||
        (!framed && !/^application\/json(?:; charset=utf-8)?$/i.test(type))) {
      if (framed) res.shouldKeepAlive = false;
      return commandError(res, 404);
    }
    const { authority: { policy }, binding, source } = registered;
    const current = () => owner.active && currentAuthority() === publication && ownerFor(publication) === owner;
    const routed = owner.beginRoute(framed, observeOwnership?.());
    if (!routed) return commandError(res, 404);
    const transport = new CommandTransport(req, res, routed.signal, () => routed.stop(), framed);
    let joinDelivery = framed;
    try {
      await run();
    } catch {
      if (!res.destroyed && !res.headersSent) commandError(res, current() ? 503 : 404);
    } finally {
      if (joinDelivery) await transport.joinedDelivery();
      transport.dispose();
      routed.dispose();
    }

    async function run() {
    const context = commandContext(session!, owner!, path);
    let parsed: CommandInput | undefined;
    let opening: AuthenticatedIdentity | undefined;
    if (framed) {
      const reauthenticate = () => commandAuth.authenticateMutation(session, target.operation, csrf);
      const allowed = (caller: AuthenticatedIdentity) => isCurrentTeamMember(caller.identity) &&
        allowsCommand(binding, policy.config, caller, target);
      const failIngress = (denied: boolean) => {
        if (!req.readableEnded) res.shouldKeepAlive = false;
        commandError(res, denied ? 404 : 503);
      };
      try { opening = await reauthenticate(); }
      catch { return failIngress(!current()); }
      if (!opening || !current() || !allowed(opening)) return failIngress(true);
      if (!transport.ingressCurrent() || !routed!.takeLane()) return failIngress(false);
      let denied = false;
      const checkOriginal = async () => {
        let caller: AuthenticatedIdentity | undefined;
        let failed = false;
        try { caller = await reauthenticate(); } catch { failed = true; }
        denied ||= !current() || !allowed(opening!) || (!failed && !caller) ||
          (caller !== undefined && (!sameIdentity(caller, opening!) || !allowed(caller)));
        return !denied && !failed && transport.ingressCurrent();
      };
      let frame: Frame | undefined;
      try {
        frame = await readCommandFrame(req, transport, target.operation, async (header, size) => {
          if (header.context !== context) { denied = true; return false; }
          return await checkOriginal() && (header.input.phase !== 'prepare' || routed!.reserve(size));
        }, (size) => routed!.observe('allocated', size));
      } catch { /* Incomplete native ingress. */ }
      if (!frame) {
        await checkOriginal();
        return failIngress(denied);
      }
      if (!await checkOriginal()) return failIngress(denied);
      let offset = 0;
      const selection = frame.files.map((file) => {
        const data = frame!.payload.subarray(offset, offset + file.size);
        offset += file.size;
        return { ...file, data };
      });
      const captured = routed!.capture(selection);
      selection.length = 0;
      parsed = frame.parsed;
      frame = undefined;
      if (!captured || routed!.signal.aborted) return failIngress(false);
    } else {
      const length = req.headers['content-length'];
      if (length !== undefined && Number(length) > commandIngressLimit) return commandError(res, 404);
      parsed = commandInput(await readCommandBody(req), target.operation);
      // The request can abort before ServerResponse observes the socket close.
      if (req.socket.destroyed || (req.destroyed && !req.complete)) return;
      if (!parsed || parsed.context !== context || !current()) return commandError(res, 404);
    }
    if (res.destroyed) return;
    if (routed!.signal.aborted) return commandError(res, current() ? 503 : 404);
    observePhase?.(parsed.input.phase, parsed.flight, 'submissionId' in parsed.input ? parsed.input.submissionId : undefined);

    let admitted: AuthenticatedIdentity | undefined;
    type Witness = { reader: LocalBoardReconciler; observed: LocalBoardRefresh };
    const witnesses = new Map<string, Witness>();
    let negative = false;
    let canceledNeed: Witness | undefined;
    const { spaceId, operation } = target;
    const rootId = target.operation === 'reply' ? target.rootId : null;
    const readable = (caller: AuthenticatedIdentity, id: string) =>
      authorizeSpaceAction(policy.config, { ...caller, teamMember: true },
        { spaceId: id, action: 'read' }, binding.spaces.get(id)?.rights).allowed;
    const witnessState = (caller: AuthenticatedIdentity) => {
      let ready = witnesses.size !== 0;
      for (const [id, { reader, observed }] of witnesses) {
        if (!readable(caller, id)) return 'denied';
        ready &&= observed.kind === 'ready' && reader.isCurrent(observed);
      }
      return ready && !negative ? 'ready' : 'indeterminate';
    };
    const candidate = await owner!.routePhase({ session: session!, csrf: csrf! }, target, parsed.input, current, async (acquire, caller, needs, bindNeed) => {
      admitted = caller;
      const refresh = async (id: string, root?: string) => {
        const reader = readerFor(policy, source, { id, title: binding.spaces.get(id)!.title });
        let observed: LocalBoardRefresh;
        const authorized = <T>(read: () => T) => acquire(() => {
          if (!readable(caller, id)) throw new BoardReadError('not-visible');
          return read();
        });
        do {
          observed = await reader.refresh(root, root === undefined ? authorized : acquire);
          if (root === undefined) await authorized(() => undefined);
        } while (observed.kind === 'retry');
        const witness = { reader, observed };
        witnesses.set(id, witness);
        return witness;
      };
      if (rootId !== null) {
        const { reader, observed } = await refresh(spaceId, rootId);
        if (!reader.isCurrent(observed)) return 'indeterminate';
        negative = observed.kind === 'missing' || (observed.kind === 'error' && (observed.error.kind === 'not-visible' ||
          (observed.error instanceof LocalBoardDetailDenied && observed.error.rootId === rootId)));
        if (observed.kind !== 'ready') return 'indeterminate';
        const { batch } = observed;
        const root = batch.records.get(rootId);
        negative = batch.source !== source || batch.space.id !== spaceId || !root || root.deleted !== false ||
          root.channel !== spaceId || root.rootId !== rootId || !root.task;
        return negative ? 'indeterminate' : 'ready';
      }
      const remaining = new Set(needs);
      const relevant = new Set([spaceId]);
      let incomplete = false;
      const spaces = [spaceId, ...policy.config.spaces.map(({ id }) => id)
        .filter((id) => id !== spaceId && binding.spaces.has(id) && readable(caller, id))];
      for (const id of spaces) {
        if (id !== spaceId && remaining.size === 0) break;
        const witness = await refresh(id);
        const { reader, observed } = witness;
        if (reader.isCurrent(observed) && observed.kind === 'error' && observed.error.kind === 'not-visible') {
          if (id === spaceId) { negative = true; return 'indeterminate'; }
          continue;
        }
        if (observed.kind !== 'ready' || !reader.isCurrent(observed) || observed.batch.source !== source ||
          observed.batch.space.id !== id) {
          incomplete = true;
          continue;
        }
        for (const need of remaining) {
          const root = prerequisite(observed.batch, need);
          if (!root) continue;
          if (root.task?.state === 'canceled') {
            canceledNeed = witness;
            return 'indeterminate';
          }
          bindNeed(need, { spaceId: id, thread: root.thread });
          relevant.add(id);
          remaining.delete(need);
        }
      }
      if (remaining.size !== 0) {
        negative = !incomplete;
        return 'indeterminate';
      }
      for (const id of witnesses.keys()) if (!relevant.has(id)) witnesses.delete(id);
      return witnessState(caller);
    }, witnessState, routed);

    if (res.destroyed) return;
    const wire = 'result' in candidate ? commandWire({
      version: 1, path, operation, spaceId, rootId, phase: parsed.input.phase, flight: parsed.flight, context,
      submissionId: 'submissionId' in candidate.result ? candidate.result.submissionId : null,
      result: { kind: candidate.result.kind, ...(candidate.result.kind === 'confirmed' && { id: candidate.result.id }),
        ...(candidate.result.fileEffects && { messageState: candidate.result.messageState, fileEffects: candidate.result.fileEffects }) },
    }) : undefined;
    const fileResult = 'result' in candidate && !!candidate.result.fileEffects;
    joinDelivery ||= fileResult;
    const stage = fileResult && wire !== undefined && stageFileResult && !routed!.signal.aborted
      ? await stageFileResult(res, commandHeaders(wire), wire) : undefined;
    const writer = 'result' in candidate && candidate.closeWriter ? await candidate.closeWriter() : !fileResult;
    let final: AuthenticatedIdentity | undefined;
    let failed = false;
    try { final = await commandAuth.authenticateMutation(session, operation, csrf); }
    catch { failed = true; }
    if (res.destroyed) return;
    const caller = final ?? admitted;
    const visibility = caller && witnessState(caller);
    if (!current() || (!failed && !final) || (final && admitted && !sameIdentity(final, admitted)) ||
        ('kind' in candidate && candidate.kind === 'denied') || visibility === 'denied' ||
        (canceledNeed && canceledNeed.reader.isCurrent(canceledNeed.observed)) ||
        (negative && Array.from(witnesses.values()).every(({ reader, observed }) => reader.isCurrent(observed))) ||
        (caller && (!isCurrentTeamMember(caller.identity) || !allowsCommand(binding, policy.config, caller, target))))
      return commandError(res, 404);
    if (!failed && final) {
      if (!routed!.signal.aborted && writer && visibility === 'ready' && 'result' in candidate &&
        candidate.isCurrent() && wire !== undefined && Buffer.byteLength(wire) <= 256 * 1024) {
        if (stage) return stage();
        return sendCommand(res, 200, wire);
      }
      for (const { reader, observed } of witnesses.values())
        if (reader.isCurrentThrottle(observed)) return commandError(res, 429);
    }
    return commandError(res, 503);
    }
  }

  async function download(req: IncomingMessage, res: ServerResponse, target: FileTarget) {
    const token = sessionFrom(req.headers.cookie);
    const owner = new DeliveryBody();
    const finished = Promise.withResolvers<void>();
    let reserved = false;
    let closed = false;
    function close() {
      closed = true;
      owner.stop();
      finished.resolve();
    }
    function writeFailed() {
      owner.stop();
      res.destroy();
    }
    res.once('close', close);
    res.once('error', writeFailed);
    res.once('finish', finished.resolve);
    const disconnected = () => closed || res.destroyed || !!req.socket.destroyed;
    let publication: object | undefined;
    let initial: AuthenticatedIdentity | undefined;
    let registered: ReturnType<DeskLocalBoard[typeof readAuthority]>;
    let denied = false;
    const { spaceId, rootId, generation } = target;

    async function identityOutcome() {
      try { return { identity: token === undefined ? undefined : await auth.authenticate(token), failed: false } as const; }
      catch { return { failed: true } as const; }
    }

    function check(outcome: Awaited<ReturnType<typeof identityOutcome>>): 'allowed' | 'missing' | 'unavailable' {
      if (denied || (publication !== undefined && board.deliveryGeneration(publication) !== generation) ||
          (!outcome.failed && !outcome.identity)) return 'missing';
      if (initial && outcome.failed) {
        try { if (!isCurrentTeamMember(initial.identity)) return 'missing'; }
        catch { /* Still check for a known publication denial. */ }
      }
      try {
        const selected = currentAuthority();
        if (!selected || (publication !== undefined && selected !== publication) ||
            board.deliveryGeneration(selected) !== generation) return 'missing';
        const current = registered ?? board[readAuthority](selected);
        if (!current) return 'missing';
        if (outcome.failed) return 'unavailable';
        const identity = outcome.identity!;
        if ((initial && (identity.tenantId !== initial.tenantId || identity.installationId !== initial.installationId ||
            identity.identity.issuer !== initial.identity.issuer || identity.identity.subject !== initial.identity.subject)) ||
            !isCurrentTeamMember(identity.identity) || !authorizeSpaceAction(current.authority.policy.config,
              { ...identity, teamMember: true }, { spaceId, action: 'read' }, current.binding.spaces.get(spaceId)?.rights).allowed)
          return 'missing';
        publication = selected;
        registered = current;
        initial ??= identity;
        return 'allowed';
      } catch { return 'unavailable'; }
    }

    function requireAuthority(outcome: Awaited<ReturnType<typeof identityOutcome>>) {
      if (disconnected()) throw new DeliveryStop('closed');
      const state = check(outcome);
      if (state !== 'allowed') {
        denied ||= state === 'missing';
        throw new DeliveryStop(state);
      }
    }

    async function gate() {
      if (disconnected()) throw new DeliveryStop('closed');
      requireAuthority(await identityOutcome());
    }

    const acquire: LocalAcquisition = async (read) => {
      if (disconnected()) throw new DeliveryStop('closed');
      requireAuthority(await identityOutcome());
      try { return await read(); }
      finally { await gate(); }
    };

    let reader: LocalBoardReconciler | undefined;
    let observed: LocalBoardRefresh | undefined;
    let negative = false;
    let bytes: Buffer | undefined;
    let file: BoardAttachment | undefined;
    try {
      try {
        await gate();
        if (!deliveryReserved) {
          reserved = deliveryReserved = true;
          const { authority, source, binding } = registered!;
          reader = readerFor(authority.policy, source, { id: spaceId, title: binding.spaces.get(spaceId)!.title });
          const reconciler = reader;
          const refresh = async () => {
            const result = await reconciler.refresh(rootId, acquire);
            if (result.kind !== 'retry') return result;
            await gate();
            return reconciler.refresh(rootId, acquire);
          };
          const excludes = (result: LocalBoardRefresh) => result.kind === 'missing' ||
            (result.kind === 'error' && (result.error.kind === 'not-visible' ||
              (result.error instanceof LocalBoardDetailDenied && result.error.rootId === rootId)));
          const opening = observed = await refresh();
          if (reader.isCurrent(opening)) {
            const association = opening.kind === 'ready' ? fileAssociation(opening.batch, source, target) : undefined;
            negative = excludes(opening) || (opening.kind === 'ready' && !association);
            if (association && association.file.size >= 1 && association.file.size <= deliveryLimit) {
              file = association.file;
              observed = undefined;
              try { bytes = await owner.buffer(source, file, acquire, () => reconciler.isCurrent(opening)); }
              catch (error) { if (error instanceof DeliveryStop) throw error; }
              observed = await refresh();
              negative = excludes(observed) || (observed.kind === 'ready' &&
                !isDeepStrictEqual(association, fileAssociation(observed.batch, source, target)));
            }
          }
        }
      } catch (error) {
        if (error instanceof DeliveryStop) denied ||= error.reason === 'missing';
        bytes = undefined;
        observed = undefined;
      }

      if (disconnected()) return;
      const final = await identityOutcome();
      if (disconnected()) return;
      const state = check(final);
      const current = observed !== undefined && reader?.isCurrent(observed);
      if (state === 'missing' || (state === 'allowed' && current && negative)) return send(res, 404, statusPage('missing'));
      if (state === 'allowed' && current && observed?.kind === 'ready' && bytes && file) return sendFile(res, bytes, file);
      if (state === 'allowed' && observed && reader?.isCurrentThrottle(observed)) return send(res, 429, statusPage('throttled'));
      send(res, 503, statusPage('unavailable'));
    } catch {
      // Do not emit a second response on write failure.
      res.destroy();
    } finally {
      if (!res.writableFinished && !res.closed && !closed) await finished.promise;
      owner.stop();
      res.off('close', close);
      res.off('error', writeFailed);
      res.off('finish', finished.resolve);
      if (reserved) deliveryReserved = false;
    }
  }

  function appendRequests(rows: RequestRow[], admitted: LocalBoardReady, display: BoardRevision,
    requestId: string | undefined, creators: Map<RequestRow, SubjectId> | undefined, space: ApprovedBoardSpace,
    showRequeue: boolean) {
    const { batch } = admitted;
    if (batch.source !== display.source || batch.space.id !== space.id) return;
    const { assistants, replyPresentation } = display;
    for (const { request, claimant, currentClaim, result } of projectBoardSpace(batch, requestId)) {
      const assistant = claimant === null ? undefined : assistants?.get(claimant);
      const entries = request.entries.map((entry): TimelineEntry => {
        let kind = entry.kind;
        const role = kind === 'reply' ? replyPresentation?.get(entry.id) : undefined;
        if (role?.spaceId === request.space.id && role.rootId === request.id &&
            role.version === batch.records.get(entry.id)?.version) kind = role.kind;
        // The admitted local message ID is its posting index, including wall-clock ties.
        return { ...entry, kind, sequence: Number(entry.id) };
      });
      const snapshot: RequestSnapshot = {
        ...request, space, entries,
        ...(assistant && { assistant }),
      };
      const root = batch.records.get(request.id);
      const row = { snapshot, claimed: claimant !== null, currentClaim, result,
        requeue: showRequeue ? admitted.requeueNotice(space.id, request.id) : undefined,
        blockedReason: root?.deleted === false ? root.task?.blockedReason : undefined };
      rows.push(row);
      if (creators && batch.source === display.source && root && !root.deleted && root.task &&
          root.rootId === request.id && root.channel === batch.space.id) {
        const creator = creatorOf(display, batch.space.id, request.id, root.version);
        if (creator) creators.set(row, creator);
      }
    }
  }

  async function readEntry(res: ServerResponse, token: string | undefined) {
    const denied = () => send(res, 403, entryStatusPage('denied', undefined, !!members, !!selfSession));
    const retry = () => send(res, 503, entryStatusPage('unavailable'));
    const help = () => send(res, 200, entryStatusPage('help', signIn?.authorizeOrigin));
    if (token === undefined) return help();
    const cookie = token;
    const opening = await auth.authenticate(cookie);
    if (!opening) return help();
    if (!isCurrentTeamMember(opening.identity)) return denied();

    const publication = currentAuthority();
    const registered = board[activeEntryAuthority](publication);
    if (registered === 'retired') return denied();
    if (!publication || !registered) return retry();
    const { authority: { policy }, binding } = registered;
    const { config } = policy;
    const viewer: ReadCaller = { ...opening, teamMember: true };
    if (!authorizeInstallationRead(config, viewer).allowed) return denied();
    if (settings && !settingsFor(publication, config)) return retry();
    let excludedBySettings: string[] | undefined;
    const spaces = readableSpaces(config, binding, viewer, settings && ((id) => {
      if (accessSettings(publication, config, opening, id)) return true;
      (excludedBySettings ??= []).push(id);
      return false;
    }));
    const admin = isAdmin(config, opening.identity);
    const writer = admin ? writerFor(publication) : undefined;
    const witnesses = new Map<string, ReadWitness>();
    const names = new Map<string, SettingsRead>();
    const navigation: ApprovedBoardSpace[] = [];

    function admission(current: AuthenticatedIdentity | undefined) {
      if (!current || !sameIdentity(viewer, current) || !isCurrentTeamMember(current.identity)) return 'denied';
      const active = currentAuthority();
      const live = board[activeEntryAuthority](active);
      if (live === 'retired') return 'denied';
      if (!active || !live) return 'unavailable';
      const latest = live.authority.policy.config;
      const caller: ReadCaller = { ...current, teamMember: true };
      if (!authorizeInstallationRead(latest, caller).allowed ||
          spaces.some(({ id }) => !allowsRead(latest, live.binding, caller, id))) return 'denied';
      if (settings) {
        if (!settingsFor(active, latest)) return 'unavailable';
        if (spaces.some(({ id }) => !accessSettings(active, latest, current, id))) return 'denied';
      }
      if (active !== publication || isAdmin(latest, current.identity) !== admin ||
          (admin && writerFor(active) !== writer)) return 'unavailable';
      // A scheduled settings right can start without changing the publication or any name already read.
      if (excludedBySettings?.some((id) => accessSettings(active, latest, current, id))) return 'unavailable';
      return 'ready';
    }

    const lookupFailed = Symbol();
    const lookup = () => auth.authenticate(cookie).catch((): typeof lookupFailed => lookupFailed);
    function fence(current: AuthenticatedIdentity | undefined | typeof lookupFailed) {
      // Opening identity can establish an independent veto, never permission after lookup failure.
      const state = current === lookupFailed ? admission(opening) === 'denied' ? 'denied' : 'unavailable' : admission(current);
      if (state === 'denied') { denied(); return false; }
      if (state !== 'ready' || !witnessesCurrent(witnesses)) { retry(); return false; }
      for (const name of names.values()) if (!currentSettings(name)) { retry(); return false; }
      return true;
    }

    for (const space of spaces) {
      const reader = readerFor(policy, binding.source, space);
      const observed = await refreshSpace(reader);
      if (!fence(await lookup())) return;
      if (!reader.isCurrent(observed)) return retry();
      if (observed.kind === 'ready') {
        if (observed.batch.source !== binding.source || observed.batch.space.id !== space.id) return retry();
      } else if (!(observed.kind === 'error' && observed.error.kind === 'not-visible')) return retry();
      // A ready sibling cannot change the meaning of a still-current omission.
      witnesses.set(space.id, { reader, observed });
      if (observed.kind !== 'ready') continue;
      let title = space.title;
      if (settings) {
        const name = await readSettings(cookie, space.id).catch(() => undefined);
        if (!fence(await lookup())) return;
        if (!name || !currentSettings(name)) return retry();
        names.set(space.id, name);
        title = name.value?.displayName ?? space.id;
      }
      navigation.push({ id: space.id, title });
    }

    // Authenticate last; publish synchronously in the same continuation as the final fence.
    if (!fence(await lookup())) return;
    const diagnostic = writer !== undefined;
    if (navigation.length === 1 && (!admin || diagnostic)) {
      res.writeHead(303, { ...deskHtmlHeaders, 'Content-Length': '0', Location: entryDestination(navigation[0]!.id, diagnostic) });
      return res.end();
    }
    return send(res, 200, entrySpacesPage(navigation, admin, diagnostic), !!selfSession, !!members);
  }

  async function read(res: ServerResponse, target: Target, token: string | undefined, documentRetry?: DocumentReadRetry) {
    const missing = () => send(res, 404, statusPage('missing'));
    if (token === undefined) return missing();
    const identity = await auth.authenticate(token);
    if (identity === undefined || !isCurrentTeamMember(identity.identity)) return missing();
    const publication = currentAuthority();
    if (publication === undefined) return missing();
    const registered = board[readAuthority](publication);
    if (registered === undefined) return missing();
    const { authority, binding } = registered;
    const { policy } = authority;
    const { config } = policy;
    const viewer: ReadCaller = { ...identity, teamMember: true };
    if (!authorizeInstallationRead(config, viewer).allowed) return missing();
    if (settings && !settingsFor(publication, config)) return missing();
    const allows = (id: string, caller = viewer) => allowsRead(config, binding, caller, id);
    const spaces = readableSpaces(config, binding, viewer);
    const { home, surface, agent } = target;
    const explicitId = target.spaceId ?? home?.spaceId;
    const selected = explicitId === undefined ? undefined : spaces.find(({ id }) => id === explicitId);
    if (explicitId !== undefined && selected === undefined) return missing();
    const editor = 'settings' in target && target.settings;
    if (editor && (!selected || !accessSettings(publication, config, identity, selected.id, true))) return missing();
    // Retain the original roster session handle before the ordinary Home projection and its final auth lookup.
    const homeMember = home && members && members.issuer === identity.identity.issuer && isAdmin(config, identity.identity)
      ? { access: members, read: await members.homeEvidence(token).catch(() => 'unavailable' as const) }
      : undefined;
    const integration = (id: string) => guideFor(authority, binding.id, id, identity.identity, surface, observationNow);
    if (selected && surface && !integration(selected.id)[surface]) return missing();
    const agentRegistration = (principal: SubjectId, grants = authority, source = binding.source) => selected && !home && !surface ?
      only(grants.agents, (grant) => grant.spaceId === selected.id && grant.source === source &&
        grant.revision === grants.policy.boardRevision && grant.principal.issuer === principal.issuer &&
        grant.principal.subject === principal.subject) : undefined;
    const grantsRoute = (principal: SubjectId, grants = authority, source = binding.source) => {
      const registration = agentRegistration(principal, grants, source);
      return agent === 'list' ? registration?.list !== undefined :
        agent === 'guide' ? !!only(registration?.guides, ({ rootId }) => rootId === target.requestId) : true;
    };
    if (agent && !grantsRoute(identity.identity)) return missing();
    let guide: ConnectGuideView | undefined;
    const detailId = agent ? undefined : target.requestId;
    let detailIdentity = identity;

    function lostAgentDisclosure(latest: DeskReadAuthority, nextBinding: BoardRevision) {
      // Compare rights for the original selection on the same Board revision, never successor view data.
      const rootId = target.requestId;
      if (rootId === undefined || (agent && agent !== 'guide') || nextBinding !== binding) return false;
      const former = agentRegistration(viewer.identity);
      if (!former) return false;
      const current = agentRegistration(viewer.identity, latest, nextBinding.source);
      const formerGuide = only(former.guides, (grant) => grant.rootId === rootId);
      if (!agent) {
        return (!!only(former.technical, (grant) => grant.rootId === rootId) &&
          !only(current?.technical, (grant) => grant.rootId === rootId)) ||
          (!!formerGuide && !only(current?.guides, (grant) => grant.rootId === rootId));
      }
      const currentGuide = only(current?.guides, (grant) => grant.rootId === rootId);
      // Standalone route admission checks the mandatory guide separately.
      if (!currentGuide) return false;
      const actor = formerGuide?.firstMessage?.actor;
      if (actor === undefined) return false;
      const incidents = assistantGrant(former, actor);
      return incidents !== undefined && (currentGuide.firstMessage?.actor !== actor ||
        assistantGrant(current, actor)?.target.fullScope !== incidents.target.fullScope);
    }

    function detailAdmission(current: AuthenticatedIdentity | undefined, command?: CommandTarget) {
      const active = currentAuthority();
      const live = active && board[readAuthority](active);
      if (!current || !sameIdentity(viewer, current) || !active || !live || !isCurrentTeamMember(current.identity))
        return 'missing';
      const latest = live.authority.policy.config;
      const caller = { ...current, teamMember: true };
      if (!authorizeInstallationRead(latest, caller).allowed ||
          spaces.some(({ id }) => !authorizeSpaceAction(latest, caller,
            { spaceId: id, action: 'read' }, live.binding.spaces.get(id)?.rights).allowed))
        return 'missing';
      if (command && !allowsCommand(live.binding, latest, current, command)) return 'missing';
      if (settings && !settingsFor(active, latest)) return 'missing';
      if (active !== publication) {
        if (settings) return settingsAdmission(current, spaces);
        if ((agent === 'guide' && !grantsRoute(current.identity, live.authority, live.binding.source)) ||
            lostAgentDisclosure(live.authority, live.binding))
          return 'missing';
        return 'stale';
      }
      return live.authority === authority && live.binding === binding ? 'ready' : 'stale';
    }

    const opaqueRetry = () => send(res, 503, statusPage('unavailable'));
    function settingsAdmission(current: AuthenticatedIdentity | undefined, relevant: readonly ApprovedBoardSpace[]) {
      const active = currentAuthority();
      const live = active && board[readAuthority](active);
      if (!current || !sameIdentity(viewer, current) || !active || !live || !isCurrentTeamMember(current.identity))
        return 'missing';
      const latest = live.authority.policy.config;
      const caller = { ...current, teamMember: true };
      if (!settingsFor(active, latest) || !authorizeInstallationRead(latest, caller).allowed ||
          relevant.some(({ id }) => !accessSettings(active, latest, current, id, !!editor && id === selected?.id) ||
            !authorizeSpaceAction(latest, caller, { spaceId: id, action: 'read' }, live.binding.spaces.get(id)?.rights).allowed))
        return 'missing';
      if (active === publication) return 'ready';
      if ((agent && !grantsRoute(current.identity, live.authority, live.binding.source)) ||
          (surface && selected && !guideFor(live.authority, live.binding.id, selected.id, current.identity, surface, observationNow)[surface]))
        return 'missing';
      if (lostAgentDisclosure(live.authority, live.binding)) return 'missing';
      // Still admitted, but the old request must not read or publish under the successor.
      return 'stale';
    }
    function rejectedRead(current: AuthenticatedIdentity | undefined) {
      const state = settings ? settingsAdmission(current, spaces) : agent === 'guide' ? detailAdmission(current) : 'missing';
      return state === 'stale' ? opaqueRetry() : missing();
    }
    function checkDetailSession(current: AuthenticatedIdentity | undefined, command?: CommandTarget) {
      const state = detailAdmission(current, command);
      if (state === 'missing') { missing(); return false; }
      if (state === 'stale') { opaqueRetry(); return false; }
      detailIdentity = current!;
      principal = detailIdentity.identity;
      return true;
    }

    let principal = identity.identity;
    let readIdentity = identity;
    function stillAuthorized(current: AuthenticatedIdentity | undefined) {
      if (!current || current.tenantId !== viewer.tenantId || current.installationId !== viewer.installationId ||
          current.identity.issuer !== viewer.identity.issuer || current.identity.subject !== viewer.identity.subject ||
          !isCurrentTeamMember(current.identity) || currentAuthority() !== publication) return false;
      if (settings && !settingsFor(publication!, config)) return false;
      // The token identifies the same immutable policy, scope, source, and opaque Board revision.
      const caller: ReadCaller = { ...current, teamMember: true };
      if (!authorizeInstallationRead(config, caller).allowed || spaces.some(({ id }) => !allows(id, caller)) ||
          (agent && !grantsRoute(current.identity))) return false;
      principal = current.identity;
      readIdentity = current;
      return true;
    }
    if (homeMember && homeMember.read !== 'unavailable' &&
        homeMember.access.homeLink(homeMember.read, principal, publication) === 'denied') return missing();

    const acquisition = selected === undefined ? spaces : home || settings
      ? [selected, ...spaces.filter(({ id }) => id !== selected.id)] : [selected];
    const hidden = new Set<string>();
    const observations = new Map<string, ReadWitness>();
    let optional: Map<string, ReadWitness> | undefined;
    let selectedDetail: BoardReadBatch | undefined;
    let needs: readonly string[] = [];
    let problem: Extract<LocalBoardRefresh, { kind: 'error' | 'stale' }> | undefined;
    let selectedFailure: ReadWitness | undefined;
    if (!acquisition.length) {
      const current = await auth.authenticate(token);
      if (!stillAuthorized(current)) return rejectedRead(current);
    }
    for (const space of acquisition) {
      const root = space === selected ? target.requestId : undefined;
      const reader = readerFor(policy, binding.source, space);
      let observed: LocalBoardRefresh;
      do {
        observed = await refreshSpace(reader, root, documentRetry !== undefined && space === selected);
        // Gate both the next acquisition and synchronous publication with the original cookie.
        const current = await auth.authenticate(token);
        if (detailId !== undefined) {
          if (!checkDetailSession(current)) return;
        } else if (!stillAuthorized(current)) return rejectedRead(current);
        if (!home && !agent && space === selected && (surface || (root === undefined && observed.kind === 'ready'))) {
          guide = integration(space.id);
          if (surface && !guide[surface]) return missing();
        }
      } while (observed.kind === 'retry');

      if (space === selected && detailId !== undefined && observed.kind === 'ready') {
        if (!reader.isCurrent(observed)) return send(res, 503, statusPage('stale'));
        const { batch } = observed;
        if (batch.source !== binding.source || batch.space.id !== space.id) return opaqueRetry();
        const record = batch.records.get(detailId);
        if (batch.selectedRootIds.has(detailId) && record?.deleted) return missing();
        const facts = prerequisite(batch, detailId)?.task;
        if (!facts || !Array.isArray(facts.needs)) return opaqueRetry();
        for (const id of facts.needs) if (typeof id !== 'string' || !id.length) return opaqueRetry();
        selectedDetail = batch;
        needs = facts.needs;
      }

      if (observed.kind === 'error' && observed.error.kind === 'not-visible') {
        hidden.add(space.id);
        observations.set(space.id, { reader, observed });
        if (space === selected) break;
        continue;
      }
      if (observed.kind === 'stale' || (observed.kind === 'error' &&
          !(observed.error instanceof LocalBoardDetailDenied && observed.error.rootId === root))) {
        problem = observed;
        if (documentRetry && space === selected) selectedFailure = { reader, observed };
        break;
      }
      observations.set(space.id, { reader, observed });
      if (space === selected && observed.kind !== 'ready') break;
      if (settings && (observed.kind !== 'ready' || observed.batch.source !== binding.source || observed.batch.space.id !== space.id))
        return send(res, 503, statusPage('unavailable'));
    }

    let optionalComplete = true;
    if (!settings && selectedDetail && needs.length) {
      const unresolved = new Set(needs);
      for (const id of unresolved) if (selectedDetail.selectedRootIds.has(id)) unresolved.delete(id);
      let channels = 0, dispatches = 0;
      const acquire: LocalAcquisition = async (readPage) => {
        if (res.destroyed || dispatches >= 128) throw new BoardReadError('unavailable');
        dispatches++;
        return readPage();
      };
      for (const space of spaces) {
        if (!unresolved.size) break;
        if (space.id === selectedDetail.space.id) continue;
        if (res.destroyed) return;
        if (channels >= 15 || dispatches >= 128) { optionalComplete = false; break; }
        channels++;
        const reader = readerFor(policy, binding.source, space);
        let observed: LocalBoardRefresh = { kind: 'retry' };
        for (let attempt = 0; observed.kind === 'retry' && attempt < 3; attempt++) {
          if (res.destroyed) return;
          observed = await reader.refresh(undefined, acquire).catch((): LocalBoardRefresh => ({
            kind: 'error', error: new BoardReadError('unavailable'),
          }));
          if (res.destroyed) return;
          const current = await auth.authenticate(token);
          if (!checkDetailSession(current)) return;
          if (!witnessesCurrent(observations) || !witnessesCurrent(optional)) return opaqueRetry();
        }
        if (observed.kind === 'ready' && observed.batch.source === binding.source && observed.batch.space.id === space.id) {
          if (!reader.isCurrent(observed)) return opaqueRetry();
          (optional ??= new Map()).set(space.id, { reader, observed });
          for (const id of unresolved) if (observed.batch.selectedRootIds.has(id)) unresolved.delete(id);
        } else if (observed.kind === 'error' && observed.error.kind === 'not-visible') {
          if (!reader.isCurrent(observed)) return opaqueRetry();
          (optional ??= new Map()).set(space.id, { reader, observed });
        } else {
          optionalComplete = false;
          break;
        }
      }
    }

    const createTarget = (spaceId: string) => ({ spaceId, operation: 'create' as const });
    const createEnabled = !!(home && commands && spaces.some(({ id }) => allowsCommand(binding, config, viewer, createTarget(id))));

    function retryable(state: 'stale' | 'throttled' | 'unavailable', retryAt?: number) {
      const status = state === 'throttled' ? 429 : 503;
      if (!home || token === undefined) return send(res, status, statusPage(state));
      const delta = retryAt === undefined ? NaN : retryAt - readNow();
      const remaining = state === 'throttled' && Number.isFinite(delta) ? Math.ceil(Math.max(0, delta) / 1000) : NaN;
      const retryAfter = Number.isSafeInteger(remaining) && remaining <= 999_999 ? remaining : undefined;
      return send(res, status, homeStatusPage(home, state, homeContext(token, policy), retryAfter, createEnabled));
    }

    if (!witnessesCurrent(observations)) return retryable('stale');
    if (problem) {
      if (documentRetry && selectedFailure && sendReadFailure(res, documentRetry, selectedFailure, readNow)) return;
      const state = problem.kind === 'stale' ? 'stale' :
        problem.error.kind === 'throttled' ? 'throttled' : 'unavailable';
      return retryable(state, problem.kind === 'error' ? problem.retryAt : undefined);
    }
    if (selected && observations.get(selected.id)?.observed.kind !== 'ready') return missing();
    let navigation = spaces.filter(({ id }) => !hidden.has(id));
    const names = settings && new Map<string, SettingsRead>();
    function namesFence(current: AuthenticatedIdentity | undefined) {
      if (!names) return 'ready';
      const state = settingsAdmission(current, navigation);
      if (state !== 'ready') return state;
      if (names.size !== navigation.length) return 'stale';
      if (!witnessesCurrent(observations)) return 'stale';
      for (const name of names.values()) if (!currentSettings(name)) return 'stale';
      return 'ready';
    }
    let renameEntry = false;
    if (settings && names) {
      // Distinct single-use contexts; no retained name has authority outside this request.
      for (const { id } of navigation) {
        const name = await readSettings(token, id).catch(() => undefined);
        if (!name) break;
        names.set(id, name);
      }
      const row = selected && names.get(selected.id)?.value;
      renameEntry = !!(row && accessSettings(publication, config, identity, row.spaceId, true));
      const csrf = editor && renameEntry ? await settings.csrfToken(token, configure).catch(() => undefined) : undefined;
      const current = await auth.authenticate(token);
      if (detailId !== undefined && !checkDetailSession(current)) return;
      const state = namesFence(current);
      if (state === 'missing') return missing();
      if (state === 'stale') return opaqueRetry();
      if (detailId === undefined) readIdentity = current!;
      navigation = navigation.map(({ id }) => ({ id, title: names.get(id)?.value?.displayName ?? id }));
      if (editor) {
        if (!row) return missing();
        if (!csrf) return opaqueRetry();
        return send(res, 200, settingsPage(navigation, row, csrf));
      }
      if (selected && !home && !agent) {
        guide = integration(selected.id);
        if (surface && !guide[surface]) return missing();
      }
    }
    const namedSelected = selected && navigation.find(({ id }) => id === selected.id)!;
    if (namedSelected && guide && surface) {
      switch (surface) {
        case 'setup': return send(res, 200, setupPage(navigation, namedSelected, guide.setup!));
        case 'bound': return send(res, 200, connectionsPage(navigation, namedSelected, guide.bound!));
        case 'mappedAudience': return send(res, 200, sharingPage(navigation, namedSelected, guide.mappedAudience!));
      }
    }
    const admitted = selected && observations.get(selected.id)?.observed;
    const registration = agentRegistration(principal);
    const localViews = () => registration && admitted?.kind === 'ready' ? agentViews(registration, admitted.batch, observationNow(), allows) : undefined;
    if (agent === 'list' && namedSelected) {
      const views = localViews();
      if (views) return send(res, 200, assistantsPage(navigation, namedSelected, views.list()));
    }
    if (agent === 'guide' && namedSelected) {
      const guide = localViews()?.guide(target.requestId!);
      return guide ? send(res, 200, agentGuidePage(navigation, namedSelected, target.requestId!, guide)) : missing();
    }
    const rows: RequestRow[] = [];
    const creators = home?.mine ? new Map<RequestRow, SubjectId>() : undefined;
    for (const space of navigation) {
      if (!home && space !== namedSelected) continue;
      const observed = observations.get(space.id)?.observed;
      if (observed?.kind === 'ready') appendRequests(rows, observed, binding, target.requestId, creators, space, !agent && !surface);
    }
    if (target.requestId !== undefined) {
      const row = rows[0];
      if (!row || !selectedDetail) return missing();
      const { snapshot, currentClaim, result, blockedReason, requeue } = row;
      const { requestId } = target;
      let reply: ReplyForm | undefined;
      const replyTarget = { operation: 'reply' as const, spaceId: snapshot.space.id, rootId: requestId };
      if (commands && allowsCommand(binding, config, viewer, replyTarget)) {
        const owner = ownerFor(publication);
        let csrf: string | undefined;
        if (owner) {
          try { csrf = await commands.auth.csrfToken(token, 'reply'); }
          catch { /* Complete the final original-cookie lookup before reporting unavailable. */ }
        }
        let current: AuthenticatedIdentity | undefined;
        try {
          current = csrf === undefined ? await auth.authenticate(token) : await commands.auth.authenticateMutation(token, 'reply', csrf);
        } catch {
          const admission = detailAdmission(viewer, replyTarget);
          if (admission === 'missing' || (admission === 'ready' && owner &&
              (!owner.active || ownerFor(publication) !== owner))) return missing();
          return opaqueRetry();
        }
        if (!checkDetailSession(current, replyTarget)) return;
        if (owner && (!owner.active || ownerFor(publication) !== owner)) return missing();
        if (!owner || !csrf) return retryable('unavailable');
        const path = `/spaces/${encodeURIComponent(snapshot.space.id)}/requests/${requestId}/replies`;
        reply = { path, csrf, context: commandContext(token, owner, path) };
      }
      // No awaits after this combined fence, including on details without settings or reply.
      if (res.destroyed || !checkDetailSession(detailIdentity)) return;
      if (!witnessesCurrent(observations) || !witnessesCurrent(optional)) return opaqueRetry();
      const namesState = namesFence(detailIdentity);
      if (namesState === 'missing') return missing();
      if (namesState === 'stale') return opaqueRetry();
      const dependencies = detailDependencies(needs, selectedDetail, optional ?? observations, optionalComplete);
      const generation = board.deliveryGeneration(publication);
      const files = generation !== undefined && admitted?.kind === 'ready'
        ? detailFiles(admitted.batch, requestId, generation) : undefined;
      const views = localViews();
      return send(res, 200, detailPage(navigation, presentRequest(snapshot), {
        currentClaim, result, blockedReason, technical: views?.technical(requestId), guide: views?.hasGuide(requestId),
        files, reply, dependencies, requeue,
      }));
    }
    const group = (items: readonly RequestRow[]) =>
      groupRequests({ requests: items.map(({ snapshot }) => snapshot), freshness: 'loaded', presence: 'unknown' });
    const summaries = rows.map(({ snapshot, claimed, blockedReason, requeue }) => ({
      id: snapshot.id, spaceId: snapshot.space.id, claimed, blockedReason, requeue: requeue === 'ready',
    }));
    function checkBoardPublication() {
      if (res.destroyed) return false;
      if (!stillAuthorized(readIdentity)) { rejectedRead(readIdentity); return false; }
      const namesState = namesFence(readIdentity);
      if (namesState === 'missing') { missing(); return false; }
      if (namesState === 'stale') { opaqueRetry(); return false; }
      if (!witnessesCurrent(observations)) { retryable('stale'); return false; }
      return true;
    }
    if (home) {
      let create: CreateForm | undefined;
      if (commands && createEnabled) {
        const writable = navigation.filter(({ id }) => observations.get(id)?.observed.kind === 'ready' &&
          allowsCommand(binding, config, viewer, createTarget(id)));
        if (writable.length) {
          const owner = ownerFor(publication);
          const targets = owner && writable.map(({ id, title }) => {
            const path = `/spaces/${encodeURIComponent(id)}/requests`;
            return { id, title, path, context: commandContext(token, owner, path) };
          });
          const needs: CreateForm['needs'][number][] = [];
          for (const space of navigation) {
            const observed = observations.get(space.id)?.observed;
            if (observed?.kind !== 'ready' || observed.batch.source !== binding.source || observed.batch.space.id !== space.id)
              return retryable('unavailable');
            for (const id of observed.batch.selectedRootIds) {
              const root = prerequisite(observed.batch, id);
              if (root && root.task?.state !== 'canceled')
                needs.push({ id, spaceId: space.id, label: `${space.title} · ${root.text.slice(0, 160)}` });
            }
          }
          let csrf: string | undefined;
          if (owner) {
            try { csrf = await commands.auth.csrfToken(token, 'create'); }
            catch { /* Establish the current read surface before reporting uncertainty. */ }
          }
          let current: AuthenticatedIdentity | undefined;
          try {
            current = csrf ? await commands.auth.authenticateMutation(token, 'create', csrf) : await auth.authenticate(token);
          } catch {
            if (!stillAuthorized(viewer)) return rejectedRead(viewer);
            if (owner && (!owner.active || ownerFor(publication) !== owner)) return missing();
            if (settings) return opaqueRetry();
            return retryable('unavailable');
          }
          const namesState = namesFence(current);
          if (namesState === 'missing') return missing();
          if (namesState === 'stale') return opaqueRetry();
          if (!stillAuthorized(current) || (owner && (!owner.active || ownerFor(publication) !== owner))) return missing();
          if (Array.from(observations.values()).some(({ reader, observed }) => !reader.isCurrent(observed)) ||
            !writable.every(({ id }) => allowsCommand(binding, config, current!, createTarget(id))) || !csrf || !targets || !owner)
            return retryable('unavailable');
          create = { csrf, ownerContext: commandContext(token, owner, ''), targets, needs };
        }
      }
      const assistants = new Map<string, string>();
      const candidates = rows.map((row) => {
        const { id, space, sourceStatus, assistant } = row.snapshot;
        const eligible = assistant && assistantId.test(assistant.id) ? assistant : undefined;
        if (eligible) assistants.set(eligible.id, eligible.name);
        const creator = creators?.get(row);
        return { row, id, space, sourceStatus, ...(eligible && { assistant: eligible }), ...(creator && { creator }) };
      });
      const selection = home.assistantId && !assistants.has(home.assistantId) ? { ...home, assistantId: '~none' } : home;
      const matches = selectRequests(candidates, principal, selection);
      const filtered = !!(selection.spaceId || selection.assistantId || selection.state || selection.mine);
      const view = group(filtered ? matches.map(({ row }) => row) : rows);
      const inbox = filtered ? group(rows).inbox : view.inbox;
      let membersEntry = false;
      if (homeMember) {
        if (homeMember.read === 'unavailable') return opaqueRetry();
        const link = homeMember.access.homeLink(homeMember.read, principal, publication);
        if (link === 'denied') return missing();
        if (link === 'stale') return opaqueRetry();
        membersEntry = true;
      }
      if (!checkBoardPublication()) return;
      return send(res, 200, boardPage(navigation, view, summaries, undefined, undefined, {
        selection, assistants, inbox, filtered, ids: selection.view === 'list' ? matches.map(({ id }) => id) : [],
        context: homeContext(token, policy), create, membersEntry,
      }), !!selfSession, !!members);
    }
    const view = group(rows);
    const connections = guide && {
      setupLink: guide.setup !== undefined,
      connectionsLink: guide.bound !== undefined,
      mappedAudience: guide.mappedAudience,
    };
    const environmentEntry = !!(!agent && !surface && namedSelected && admitted?.kind === 'ready' &&
      admitted.batch.source === binding.source && admitted.batch.space.id === namedSelected.id &&
      isAdmin(config, principal) && writerFor(publication));
    const myAccess = namedSelected && admitted?.kind === 'ready' && admitted.batch.source === binding.source &&
      admitted.batch.space.id === namedSelected.id ? mySpaceAccess(
        config.spaces.find(s => s.id === namedSelected.id)!.approvers.some(who => sameSubject(who, principal)),
        binding.spaces.get(namedSelected.id)!.rights.actions,
      ) : undefined;
    if (!checkBoardPublication()) return;
    const emptyCreateEntry = !!(!agent && !surface && !editor && namedSelected && view.isBoardEmpty &&
      admitted?.kind === 'ready' && admitted.batch.space.id === namedSelected.id &&
      admitted.batch.source === binding.source && writerFor(publication) === admitted.batch.source &&
      allowsCommand(binding, config, readIdentity, createTarget(namedSelected.id)));
    return send(res, 200, boardPage(navigation, view, summaries, namedSelected, connections, undefined,
      registration?.list !== undefined, renameEntry, environmentEntry, myAccess, emptyCreateEntry), !!selfSession, !!members);
  }

  return (req, res) => {
    const url = req.url ?? '';
    if (isSelfSessionPath(url)) return selfSession ? selfSession(req, res) : send(res, 404, statusPage('missing'));
    if (url === '/account/notifications' || url === '/invitations' || url.startsWith('/invitations/') || url.startsWith('/members/invitations') ||
        url.startsWith('/members/space-access')) {
      if (!members) return send(res, 404, statusPage('missing'));
      return members.forms(req, res, membershipSpaces)
        .catch(() => { if (!res.destroyed && !res.headersSent) send(res, 503, statusPage('unavailable')); });
    }
    if (isMembersPath(url)) {
      if (!members) return send(res, 404, statusPage('missing'));
      if (url === '/members' && req.method === 'GET') return members.get(req, res);
      if (url === '/members/remove' && req.method === 'POST') return members.post(req, res, removeMember);
      if (url === '/members/set-role' && req.method === 'POST') return members.post(req, res, setMemberRole);
      return send(res, 404, statusPage('missing'));
    }
    if (url === '/login/start' && signIn) return signIn.start(req, res);
    if (url.startsWith('/login/callback?') && signIn) return signIn.callback(req, res, url.slice('/login/callback?'.length));
    if (url === '/login/callback' && signIn) return signIn.callback(req, res, '');
    if (isLoginAlias(url)) return send(res, 404, statusPage('missing'));
    if (req.url === '/entry') {
      if (req.method !== 'GET') return send(res, 405, statusPage('method'));
      const cookies = req.headersDistinct.cookie;
      return readEntry(res, cookies?.length === 1 ? sessionFrom(cookies[0]) : undefined)
        .catch(() => send(res, 503, entryStatusPage('unavailable')));
    }
    const space = settingsTarget(req.url);
    if (space) {
      if (!settings || (req.method !== 'GET' && req.method !== 'POST')) return send(res, 404, statusPage('missing'));
      if (req.method === 'POST') return rename(req, res, space, settings).catch(() => renameResponse(res, 'unavailable'));
      if (req.headersDistinct.cookie?.length !== 1) return send(res, 404, statusPage('missing'));
      return read(res, { spaceId: space, settings: true }, sessionFrom(req.headers.cookie))
        .catch(() => send(res, 503, statusPage('unavailable')));
    }
    if (req.url && fileNamespace.test(req.url)) {
      const target = req.method === 'GET' && !fileConditionals.some((header) => req.headers[header] !== undefined)
        ? fileTarget(req.url) : undefined;
      if (!target) return send(res, 404, statusPage('missing'));
      return download(req, res, target);
    }
    if (req.method === 'POST' && commands && req.url) {
      const target = commandTarget(req.url);
      if (target) return command(req, res, req.url, target, commands).catch(() => commandError(res, 503));
    }
    if (req.method !== 'GET') return send(res, 405, statusPage('method'));
    const target = targetOf(req.url);
    if (target === undefined) return send(res, 404, statusPage('missing'));
    if ('environment' in target) {
      if (req.headersDistinct.cookie?.length !== 1) return send(res, 404, statusPage('missing'));
      return readEnvironment(res, target.environment, sessionFrom(req.headers.cookie))
        .catch(() => send(res, 503, statusPage('unavailable')));
    }
    const cookies = req.headersDistinct.cookie;
    // Navigation metadata chooses an error presentation only, never a read target or authority.
    return read(res, target, sessionFrom(members ? cookies?.length === 1 ? cookies[0] : undefined : req.headers.cookie),
      documentReadRetry(req, target))
      .catch(() => send(res, 503, statusPage('unavailable')));
  };
}
