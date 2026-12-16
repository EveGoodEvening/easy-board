import { types } from 'node:util';
import type { AccessConfig } from './config.js';
import {
  attachRosterResource, intersectRosterPolicy, reduceRosterPolicy, validateRosterPolicy, validateRosterResource,
  RosterStorageError, type ExistingRosterResource, type RosterBinding, type RosterCheckpoint,
  type RosterConfigAttachment, type RosterReduction, type StagedRosterReduction,
} from './roster-config-sqlite.js';

export type { ExistingRosterResource, RosterCheckpoint, RosterReduction } from './roster-config-sqlite.js';

const protocol = 'desk-roster-retention/1';
interface Observation {
  readonly owner: object;
  readonly id: string;
  readonly revision: bigint;
  readonly validFrom: number;
  readonly validUntil: number;
  readonly protocol: typeof protocol;
  readonly resource: ExistingRosterResource;
}

/** The independent controller must know the prior handoff, not just the database state. */
export interface RosterLaunchObservation extends Observation {
  readonly operation: 'ordinary-start';
  readonly admission: 'open' | 'closed';
  readonly custody: 'same-intact-resource' | 'copy-or-restore' | 'unknown';
  readonly priorCustody: 'controlled-genesis-handoff' | 'joined-clean-close-and-exit' | 'unconfirmed';
}

export interface RosterApprovalObservation extends Observation {
  readonly config: AccessConfig;
}

interface CurrentAuthority<T> {
  readonly owner: object;
  readonly id: string;
  /** Synchronous observational inspection. Keep the exact frozen observation for its revision. */
  current(): T | undefined;
}

export type CurrentLaunchAuthority = CurrentAuthority<RosterLaunchObservation>;
export type CurrentDeskApprovalAuthority = CurrentAuthority<RosterApprovalObservation>;

export interface RosterRetentionSelection {
  readonly mode: 'reduction-retention';
  readonly resource: ExistingRosterResource;
  readonly launchAuthority: CurrentLaunchAuthority;
  readonly approvalAuthority: CurrentDeskApprovalAuthority;
}

declare const profileBrand: unique symbol;
declare const permitBrand: unique symbol;
declare const stageBrand: unique symbol;
declare const receiptBrand: unique symbol;
export type RosterRetentionProfile = { readonly [profileBrand]: true };
export type RosterRetentionPermit = { readonly [permitBrand]: true };
export type StagedRetentionReduction = { readonly [stageBrand]: true };
export type RosterRetentionClose =
  | { readonly kind: 'clean'; readonly receipt: { readonly [receiptBrand]: true } }
  | { readonly kind: 'dirty' | 'uncertain' };

type BoardScope = Pick<RosterBinding, 'tenantId' | 'installationId' | 'boardId'>;
type AuthScope = BoardScope & Pick<RosterBinding, 'issuer' | 'audience'>;
export interface RosterRetentionBoard {
  /** Only accessible to the bound Board during the sealed composition. */
  readonly initialPolicy: AccessConfig;
  matchesBinding(scope: AuthScope): boolean;
  inspect(): RosterRetentionPermit | undefined;
  /** Last supplier: sample time after original-session inspection, without calling G/A again. */
  finalTime(permit: RosterRetentionPermit): number | undefined;
  stage(current: AccessConfig, reduction: RosterReduction): {
    readonly next: AccessConfig; readonly checkpoint: StagedRetentionReduction;
  } | undefined;
  /** Call immediately after the canonical local effect. No other work should intervene. */
  checkpoint(stage: StagedRetentionReduction): RosterCheckpoint;
  /** Any unconfirmed post-effect branch closes the host synchronously. */
  fail(): void;
}

export interface RosterRetentionHost {
  readonly profile: RosterRetentionProfile;
  attach(): boolean;
  prepareEnable(board: object): RosterRetentionPermit | undefined;
  enable(board: object, permit: RosterRetentionPermit): boolean;
  seal(): void;
  /** Never call without a true join of all old owners. An uncertain join must keep the lock. */
  closeAfterJoin(outcome: 'healthy' | 'unhealthy'): RosterRetentionClose;
}

