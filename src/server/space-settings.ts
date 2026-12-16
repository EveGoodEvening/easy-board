import { randomUUID } from 'node:crypto';
import {
  isSpaceSettingsPath, nextSpaceSettingsRevision, parseSpaceSettingsValue,
  type SpaceSettings, type SpaceSettingsRef, type SpaceSettingsValue,
} from '../domain/space-settings.js';
import { authorizeSpaceAction, type BoardSpaceRights } from './access.js';
import {
  createConfigAuthenticator, type AuthLifecycle, type AuthStoreBinding, type ConfigActionContext,
  type ConfigReadContext, type StoredSessionContext,
} from './auth.js';
import type { AccessConfig, SubjectId } from './config.js';

interface SettingsScope extends Omit<AuthStoreBinding, 'resource' | 'incarnation'> {
  readonly resource: string;
  readonly incarnation: bigint;
}

export interface SpaceSettingsBinding {
  readonly auth: AuthStoreBinding;
  readonly source: object;
  readonly principal: object;
  readonly resource: string;
  readonly incarnation: bigint;
}

interface ProofWindow {
  readonly validFrom: number;
  readonly expiresAt: number;
}

type ActorProof = ProofWindow & { readonly binding: SpaceSettingsBinding; readonly identity: SubjectId };

export interface SpaceSettingsAuthoritySnapshot {
  readonly owner: object;
  readonly binding: SpaceSettingsBinding;
  readonly revision: bigint;
  readonly config: AccessConfig;
  readonly eligibility: readonly (ActorProof & { readonly eligible: boolean })[];
  readonly rights: readonly (ActorProof & BoardSpaceRights & { readonly principal: object })[];
  readonly initial: readonly (ActorProof & { readonly spaceId: string })[];
  readonly catalog?: readonly SpaceSettingsCatalogGrant[];
}

const catalogEffects = ['channel.create', 'settings.insert', 'example.create'] as const;
export interface SpaceSettingsCatalogGrant extends ActorProof {
  readonly action: 'catalog.provision';
  readonly spaceId: string;
  readonly audience: readonly SubjectId[];
  readonly catalogRevision: string;
  readonly cell: string;
  readonly effects: readonly (typeof catalogEffects)[number][];
}

/** Immutable, construction-owner registrations, never request input. */
export interface SettingsInsertAttempt {
  readonly owner: object;
  readonly binding: SpaceSettingsBinding;
  readonly authority: SpaceSettingsAuthoritySnapshot;
  readonly grant: SpaceSettingsCatalogGrant | undefined;
  readonly writer: ConfigActionContext;
  readonly reader: ConfigReadContext;
  readonly catalogRevision: string;
  readonly cell: string;
  readonly spaceId: string;
  readonly value: SpaceSettingsValue;
}

/** Active target coverage. Only the real settings core records pending writers and commits here. */
export interface SettingsWriterCoverage {
  readonly pending: Set<object>;
  revision: bigint;
  readOrdinal: bigint;
}

export interface SettingsInsertInterval {
  readonly attempt: SettingsInsertAttempt;
  readonly coverage: SettingsWriterCoverage;
  readonly baseline: bigint;
  readonly readBaseline: bigint;
}

interface ReservationProofs {
  readonly owner: object;
  readonly coverage: ReadonlyMap<string, SettingsWriterCoverage>;
  // Owned synchronous inspections only; no clock sampling, hooks, getters or reentry.
  currentSource(): object;
  registeredAttempt(key: object): SettingsInsertAttempt | undefined;
  currentAttempt(key: object): SettingsInsertAttempt | undefined;
  currentInterval(key: object): SettingsInsertInterval | undefined;
  /** Changes on invalid time or rewind, including events between admissions. */
  clockRevision(): bigint;
}

declare const reservationBrand: unique symbol;
export type SettingsInsertReservation = { readonly [reservationBrand]: true };

interface ObservationPair {
  readonly reader: ConfigReadContext;
  readonly observation: SpaceSettingsObservation;
}