interface HostOptions {
  readonly excludedRoots: readonly string[];
  now(): number;
  /** Synchronously retire admissions and dispatch. A known withdrawal need not dirty the head. */
  onClosed(): void;
}

const observationKeys = ['owner', 'id', 'revision', 'validFrom', 'validUntil', 'protocol', 'resource'];
const launchKeys = [...observationKeys, 'operation', 'admission', 'custody', 'priorCustody'];
const approvalKeys = [...observationKeys, 'config'];
const bindingKeys = ['tenantId', 'installationId', 'boardId', 'issuer', 'audience', 'localDeploymentId',
  'launchAuthorityId', 'approvalAuthorityId'] as const;

function authorized(condition: unknown): asserts condition {
  if (!condition) throw new RosterStorageError('unauthorized');
}

function record(value: unknown, keys: readonly string[]): void {
  authorized(typeof value === 'object' && value !== null && !types.isProxy(value));
  const proto = Object.getPrototypeOf(value);
  authorized((proto === Object.prototype || proto === null) && Reflect.ownKeys(value).length === keys.length);
  for (const key of keys) {
    const field = Object.getOwnPropertyDescriptor(value, key);
    authorized(field?.enumerable && 'value' in field);
  }
}

function sameBoard(a: BoardScope, b: BoardScope): boolean {
  return a.tenantId === b.tenantId && a.installationId === b.installationId && a.boardId === b.boardId;
}

interface BoundAuthority<T extends Observation> {
  readonly source: CurrentAuthority<T>;
  readonly owner: object;
  readonly id: string;
  readonly current: CurrentAuthority<T>['current'];
}

function bindAuthority<T extends Observation>(source: CurrentAuthority<T>, id: string): BoundAuthority<T> {
  record(source, ['owner', 'id', 'current']);
  const { owner, current } = source;
  authorized(source.id === id && typeof owner === 'object' && owner !== null && !types.isProxy(owner) &&
    typeof current === 'function' && !types.isProxy(current));
  return { source, owner, id, current };
}

// The source owner, not a path, string ID or the lifetime of one host, owns the revision stream.
const histories = new WeakMap<object, { readonly source: object; latest: Observation; equivocated: boolean }>();
const sourceOwners = new WeakMap<object, object>();

function checkSource(bound: BoundAuthority<Observation>): void {
  record(bound.source, ['owner', 'id', 'current']);
  authorized(bound.source.owner === bound.owner && bound.source.id === bound.id && bound.source.current === bound.current);
}

function readAuthority<T extends Observation>(bound: BoundAuthority<T>): T | undefined {
  checkSource(bound);
  const value = Reflect.apply(bound.current, bound.source, []);
  checkSource(bound);
  return value;
}

function checkObservation<T extends Observation>(value: T, keys: readonly string[], bound: BoundAuthority<T>,
  resource: ExistingRosterResource): void {
  record(value, keys);
  authorized(Object.isFrozen(value) && value.owner === bound.owner && value.id === bound.id && value.protocol === protocol &&
    typeof value.revision === 'bigint' && value.revision > 0n &&
    Number.isFinite(value.validFrom) && Number.isFinite(value.validUntil) && value.validFrom < value.validUntil);
  const observed = validateRosterResource(value.resource);
  authorized(Object.isFrozen(value.resource) && Object.isFrozen(value.resource.binding) &&
    observed.path === resource.path && observed.resourceId === resource.resourceId && observed.generation === resource.generation &&
    bindingKeys.every(key => observed.binding[key] === resource.binding[key]));
}

function checkFrozenConfig(config: AccessConfig): void {
  // Shape and bounds were checked by the storage codec before traversing external data here.
  authorized(Object.isFrozen(config) && Object.isFrozen(config.roster) && Object.isFrozen(config.spaces));
  for (const row of config.roster) authorized(Object.isFrozen(row) && Object.isFrozen(row.identity));
  for (const space of config.spaces) {
    authorized(Object.isFrozen(space) && Object.isFrozen(space.audience) && Object.isFrozen(space.approvers) &&
      space.audience.every(Object.isFrozen) && space.approvers.every(Object.isFrozen));
  }
}

function remember(bound: BoundAuthority<Observation>, value: Observation): void {
  const originalOwner = sourceOwners.get(bound.source);
  authorized(originalOwner === undefined || originalOwner === bound.owner);
  const entry = histories.get(bound.owner);
  if (!entry) {
    sourceOwners.set(bound.source, bound.owner);
    histories.set(bound.owner, { source: bound.source, latest: value, equivocated: false });
    return;
  }
  authorized(entry.source === bound.source && entry.latest.revision <= value.revision);
  if (entry.latest.revision === value.revision) {
    entry.equivocated ||= entry.latest !== value;
    authorized(!entry.equivocated);
  } else {
    entry.latest = value;
    entry.equivocated = false;
  }
}

interface Capture {
  readonly launch: RosterLaunchObservation;
  readonly approval: RosterApprovalObservation;
  readonly start: number;
  readonly deadline: number;
}

const facets = new WeakMap<RosterRetentionProfile, Retention>();

/** Internal Board constructor seam. A second bind fails, even to the same object. */
export function bindRosterRetention(profile: RosterRetentionProfile, board: object, scope: BoardScope): RosterRetentionBoard {
  const host = facets.get(profile);
  authorized(host);
  return host.bind(board, scope);
}

/** Called by the trusted host, before attach, so it owns any handle even on failed startup. */
export function createRosterRetention(selection: RosterRetentionSelection, options: HostOptions): RosterRetentionHost {
  record(selection, ['mode', 'resource', 'launchAuthority', 'approvalAuthority']);
  authorized(selection.mode === 'reduction-retention');
  const resource = validateRosterResource(selection.resource);
  const launch = bindAuthority(selection.launchAuthority, resource.binding.launchAuthorityId);
  const approval = bindAuthority(selection.approvalAuthority, resource.binding.approvalAuthorityId);
  authorized(launch.source as object !== approval.source && launch.owner !== approval.owner &&
    launch.owner !== approval.source && approval.owner !== launch.source);
  const host = new Retention(resource, launch, approval, options);
  facets.set(host.profile, host);
  return Object.freeze({ profile: host.profile, attach: () => host.attach(), prepareEnable: board => host.prepareEnable(board),
    enable: (board, permit) => host.enable(board, permit), seal: () => host.seal(), closeAfterJoin: outcome => host.closeAfterJoin(outcome),
  } satisfies RosterRetentionHost);
}

class Retention {
  readonly profile = Object.freeze({}) as RosterRetentionProfile;
  readonly #permit = Object.freeze({}) as RosterRetentionPermit;
  readonly #staged = new WeakMap<StagedRetentionReduction, StagedRosterReduction>();
  readonly #resource: ExistingRosterResource;
  readonly #launch: BoundAuthority<RosterLaunchObservation>;
  readonly #approval: BoundAuthority<RosterApprovalObservation>;
  readonly #excludedRoots: readonly string[];
  readonly #clock: () => number;
  readonly #onClosed: () => void;
  #phase: 'new' | 'draft' | 'live' | 'closed' = 'new';
  #busy = false;
  #fatal = false;
  #owner: object | undefined;
  #capture: Capture | undefined;
  #attachment: RosterConfigAttachment | undefined;
  #initial: AccessConfig | undefined;
  #prepared = false;
  #time = -Infinity;
  #close: RosterRetentionClose | undefined;

  constructor(resource: ExistingRosterResource, launch: BoundAuthority<RosterLaunchObservation>,
    approval: BoundAuthority<RosterApprovalObservation>, options: HostOptions) {
    this.#resource = resource;
    this.#launch = launch;
    this.#approval = approval;
    this.#excludedRoots = options.excludedRoots;
    this.#clock = options.now;
    this.#onClosed = options.onClosed;
  }

  #enter(): boolean {
    if (this.#busy) {
      this.#withdraw(true);
      return false;
    }
    if (!this.#isOpen()) return false;
    this.#busy = true;
    return true;
  }