interface ReservationRecord {
  readonly key: object;
  readonly attempt: SettingsInsertAttempt;
  readonly writer: StoredSessionContext;
  readonly identity: SubjectId;
  readonly reader: StoredSessionContext;
  readonly readerIdentity: SubjectId;
  readonly grant: SpaceSettingsCatalogGrant;
  readonly clockRevision: bigint;
  readonly row: SpaceSettings;
  closed: boolean;
  phase: 'unsent' | 'preparing' | 'no-effect' | 'sent' | 'spent';
  /** Only an actual settled hook fault can permit replacing the original interval. */
  reacquire: boolean;
  interval: SettingsInsertInterval;
}

type ReservedResult = { readonly kind:
  'denied' | 'conflict' | 'busy' | 'stale' | 'no-effect' | 'delivered' | 'unknown' | 'withheld' };
const reservedResult = (kind: ReservedResult['kind']): ReservedResult => ({ kind });

type Operation = 'read' | 'insert' | 'edit' | 'remove';
type Hook = (operation: Operation) => void | Promise<void>;

interface Options {
  readonly auth: Omit<Parameters<typeof createConfigAuthenticator>[0], 'lifecycle' | 'now'>;
  readonly sessions: {
    readonly lifecycle: AuthLifecycle;
    inspectCurrentSession(context: StoredSessionContext): {
      readonly binding: AuthStoreBinding; readonly identity: SubjectId; readonly expiresAt: number;
    } | undefined;
  };
  readonly binding: SpaceSettingsBinding;
  readonly authority: {
    readonly owner: object;
    /** Owned immutable state; every update advances revision. No hooks or external reads. */
    current(): SpaceSettingsAuthoritySnapshot;
  };
  /** Owned clock, synchronous and non-reentrant. Finite time must never rewind. */
  readonly now: () => number;
  readonly hooks?: { readonly before?: Hook; readonly after?: Hook };
}

declare const observationBrand: unique symbol;
export type SpaceSettingsObservation = { readonly [observationBrand]: true };

type Failure = { readonly kind: 'denied' | 'unavailable' | 'incompatible' };
type ReadResult = Failure | ({ readonly scope: SettingsScope; readonly observation: SpaceSettingsObservation } & (
  | { readonly kind: 'absent' }
  | { readonly kind: 'present'; readonly value: SpaceSettings }
));
type MutationResult = Failure | { readonly kind: 'conflict' | 'unknown' | 'committed-unpublished' } |
  { readonly kind: 'inserted' | 'edited' | 'removed'; readonly ref: SpaceSettingsRef };

interface ReadEvidence {
  readonly reader: ConfigReadContext;
  readonly authority: SpaceSettingsAuthoritySnapshot;
  readonly spaceId: string;
  readonly row: SpaceSettings | undefined;
  readonly generation: bigint;
  readonly coverage: SettingsWriterCoverage | undefined;
  readonly ordinal: bigint;
}

const action = 'space.configure';
const denied = Object.freeze({ kind: 'denied' } as const);
const unavailable = Object.freeze({ kind: 'unavailable' } as const);
const incompatible = Object.freeze({ kind: 'incompatible' } as const);
const conflict = Object.freeze({ kind: 'conflict' } as const);
const sameActor = (a: SubjectId, b: SubjectId) => a.issuer === b.issuer && a.subject === b.subject;
const live = (expiry: number, t: number) => Number.isFinite(expiry) && expiry > t;
const valid = ({ validFrom, expiresAt }: ProofWindow, t: number) =>
  Number.isFinite(validFrom) && validFrom <= t && live(expiresAt, t);

/** One settings writer and the exact auth factory that authorizes its readers and mutations. */
export function createSpaceSettings(options: Options) {
  return settingsCore(options).settings;
}

/** Internal construction facet. No reservation methods on the ordinary facade. */
export function createSpaceSettingsWithReservations(options: Options, proofs: ReservationProofs) {
  if (proofs.owner !== options.authority.owner) throw new Error('Mismatched reservation owner');
  return settingsCore(options, proofs);
}