  #isOpen(): boolean {
    return this.#phase !== 'closed';
  }

  seal(): void {
    this.#phase = 'closed';
    this.#capture = undefined;
    this.#initial = undefined;
    this.#attachment?.seal();
  }

  #withdraw(fatal: boolean): void {
    this.#fatal ||= fatal;
    if (this.#phase === 'closed') return;
    this.seal();
    // The facet is already closed, even if the trusted host's close callback throws.
    const onClosed = this.#onClosed;
    try { onClosed(); } catch { this.#fatal = true; }
  }

  #sample(capture: Capture): number | undefined {
    let time: number;
    const clock = this.#clock;
    try { time = clock(); } catch { this.#withdraw(true); return; }
    if (!Number.isFinite(time) || time < this.#time) {
      this.#withdraw(true);
      return;
    }
    this.#time = time;
    if (time < capture.start || time >= capture.deadline) {
      this.#withdraw(false);
      return;
    }
    if (this.#isOpen()) return time;
  }

  #observations(capture?: Capture) {
    let launch: RosterLaunchObservation | undefined;
    let approval: RosterApprovalObservation | undefined;
    let policy: AccessConfig | undefined;
    let failure: { error: unknown } | undefined;
    // Account for each source even if the other source fails or returns a denial.
    try {
      launch = readAuthority(this.#launch);
      authorized(launch !== undefined);
      if (launch !== capture?.launch) {
        checkObservation(launch, launchKeys, this.#launch, this.#resource);
        authorized(launch.operation === 'ordinary-start' && (launch.admission === 'open' || launch.admission === 'closed') &&
          (launch.custody === 'same-intact-resource' || launch.custody === 'copy-or-restore' || launch.custody === 'unknown') &&
          (launch.priorCustody === 'controlled-genesis-handoff' || launch.priorCustody === 'joined-clean-close-and-exit' ||
            launch.priorCustody === 'unconfirmed'));
      }
      remember(this.#launch, launch);
    } catch (error) { failure = { error }; }
    try {
      approval = readAuthority(this.#approval);
      authorized(approval !== undefined);
      if (approval !== capture?.approval) {
        checkObservation(approval, approvalKeys, this.#approval, this.#resource);
        policy = validateRosterPolicy(approval.config, this.#resource.binding);
        checkFrozenConfig(approval.config);
      }
      remember(this.#approval, approval);
    } catch (error) { failure ??= { error }; }
    if (failure) throw failure.error;
    checkSource(this.#launch);
    return { launch, approval, policy };
  }

  #recheck(capture: Capture): boolean {
    try {
      const { launch, approval } = this.#observations(capture);
      if (launch === capture.launch && approval === capture.approval && this.#sample(capture) !== undefined) return true;
    } catch { /* Unavailable or invalid authority is a withdrawal. */ }
    this.#withdraw(false);
    return false;
  }

  attach(): boolean {
    if (!this.#enter()) return false;
    try {
      authorized(this.#phase === 'new');
      const { launch, approval, policy } = this.#observations();
      authorized(launch && approval && policy);
      authorized(launch.operation === 'ordinary-start' && launch.admission === 'open' && launch.custody === 'same-intact-resource' &&
        (launch.priorCustody === 'controlled-genesis-handoff' || launch.priorCustody === 'joined-clean-close-and-exit'));
      const capture = { launch, approval, start: Math.max(launch.validFrom, approval.validFrom),
        deadline: Math.min(launch.validUntil, approval.validUntil) };
      if (!this.#recheck(capture)) return false;
      const attachment = this.#attachment = attachRosterResource(this.#resource, this.#excludedRoots);
      if (!this.#isOpen()) {
        attachment.seal();
        return false;
      }
      this.#capture = capture;
      this.#initial = intersectRosterPolicy(policy, attachment.ceiling);
      if (!this.#recheck(capture)) return false;
      this.#phase = 'draft';
      return true;
    } catch (error) {
      this.#withdraw(true);
      throw error instanceof RosterStorageError ? error : new RosterStorageError('unauthorized');
    } finally { this.#busy = false; }
  }

  bind(board: object, scope: BoardScope): RosterRetentionBoard {
    if (this.#busy || this.#phase !== 'draft' || this.#owner || !sameBoard(scope, this.#resource.binding)) {
      this.#withdraw(true);
      throw new RosterStorageError('unauthorized');
    }
    authorized(typeof board === 'object' && board !== null);
    this.#owner = board;
    const initialPolicy = () => {
      authorized(this.#phase === 'draft' && this.#initial);
      return this.#initial;
    };
    return Object.freeze({
      get initialPolicy() { return initialPolicy(); },
      matchesBinding: scope => sameBoard(scope, this.#resource.binding) && scope.issuer === this.#resource.binding.issuer &&
        scope.audience === this.#resource.binding.audience,
      inspect: () => this.#inspect(),
      finalTime: permit => this.#finalTime(permit),
      stage: (current, reduction) => this.#stage(current, reduction),
      checkpoint: stage => this.#checkpoint(stage),
      fail: () => this.#withdraw(true),
    } satisfies RosterRetentionBoard);
  }

  prepareEnable(board: object): RosterRetentionPermit | undefined {
    if (!this.#enter()) return;
    try {
      this.#prepared = this.#phase === 'draft' && this.#owner !== undefined && board === this.#owner &&
        this.#capture !== undefined && this.#recheck(this.#capture);
      if (this.#prepared) return this.#permit;
    } finally { this.#busy = false; }
  }

  enable(board: object, permit: RosterRetentionPermit): boolean {
    if (!this.#enter()) return false;
    try {
      const prepared = this.#prepared;
      this.#prepared = false;
      if (!prepared || this.#phase !== 'draft' || this.#owner === undefined || board !== this.#owner ||
          permit !== this.#permit || !this.#capture || this.#sample(this.#capture) === undefined) return false;
      this.#initial = undefined;
      this.#phase = 'live';
      return true;
    } finally { this.#busy = false; }
  }

  #inspect(): RosterRetentionPermit | undefined {
    if (!this.#enter()) return;
    try {
      if (this.#phase === 'live' && this.#capture && this.#recheck(this.#capture)) return this.#permit;
    } finally { this.#busy = false; }
  }

  #finalTime(permit: RosterRetentionPermit): number | undefined {
    if (!this.#enter()) return;
    try {
      if (this.#phase === 'live' && permit === this.#permit && this.#capture) return this.#sample(this.#capture);
    } finally { this.#busy = false; }
  }

  #stage(current: AccessConfig, reduction: RosterReduction) {
    if (!this.#enter()) return;
    try {
      if (this.#phase !== 'live' || !this.#attachment) return;
      const next = reduceRosterPolicy(current, reduction);
      if (!next) return;
      const staged = this.#attachment.stage(reduction);
      if (!staged) return;
      const checkpoint = Object.freeze({}) as StagedRetentionReduction;
      this.#staged.set(checkpoint, staged);
      return Object.freeze({ next, checkpoint });
    } finally { this.#busy = false; }
  }

  #checkpoint(stage: StagedRetentionReduction): RosterCheckpoint {
    if (this.#enter()) {
      try {
        const staged = this.#staged.get(stage);
        this.#staged.delete(stage);
        if (this.#phase === 'live' && staged && this.#attachment) {
          const result = this.#attachment.checkpoint(staged);
          if (result.kind === 'retained') return result;
        }
      } catch { /* Any post-effect failure requires a fatal close. */ }
      finally { this.#busy = false; }
    }
    this.#withdraw(true);
    return { kind: 'applied-unconfirmed-closed' };
  }

  closeAfterJoin(outcome: 'healthy' | 'unhealthy'): RosterRetentionClose {
    if (this.#busy) {
      this.#withdraw(true);
      throw new RosterStorageError('uncertain');
    }
    if (this.#close) return this.#close;
    this.seal();
    this.#busy = true;
    try {
      const result = this.#attachment?.closeAfterJoin(!this.#fatal && outcome === 'healthy' ? 'healthy' : 'unhealthy');
      this.#attachment = undefined;
      return this.#close = result === 'clean' ? Object.freeze({ kind: 'clean', receipt: Object.freeze({}) }) as RosterRetentionClose
        : Object.freeze({ kind: 'dirty' });
    } catch {
      return this.#close = Object.freeze({ kind: 'uncertain' });
    } finally { this.#busy = false; }
  }
}