function settingsCore({ auth, sessions, binding, authority, now, hooks }: Options, proofs?: ReservationProofs) {
  const { auth: authBinding, source, principal, resource, incarnation } = binding;
  const { tenantId, installationId, issuer, audience, boardId } = authBinding;
  if (sessions.lifecycle.binding !== authBinding || auth.installation.tenantId !== tenantId ||
      auth.installation.installationId !== installationId || auth.issuer !== issuer || auth.audience !== audience) {
    throw new Error('Mismatched settings credential source');
  }
  const scope = Object.freeze({ tenantId, installationId, issuer, audience, boardId, resource, incarnation });
  const owner = authority.owner;
  const rows = new Map<string, SpaceSettings>();
  const usedReads = new WeakSet<ConfigReadContext>();
  const usedMutations = new WeakSet<ConfigActionContext>();
  const observations = new WeakMap<SpaceSettingsObservation, ReadEvidence>();
  const idNamespace = randomUUID();
  let generation = 0n;
  let lastId = 0n;
  const allocateId = () => `${idNamespace}/${++lastId}`;

  function commitInsert(row: SpaceSettings) {
    rows.set(row.spaceId, row);
    return ++generation;
  }

  function currentAuthority() {
    const snapshot = authority.current();
    const { config } = snapshot;
    return snapshot.owner === owner && snapshot.binding === binding && binding.source === source &&
      binding.principal === principal && binding.auth === authBinding && binding.resource === resource &&
      binding.incarnation === incarnation && config.tenantId === tenantId &&
      config.installationId === installationId && config.boardId === boardId ? snapshot : undefined;
  }

  const authenticator = createConfigAuthenticator({ ...auth, lifecycle: sessions.lifecycle, now }, {
    observe() {
      const snapshot = currentAuthority();
      return snapshot === undefined ? undefined : { binding: authBinding, revision: snapshot.revision };
    },
  });

  // Resolve exact identities and policy before sampling time. The staged windows are owned data.
  function stageAdmission(
    operation: Operation, spaceId: string, evidence: {
      readonly authority: { readonly binding: AuthStoreBinding; readonly revision: bigint };
      readonly session: StoredSessionContext;
      readonly identity?: SubjectId;
    } | undefined, snapshot: SpaceSettingsAuthoritySnapshot | undefined,
  ) {
    if (evidence === undefined || evidence.authority.binding !== authBinding ||
        snapshot === undefined || snapshot.revision !== evidence.authority.revision) return undefined;
    const session = sessions.inspectCurrentSession(evidence.session);
    if (session === undefined || session.binding !== authBinding || session.identity.issuer !== issuer ||
        (evidence.identity !== undefined && !sameActor(evidence.identity, session.identity))) return undefined;

    const { identity } = session;
    const matchesActor = (proof: ActorProof) => proof.binding === binding && sameActor(proof.identity, identity);
    const eligibility = unique(snapshot.eligibility, matchesActor);
    const rights = unique(snapshot.rights, (proof) =>
      proof.spaceId === spaceId && proof.principal === principal && matchesActor(proof));
    const initial = operation === 'insert'
      ? unique(snapshot.initial, (proof) => proof.spaceId === spaceId && matchesActor(proof)) : undefined;
    const { config } = snapshot;
    if (eligibility?.eligible !== true || rights === undefined ||
        !authorizeSpaceAction(config, { tenantId, installationId, identity, teamMember: true },
          { spaceId, action: 'read' }, rights).allowed ||
        (operation !== 'read' && config.roster.find((entry) => sameActor(entry.identity, identity))?.role !== 'admin') ||
        (operation === 'insert' && initial === undefined)) return undefined;
    return { identity, expiresAt: session.expiresAt, eligibility, rights, initial };
  }

  function liveAdmission(proof: ReturnType<typeof stageAdmission>, t: number) {
    return proof !== undefined && live(proof.expiresAt, t) && valid(proof.eligibility, t) &&
      valid(proof.rights, t) && (proof.initial === undefined || valid(proof.initial, t));
  }

  function admit(operation: Operation, context: ConfigReadContext | ConfigActionContext, spaceId: string) {
    const evidence = operation === 'read' ? authenticator.resolveRead(context as ConfigReadContext) :
      authenticator.resolve(context as ConfigActionContext, action);
    const snapshot = currentAuthority();
    const proof = stageAdmission(operation, spaceId, evidence, snapshot);
    if (proof === undefined) return undefined;
    const t = now();
    return Number.isFinite(t) && liveAdmission(proof, t) ? snapshot : undefined;
  }

  function isCurrent(reader: ConfigReadContext, observation: SpaceSettingsObservation): boolean {
    const evidence = observations.get(observation);
    if (evidence === undefined || evidence.reader !== reader) return false;
    if (admit('read', reader, evidence.spaceId) === evidence.authority && generation === evidence.generation &&
        rows.get(evidence.spaceId) === evidence.row) return true;
    observations.delete(observation);
    return false;
  }

  async function readSpaceSettings(reader: ConfigReadContext, spaceId: string): Promise<ReadResult> {
    if (!isSpaceSettingsPath(spaceId) || !authenticator.resolveRead(reader) || usedReads.has(reader)) return denied;
    usedReads.add(reader);
    try { await hooks?.before?.('read'); } catch { return unavailable; }
    const authorityAtRead = admit('read', reader, spaceId);
    if (authorityAtRead === undefined) return denied;
    const row = rows.get(spaceId);
    if (row !== undefined && row.schemaVersion !== 1) return incompatible;
    const observation = Object.freeze({}) as SpaceSettingsObservation;
    const coverage = proofs?.coverage.get(spaceId);
    const ordinal = coverage === undefined ? 0n : ++coverage.readOrdinal;
    observations.set(observation, { reader, authority: authorityAtRead, spaceId, row, generation, coverage, ordinal });
    try { await hooks?.after?.('read'); } catch { return unavailable; }
    if (!isCurrent(reader, observation)) return denied;
    if (row === undefined) return { kind: 'absent', scope, observation };
    const value = Object.freeze({ ...row, template: row.template === null ? null : Object.freeze({ ...row.template }) });
    return { kind: 'present', scope, observation, value };
  }

  async function mutate(
    operation: Exclude<Operation, 'read'>, context: ConfigActionContext, spaceId: string,
    expected?: SpaceSettingsRef, input?: unknown,
  ): Promise<MutationResult> {
    if (!isSpaceSettingsPath(spaceId) || !authenticator.resolve(context, action) || usedMutations.has(context)) return denied;
    usedMutations.add(context);
    const value = operation === 'remove' ? undefined : parseSpaceSettingsValue(input);
    if (value === undefined && operation !== 'remove') return incompatible;
    const expectedId = expected?.settingsId;
    const expectedRevision = expected?.revision;
    const reservedId = operation === 'insert' ? allocateId() : undefined;
    const coverage = proofs?.coverage.get(spaceId);
    const invocation = coverage === undefined ? undefined : {};
    if (invocation !== undefined) coverage?.pending.add(invocation);
    try {
      try { await hooks?.before?.(operation); } catch { return unavailable; }
      const admitted = admit(operation, context, spaceId);
      if (admitted === undefined) return denied;
      const row = rows.get(spaceId);
      let result: MutationResult;
      let committedGeneration: bigint;
      if (reservedId !== undefined && value !== undefined) {
        if (row !== undefined) return conflict;
        const ref = Object.freeze({ settingsId: reservedId, revision: 1n });
        committedGeneration = commitInsert(Object.freeze({ ...value, ...ref, spaceId }));
        result = { kind: 'inserted', ref };
      } else {
        if (row === undefined || row.settingsId !== expectedId || row.revision !== expectedRevision) return conflict;
        if (operation === 'remove') {
          rows.delete(spaceId);
          result = { kind: 'removed', ref: Object.freeze({ settingsId: row.settingsId, revision: row.revision }) };
        } else {
          if (value === undefined) return incompatible;
          const revision = nextSpaceSettingsRevision(row.revision);
          if (revision === undefined) return conflict;
          const ref = Object.freeze({ settingsId: row.settingsId, revision });
          rows.set(spaceId, Object.freeze({ ...value, ...ref, spaceId }));
          result = { kind: 'edited', ref };
        }
        committedGeneration = ++generation;
      }
      if (coverage !== undefined && invocation !== undefined) {
        ++coverage.revision;
        coverage.pending.delete(invocation);
      }
      try { await hooks?.after?.(operation); } catch { return { kind: 'unknown' }; }
      // Publishing a receipt after real commit is distinct from admitting the write.
      if (admit(operation, context, spaceId) !== admitted || generation !== committedGeneration) {
        return { kind: 'committed-unpublished' };
      }
      return result;
    } finally {
      if (invocation !== undefined) coverage?.pending.delete(invocation);
    }
  }

  const settings = {
    authenticateConfigRead: authenticator.authenticateConfigRead,
    authenticateConfigMutation: authenticator.authenticateConfigMutation,
    readSpaceSettings,
    isCurrent,
    insertSpaceSettings: (context: ConfigActionContext, spaceId: string, input: unknown) =>
      mutate('insert', context, spaceId, undefined, input),
    editSpaceSettings: (context: ConfigActionContext, spaceId: string, expected: SpaceSettingsRef, input: unknown) =>
      mutate('edit', context, spaceId, expected, input),
    removeSpaceSettings: (context: ConfigActionContext, spaceId: string, expected: SpaceSettingsRef) =>
      mutate('remove', context, spaceId, expected),
  };

  const claims = new WeakSet<SettingsInsertAttempt>();
  const reservations = new WeakMap<SettingsInsertReservation, ReservationRecord>();

  function reserve(attemptOwner: object, key: object, context: ConfigActionContext) {
    const attempt = proofs?.registeredAttempt(key);
    if (proofs === undefined || attempt === undefined || attempt.owner !== attemptOwner ||
        attemptOwner !== proofs.owner || attempt.binding !== binding || proofs.currentAttempt(key) !== attempt ||
        proofs.currentSource() !== source ||
        claims.has(attempt) || !isSpaceSettingsPath(attempt.spaceId)) return denied;
    const writerEvidence = authenticator.resolve(context, action);
    const originalWriter = authenticator.resolve(attempt.writer, action);
    const readerEvidence = authenticator.resolveRead(attempt.reader);
    if (writerEvidence === undefined || originalWriter === undefined || readerEvidence === undefined ||
        writerEvidence.session !== originalWriter.session || usedMutations.has(context)) return denied;
    usedMutations.add(context);
    const value = parseSpaceSettingsValue(attempt.value);
    if (value === undefined) return incompatible;
    const { spaceId } = attempt;
    const interval = proofs.currentInterval(key);
    if (interval?.attempt !== attempt || interval.coverage !== proofs.coverage.get(spaceId)) return denied;
    const snapshot = currentAuthority();
    if (snapshot !== attempt.authority) return denied;
    const writer = stageAdmission('insert', spaceId, writerEvidence, snapshot);
    const reader = stageAdmission('read', spaceId, readerEvidence, snapshot);
    if (writer === undefined || reader === undefined || sameActor(writer.identity, reader.identity) ||
        originalWriter.authority.revision !== snapshot.revision) return denied;
    const audience = unique(snapshot.config.spaces, (space) => space.id === spaceId)?.audience;
    const grant = unique(snapshot.catalog ?? [], (entry) =>
      entry.action === 'catalog.provision' && entry.binding === binding && entry.spaceId === spaceId &&
      sameActor(entry.identity, writer.identity) && entry.cell === attempt.cell &&
      entry.catalogRevision === attempt.catalogRevision && audience !== undefined &&
      entry.audience.length === audience.length && audience.every((id) =>
        unique(entry.audience, (member) => sameActor(id, member)) !== undefined) &&
      entry.audience.every((id) => unique(audience, (member) => sameActor(id, member)) !== undefined) &&
      entry.effects.length === catalogEffects.length && catalogEffects.every((effect) => entry.effects.includes(effect)));
    const clockRevision = proofs.clockRevision();
    const t = now();
    if (!Number.isFinite(t) || grant === undefined || grant !== attempt.grant || !valid(grant, t) ||
        !liveAdmission(writer, t) || !liveAdmission(reader, t)) return denied;
    const settingsId = allocateId();
    const reservation = Object.freeze({}) as SettingsInsertReservation;
    reservations.set(reservation, {
      key, attempt, writer: writerEvidence.session, identity: writer.identity,
      reader: readerEvidence.session, readerIdentity: reader.identity, grant, clockRevision,
      row: Object.freeze({ ...value, settingsId, revision: 1n, spaceId }),
      closed: false, phase: 'unsent', reacquire: false, interval,
    });
    claims.add(attempt);
    return Object.freeze({ kind: 'reserved' as const, reservation, settingsId });
  }

  function owned(attemptOwner: object, key: object, reservation: SettingsInsertReservation) {
    const record = reservations.get(reservation);
    return record !== undefined && record.key === key && record.attempt.owner === attemptOwner &&
      proofs?.registeredAttempt(key) === record.attempt ? record : undefined;
  }

  function stageOriginal(record: ReservationRecord, context = record.attempt.writer, reader = record.attempt.reader) {
    const snapshot = currentAuthority();
    if (record.closed || snapshot !== record.attempt.authority || proofs?.currentAttempt(record.key) !== record.attempt ||
        proofs.currentSource() !== source || proofs.clockRevision() !== record.clockRevision) return undefined;
    const writer = stageAdmission('insert', record.row.spaceId, authenticator.resolve(context, action), snapshot);
    const viewer = stageAdmission('read', record.row.spaceId, authenticator.resolveRead(reader), snapshot);
    return {
      writer: writer !== undefined && sameActor(record.identity, writer.identity) ? writer : undefined,
      viewer: viewer !== undefined && sameActor(record.readerIdentity, viewer.identity) ? viewer : undefined,
    };
  }

  function liveOriginal(record: ReservationRecord, staged: ReturnType<typeof stageOriginal>, t: number) {
    if (staged !== undefined && Number.isFinite(t) && valid(record.grant, t) &&
        liveAdmission(staged.writer, t) && liveAdmission(staged.viewer, t)) return true;
    record.closed = true;
    return false;
  }

  function close(attemptOwner: object, key: object, reservation: SettingsInsertReservation) {
    const record = owned(attemptOwner, key, reservation);
    if (record === undefined) return denied;
    record.closed = true;
    return { kind: 'closed' as const };
  }

  function inspect(attemptOwner: object, key: object, reservation: SettingsInsertReservation) {
    const record = owned(attemptOwner, key, reservation);
    if (record === undefined) return denied;
    if (!record.closed) {
      const staged = stageOriginal(record);
      const interval = proofs?.currentInterval(key);
      const { spaceId } = record.row;
      const coverage = proofs?.coverage.get(spaceId);
      const row = rows.get(spaceId);
      if (liveOriginal(record, staged, now()) &&
          ((!record.reacquire && (interval !== record.interval || record.interval.coverage !== coverage)) ||
          (record.phase === 'spent' && row?.settingsId !== record.row.settingsId))) record.closed = true;
    }
    // Accounting, not completion credit. No row, ID, receipt or delivery outcome.
    return { kind: 'phase' as const, phase: record.phase, closed: record.closed };
  }

  async function dispatch(
    attemptOwner: object, key: object, reservation: SettingsInsertReservation,
    context: ConfigActionContext, pair: ObservationPair,
  ): Promise<ReservedResult> {
    const record = owned(attemptOwner, key, reservation);
    if (record === undefined || proofs === undefined || record.closed ||
        record.phase === 'sent' || record.phase === 'spent') return denied;
    const { reader, observation } = pair;
    const writer = authenticator.resolve(context, action);
    const viewer = authenticator.resolveRead(reader);
    const observed = observations.get(observation);
    const { spaceId } = record.row;
    if (writer?.session !== record.writer || writer.authority.revision !== record.attempt.authority.revision ||
        viewer?.session !== record.reader || !sameActor(viewer.identity, record.readerIdentity) ||
        observed?.reader !== reader || observed.spaceId !== spaceId ||
        observed.authority !== record.attempt.authority) return denied;

    const staged = stageOriginal(record, context, reader);
    if (!liveOriginal(record, staged, now())) return denied;
    const interval = proofs.currentInterval(key);
    const coverage = proofs.coverage.get(spaceId);
    if (interval?.attempt !== record.attempt || coverage === undefined || interval.coverage !== coverage ||
        (interval !== record.interval && !record.reacquire)) {
      record.closed = true;
      return denied;
    }
    if (observed.coverage !== coverage || observed.ordinal <= interval.readBaseline) return denied;
    if (record.phase === 'preparing') return reservedResult('busy'); // Serialize; do not share delivery.
    if (usedMutations.has(context)) return denied;
    usedMutations.add(context);
    record.interval = interval;
    record.reacquire = false;
    record.phase = 'preparing';
    const invocation = {};
    coverage.pending.add(invocation);
    let beforeFailed = false;
    let committedGeneration: bigint;
    try {
      try { await hooks?.before?.('insert'); } catch { beforeFailed = true; }
      const original = stageOriginal(record, context, reader);
      const sameInterval = proofs.currentInterval(key) === interval && proofs.coverage.get(spaceId) === coverage;
      const row = rows.get(spaceId);
      const currentObservation = observations.get(observation) === observed &&
        observed.generation === generation && observed.row === row;
      const pendingAtEntry = coverage.pending.size;
      const unchangedTarget = coverage.revision === interval.baseline;

      // One final time for both principals and the grant. No external call before commit.
      const t = now();
      if (!liveOriginal(record, original, t) || !sameInterval) {
        if (!currentObservation || !Number.isFinite(t) ||
            (original !== undefined && !liveAdmission(original.viewer, t))) observations.delete(observation);
        record.closed = true;
        return denied;
      }
      if (currentObservation && row !== undefined) {
        record.closed = true;
        return conflict;
      }
      if (!currentObservation) observations.delete(observation);
      if (!unchangedTarget && row === undefined) {
        record.closed = true; // A fresh absence cannot erase a target mutation within this interval.
        return denied;
      }
      if (!currentObservation || pendingAtEntry !== 1) return reservedResult('stale');
      if (beforeFailed) {
        record.reacquire = true;
        return reservedResult('no-effect');
      }

      record.phase = 'sent';
      committedGeneration = commitInsert(record.row);
      ++coverage.revision;
    } finally {
      coverage.pending.delete(invocation);
      record.phase = record.phase === 'sent' ? 'spent' : 'no-effect';
    }

    let deliveryLost = false;
    try { await hooks?.after?.('insert'); } catch { deliveryLost = true; }
    const original = stageOriginal(record);
    const sameInterval = proofs.currentInterval(key) === interval && proofs.coverage.get(spaceId) === coverage;
    const sameRow = rows.get(spaceId)?.settingsId === record.row.settingsId;
    if (!liveOriginal(record, original, now()) || !sameInterval || !sameRow) {
      record.closed = true;
      return reservedResult('withheld');
    }
    if (generation !== committedGeneration || coverage.pending.size !== 0) return reservedResult('withheld');
    return reservedResult(deliveryLost ? 'unknown' : 'delivered');
  }

  return { settings, reservation: { reserve, dispatch, inspect, close } };
}

function unique<T>(proofs: readonly T[], match: (proof: T) => boolean): T | undefined {
  let result: T | undefined;
  for (const proof of proofs) {
    if (!match(proof)) continue;
    if (result !== undefined) return undefined;
    result = proof;
  }
  return result;
}
