import { createHash } from 'node:crypto';
import { hasSubscribers } from 'node:diagnostics_channel';
import {
  closeSync, constants, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync,
  statfsSync, type BigIntStats,
} from 'node:fs';
import { dirname, isAbsolute, normalize } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { types } from 'node:util';
import type { AccessConfig, MembershipRole, SubjectId } from './config.js';

const protocol = 'desk-roster-retention/1';
const maxInteger = (1n << 63n) - 1n;
const bindingBytes = 16_384;
const policyBytes = 1_048_576;
const rosterLimit = 1_024;
const spaceLimit = 256;
const referenceLimit = 16_384;
const channelPath = /^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*)*(?![^])/u;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export interface RosterBinding {
  readonly tenantId: string;
  readonly installationId: string;
  readonly boardId: string;
  readonly issuer: string;
  readonly audience: string;
  readonly localDeploymentId: string;
  readonly launchAuthorityId: string;
  readonly approvalAuthorityId: string;
}

export interface ExistingRosterResource {
  readonly path: string;
  readonly generation: bigint;
  readonly binding: RosterBinding;
  /** Exact 16 bytes in lowercase hex. Identifies the resource; does not authorize use. */
  readonly resourceId: string;
}

/** The operator selects the exact resource identity before requesting independent genesis approval. */
export type RosterGenesisSelection = ExistingRosterResource;

export type RosterReduction =
  | { readonly kind: 'remove-member' | 'demote-admin'; readonly target: SubjectId }
  | { readonly kind: 'remove-audience' | 'remove-approver'; readonly spaceId: string; readonly target: SubjectId };

declare const stageBrand: unique symbol;
export type StagedRosterReduction = { readonly [stageBrand]: true };
export type RosterCheckpoint =
  | { readonly kind: 'retained'; readonly diskRevision: bigint }
  | { readonly kind: 'applied-unconfirmed-closed' };

/** Host-owned only: seal synchronously, then close only if owned work is known joined. */
export interface RosterConfigAttachment {
  readonly ceiling: AccessConfig;
  stage(reduction: RosterReduction): StagedRosterReduction | undefined;
  /** Only after the canonical local effect. A non-retained result requires actual fatal host close. */
  checkpoint(stage: StagedRosterReduction): RosterCheckpoint;
  seal(): void;
  closeAfterJoin(outcome: 'healthy' | 'unhealthy'): 'clean' | 'dirty';
}

type ErrorCode = 'invalid' | 'unauthorized' | 'resource' | 'journal-present' | 'format' | 'busy' | 'dirty' | 'unavailable' | 'uncertain';
export class RosterStorageError extends Error {
  constructor(readonly code: ErrorCode) {
    super(`Roster storage ${code}`);
    this.name = 'RosterStorageError';
  }
}

function requireThat(condition: unknown, code: ErrorCode = 'invalid'): asserts condition {
  if (!condition) throw new RosterStorageError(code);
}

function storageError(error: unknown, fallback: ErrorCode): RosterStorageError {
  if (error instanceof RosterStorageError) return error;
  if (error instanceof Error && 'code' in error && error.code === 'ERR_SQLITE_ERROR' &&
      'errcode' in error && typeof error.errcode === 'number' && (error.errcode & 255) === 5)
    return new RosterStorageError('busy');
  return new RosterStorageError(fallback);
}

function shape(value: unknown, keys: readonly string[], code: ErrorCode = 'invalid'): Record<string, unknown> {
  requireThat(typeof value === 'object' && value !== null && !types.isProxy(value), code);
  const proto = Object.getPrototypeOf(value);
  requireThat(proto === Object.prototype || proto === null, code);
  requireThat(Reflect.ownKeys(value).length === keys.length, code);
  for (const key of keys) {
    const field = Object.getOwnPropertyDescriptor(value, key);
    requireThat(field?.enumerable && 'value' in field, code);
  }
  return value as Record<string, unknown>;
}

function array(value: unknown, max: number): readonly unknown[] {
  requireThat(!types.isProxy(value) && Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype && value.length <= max);
  requireThat(Reflect.ownKeys(value).length === value.length + 1);
  for (let i = 0; i < value.length; i++) {
    const item = Object.getOwnPropertyDescriptor(value, i);
    requireThat(item?.enumerable && 'value' in item);
  }
  return value;
}

function tuple(value: unknown, size: number): readonly unknown[] {
  const items = array(value, size);
  requireThat(items.length === size);
  return items;
}

function string(value: unknown, max: number): string {
  requireThat(typeof value === 'string' && value.length > 0 && value.length <= max);
  return value;
}

function positiveInteger(value: unknown): value is bigint {
  return typeof value === 'bigint' && value > 0n && value <= maxInteger;
}

function advance(value: bigint): bigint {
  requireThat(value < maxInteger, 'unavailable');
  return value + 1n;
}

const bindingKeys = ['tenantId', 'installationId', 'boardId', 'issuer', 'audience', 'localDeploymentId', 'launchAuthorityId', 'approvalAuthorityId'] as const;

function encodeBinding(binding: RosterBinding): Buffer {
  const result = Buffer.from(JSON.stringify([1, ...bindingKeys.map(key => binding[key])]));
  requireThat(result.length <= bindingBytes);
  return result;
}

function checkedBinding(input: unknown): RosterBinding {
  const source = shape(input, bindingKeys);
  const binding = Object.freeze({
    tenantId: string(source.tenantId, bindingBytes), installationId: string(source.installationId, bindingBytes),
    boardId: string(source.boardId, bindingBytes), issuer: string(source.issuer, bindingBytes),
    audience: string(source.audience, bindingBytes), localDeploymentId: string(source.localDeploymentId, bindingBytes),
    launchAuthorityId: string(source.launchAuthorityId, bindingBytes), approvalAuthorityId: string(source.approvalAuthorityId, bindingBytes),
  });
  requireThat(binding.launchAuthorityId !== binding.approvalAuthorityId);
  encodeBinding(binding);
  return binding;
}

function canonicalPath(input: unknown): string {
  const path = string(input, 4096);
  requireThat(isAbsolute(path) && normalize(path) === path && (path === '/' || !path.endsWith('/')) &&
    !path.includes('\0') && path.isWellFormed() && Buffer.byteLength(path) < 4096, 'resource');
  return path;
}

function checkedSelection(source: Record<string, unknown>): Omit<ExistingRosterResource, 'resourceId'> {
  requireThat(positiveInteger(source.generation));
  return Object.freeze({ path: canonicalPath(source.path), generation: source.generation, binding: checkedBinding(source.binding) });
}

export function validateRosterResource(resource: ExistingRosterResource): ExistingRosterResource {
  const source = shape(resource, ['path', 'generation', 'binding', 'resourceId']);
  requireThat(typeof source.resourceId === 'string' && source.resourceId.length === 32 && !/[^0-9a-f]/u.test(source.resourceId));
  return Object.freeze({ ...checkedSelection(source), resourceId: source.resourceId });
}

type Pair = readonly [issuer: string, subject: string];
type Entry = readonly [issuer: string, subject: string, role: MembershipRole];
type Space = readonly [id: string, audience: Pair[], approvers: Pair[]];
type Payload = readonly [1, Entry[], Space[]];

const order = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const tupleOrder = (a: Pair | Entry, b: Pair | Entry) => order(a[0], b[0]) || order(a[1], b[1]);
const same = (a: SubjectId, b: SubjectId) => a.issuer === b.issuer && a.subject === b.subject;
const identity = (pair: Pair | Entry): SubjectId => Object.freeze({ issuer: pair[0], subject: pair[1] });

class Tuples<T> {
  readonly #issuers = new Map<string, Map<string, T>>();

  get(issuer: string, subject: string): T | undefined {
    return this.#issuers.get(issuer)?.get(subject);
  }

  insert(issuer: string, subject: string, value: T): void {
    let subjects = this.#issuers.get(issuer);
    if (!subjects) this.#issuers.set(issuer, subjects = new Map());
    requireThat(!subjects.has(subject));
    subjects.set(subject, value);
  }
}

class CodecBounds {
  #remainingRefs = referenceLimit;
  #remainingTextBytes: number | undefined;

  constructor(persistent = false) {
    this.#remainingTextBytes = persistent ? policyBytes : undefined;
  }

  #text(input: unknown, max: number): string {
    const remaining = this.#remainingTextBytes;
    const result = string(input, remaining === undefined ? max : Math.min(max, remaining));
    // Bound aggregate work before serializing a proposed ceiling; ordinary A is only structurally bounded.
    if (remaining !== undefined) {
      this.#remainingTextBytes = remaining - Buffer.byteLength(JSON.stringify(result));
      requireThat(this.#remainingTextBytes >= 0);
    }
    return result;
  }

  refs(input: unknown): readonly unknown[] {
    const refs = array(input, this.#remainingRefs);
    this.#remainingRefs -= refs.length;
    return refs;
  }

  pair(issuer: unknown, subject: unknown): Pair {
    return [this.#text(issuer, policyBytes), this.#text(subject, 255)];
  }

  space(input: unknown): string {
    const id = this.#text(input, 2048);
    requireThat(channelPath.test(id));
    return id;
  }
}

function role(input: unknown): MembershipRole {
  requireThat(input === 'admin' || input === 'member');
  return input;
}

function readPayload(input: unknown): Payload {
  const decoded = tuple(input, 3);
  requireThat(decoded[0] === 1);
  const bounds = new CodecBounds();
  const roster = array(decoded[1], rosterLimit);
  const spaces = array(decoded[2], spaceLimit);
  const refs = (input: unknown) => bounds.refs(input).map(item => {
    const [issuer, subject] = tuple(item, 2);
    return bounds.pair(issuer, subject);
  });
  return [1, roster.map(item => {
    const [issuer, subject, designation] = tuple(item, 3);
    return [...bounds.pair(issuer, subject), role(designation)];
  }), spaces.map(item => {
    const [id, audience, approvers] = tuple(item, 3);
    return [bounds.space(id), refs(audience), refs(approvers)];
  })];
}

function policyPayload(input: unknown, binding: RosterBinding, persistent = false): Payload {
  const policy = shape(input, ['tenantId', 'installationId', 'boardId', 'roster', 'spaces']);
  requireThat(policy.tenantId === binding.tenantId && policy.installationId === binding.installationId && policy.boardId === binding.boardId);
  const bounds = new CodecBounds(persistent);
  const roster = array(policy.roster, rosterLimit);
  const spaces = array(policy.spaces, spaceLimit);
  const pair = (input: unknown) => {
    const id = shape(input, ['issuer', 'subject']);
    return bounds.pair(id.issuer, id.subject);
  };
  return [1, roster.map(item => {
    const entry = shape(item, ['identity', 'role']);
    return [...pair(entry.identity), role(entry.role)];
  }), spaces.map(item => {
    const space = shape(item, ['id', 'audience', 'approvers']);
    return [bounds.space(space.id), bounds.refs(space.audience).map(pair), bounds.refs(space.approvers).map(pair)];
  })];
}

function canonicalize(payload: Payload): void {
  const [, roster, spaces] = payload;
  const members = new Tuples<true>();
  roster.sort(tupleOrder);
  for (const [issuer, subject] of roster) members.insert(issuer, subject, true);
  spaces.sort((a, b) => order(a[0], b[0]));
  let previous: string | undefined;
  for (const [id, audience, approvers] of spaces) {
    requireThat(id !== previous);
    previous = id;
    const readers = new Tuples<true>();
    audience.sort(tupleOrder);
    approvers.sort(tupleOrder);
    for (const [issuer, subject] of audience) {
      requireThat(members.get(issuer, subject));
      readers.insert(issuer, subject, true);
    }
    let last: Pair | undefined;
    for (const pair of approvers) {
      requireThat(readers.get(...pair) && (!last || tupleOrder(last, pair) !== 0));
      last = pair;
    }
  }
}

function requireCapacity(bytes: Buffer, admins: number, code: ErrorCode = 'invalid'): void {
  // Each remaining admin can add one byte on demotion; the other reductions cannot grow the encoding.
  requireThat(bytes.length + admins <= policyBytes, code);
}

function ceilingBytes(payload: Payload): Buffer {
  const bytes = Buffer.from(JSON.stringify(payload));
  requireCapacity(bytes, payload[1].reduce((count, entry) => count + Number(entry[2] === 'admin'), 0));
  return bytes;
}

function ownPolicy(payload: Payload, binding: RosterBinding): AccessConfig {
  const [, roster, spaces] = payload;
  return Object.freeze({
    tenantId: binding.tenantId, installationId: binding.installationId, boardId: binding.boardId,
    roster: Object.freeze(roster.map(entry => Object.freeze({ identity: identity(entry), role: entry[2] }))),
    spaces: Object.freeze(spaces.map(([id, audience, approvers]) => Object.freeze({
      id, audience: Object.freeze(audience.map(identity)), approvers: Object.freeze(approvers.map(identity)),
    }))),
  });
}

export function validateRosterPolicy(config: AccessConfig, binding: RosterBinding): AccessConfig {
  const ownedBinding = checkedBinding(binding);
  const payload = policyPayload(config, ownedBinding);
  canonicalize(payload);
  return ownPolicy(payload, ownedBinding);
}

function checkedReduction(input: unknown): RosterReduction {
  requireThat(typeof input === 'object' && input !== null && !types.isProxy(input));
  const kind = Object.getOwnPropertyDescriptor(input, 'kind')?.value as unknown;
  const bounds = new CodecBounds();
  const target = (value: unknown) => {
    const fields = shape(value, ['issuer', 'subject']);
    return identity(bounds.pair(fields.issuer, fields.subject));
  };
  switch (kind) {
    case 'remove-member':
    case 'demote-admin': return { kind, target: target(shape(input, ['kind', 'target']).target) };
    case 'remove-audience':
    case 'remove-approver': {
      const fields = shape(input, ['kind', 'target', 'spaceId']);
      return { kind, spaceId: bounds.space(fields.spaceId), target: target(fields.target) };
    }
    default: throw new RosterStorageError('invalid');
  }
}

/** Pure exact reduction of a previously owned policy. Caller owns authorization and final publication. */
export function reduceRosterPolicy(config: AccessConfig, input: RosterReduction): AccessConfig | undefined {
  const reduction = checkedReduction(input);
  const { target, kind } = reduction;
  const entry = config.roster.find(item => same(item.identity, target));
  if (!entry) return undefined;
  const without = (ids: readonly SubjectId[]) => Object.freeze(ids.filter(id => !same(id, target)));
  switch (kind) {
    case 'demote-admin':
      return entry.role !== 'admin' ? undefined : Object.freeze({ ...config,
        roster: Object.freeze(config.roster.map(item => item === entry ? Object.freeze({ identity: item.identity, role: 'member' as const }) : item)),
      });
    case 'remove-member':
      return Object.freeze({ ...config, roster: Object.freeze(config.roster.filter(item => item !== entry)),
        spaces: Object.freeze(config.spaces.map(space => space.audience.some(id => same(id, target)) ? Object.freeze({
          id: space.id, audience: without(space.audience), approvers: without(space.approvers),
        }) : space)),
      });
    case 'remove-audience':
    case 'remove-approver': {
      const space = config.spaces.find(item => item.id === reduction.spaceId);
      const ids = kind === 'remove-audience' ? space?.audience : space?.approvers;
      if (!space || !ids?.some(id => same(id, target))) return undefined;
      const next = Object.freeze({ id: space.id,
        audience: kind === 'remove-audience' ? without(space.audience) : space.audience, approvers: without(space.approvers),
      });
      return Object.freeze({ ...config, spaces: Object.freeze(config.spaces.map(item => item === space ? next : item)) });
    }
  }
}

/** Both inputs must be owned, validated policies for the same binding. */
export function intersectRosterPolicy(approval: AccessConfig, ceiling: AccessConfig): AccessConfig {
  requireThat(approval.tenantId === ceiling.tenantId && approval.installationId === ceiling.installationId && approval.boardId === ceiling.boardId);
  const members = new Tuples<MembershipRole>();
  for (const { identity, role } of ceiling.roster) members.insert(identity.issuer, identity.subject, role);
  const roster = approval.roster.flatMap(entry => {
    const retainedRole = members.get(entry.identity.issuer, entry.identity.subject);
    return retainedRole === undefined ? [] : [retainedRole === 'member' && entry.role === 'admin'
      ? Object.freeze({ identity: entry.identity, role: retainedRole }) : entry];
  });
  const byId = new Map(ceiling.spaces.map(space => [space.id, space]));
  const intersection = (a: readonly SubjectId[], b: readonly SubjectId[]) => {
    const ids = new Tuples<true>();
    for (const id of b) ids.insert(id.issuer, id.subject, true);
    return Object.freeze(a.filter(id => ids.get(id.issuer, id.subject)));
  };
  const spaces = approval.spaces.flatMap(space => {
    const retained = byId.get(space.id);
    return retained ? [Object.freeze({ id: space.id,
      audience: intersection(space.audience, retained.audience), approvers: intersection(space.approvers, retained.approvers),
    })] : [];
  });
  return Object.freeze({ ...approval, roster: Object.freeze(roster), spaces: Object.freeze(spaces) });
}

const ddl = `CREATE TABLE roster_head (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  protocol TEXT NOT NULL CHECK (protocol = 'desk-roster-retention/1'),
  binding BLOB NOT NULL,
  resource_id BLOB NOT NULL CHECK (length(resource_id) = 16),
  generation INTEGER NOT NULL CHECK (generation > 0),
  revision INTEGER NOT NULL CHECK (revision > 0),
  attach_seq INTEGER NOT NULL CHECK (attach_seq >= 0),
  status TEXT NOT NULL CHECK (status IN ('active','quarantined','retired')),
  run_state TEXT NOT NULL CHECK (run_state IN ('clean','running')),
  ceiling BLOB NOT NULL CHECK (length(ceiling) BETWEEN 1 AND 1048576),
  ceiling_hash BLOB NOT NULL CHECK (length(ceiling_hash) = 32)
) STRICT`;
const columns = [
  ['singleton', 'INTEGER'], ['protocol', 'TEXT'], ['binding', 'BLOB'], ['resource_id', 'BLOB'],
  ['generation', 'INTEGER'], ['revision', 'INTEGER'], ['attach_seq', 'INTEGER'], ['status', 'TEXT'],
  ['run_state', 'TEXT'], ['ceiling', 'BLOB'], ['ceiling_hash', 'BLOB'],
] as const;
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest();

interface Head {
  readonly revision: bigint;
  readonly attachSeq: bigint;
  readonly runState: 'clean' | 'running';
  readonly bytes: Buffer;
  readonly hash: Buffer;
  readonly config: AccessConfig;
}

function usableInstrumentation(): void {
  requireThat(!hasSubscribers('sqlite.db.query'), 'unavailable');
}

function configure(db: DatabaseSync): void {
  const pragma = (name: string) => db.prepare(`PRAGMA ${name}`).get()?.[name];
  requireThat(pragma('journal_mode') === 'delete', 'format');
  requireThat(db.prepare('PRAGMA journal_mode=DELETE').get()?.journal_mode === 'delete', 'format');
  requireThat(db.prepare('PRAGMA locking_mode=EXCLUSIVE').get()?.locking_mode === 'exclusive', 'format');
  db.exec('PRAGMA synchronous=EXTRA; PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=0');
  requireThat(pragma('synchronous') === 3n && pragma('locking_mode') === 'exclusive' && pragma('trusted_schema') === 0n &&
    pragma('foreign_keys') === 1n && db.prepare('PRAGMA busy_timeout').get()?.timeout === 0n, 'format');
}

function validateSchema(db: DatabaseSync): void {
  requireThat(db.prepare('PRAGMA application_id').get()?.application_id === 0x44525231n &&
    db.prepare('PRAGMA user_version').get()?.user_version === 1n, 'format');
  const objects = db.prepare(`SELECT type='table' AND name='roster_head' AND tbl_name='roster_head' AND sql=? AS exact
    FROM main.sqlite_schema LIMIT 2`).all(ddl);
  requireThat(objects.length === 1 && objects[0]?.exact === 1n, 'format');
  const observed = db.prepare("PRAGMA main.table_xinfo('roster_head')").all();
  requireThat(observed.length === columns.length && columns.every(([name, type], i) => {
    const c = observed[i];
    return c && c.cid === BigInt(i) && c.name === name && c.type === type && c.notnull === (i === 0 ? 0n : 1n) &&
      c.dflt_value === null && c.pk === (i === 0 ? 1n : 0n) && c.hidden === 0n;
  }), 'format');
}

function blob(value: unknown): Buffer {
  requireThat(value instanceof Uint8Array, 'format');
  return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
}

class HeadQueries {
  readonly #binding: Buffer;
  readonly #resourceId: Buffer;
  readonly #metadata: StatementSync;
  readonly #read: StatementSync;
  readonly #exact: StatementSync;
  readonly #attach: StatementSync;
  readonly #checkpoint: StatementSync;
  readonly #clean: StatementSync;

  constructor(db: DatabaseSync, readonly resource: ExistingRosterResource) {
    this.#binding = encodeBinding(resource.binding);
    this.#resourceId = Buffer.from(resource.resourceId, 'hex');
    this.#metadata = db.prepare(`SELECT singleton=1 AND protocol='${protocol}'
      AND typeof(binding)='blob' AND length(binding) BETWEEN 1 AND ${bindingBytes}
      AND typeof(resource_id)='blob' AND length(resource_id)=16
      AND typeof(ceiling)='blob' AND length(ceiling) BETWEEN 1 AND ${policyBytes}
      AND typeof(ceiling_hash)='blob' AND length(ceiling_hash)=32
      AND generation=? AND typeof(generation)='integer' AND typeof(attach_seq)='integer'
      AND typeof(revision)='integer' AND (run_state='clean' OR run_state='running')
      AND status IN ('active','quarantined','retired') AS compatible,
      status='active' AS active, run_state='clean' AS clean,
      CASE typeof(revision) WHEN 'integer' THEN revision END AS revision,
      CASE typeof(attach_seq) WHEN 'integer' THEN attach_seq END AS attach_seq
      FROM main.roster_head LIMIT 2`);
    this.#read = db.prepare('SELECT binding, resource_id, ceiling, ceiling_hash FROM main.roster_head WHERE singleton=1');
    const predicate = `singleton=1 AND protocol='${protocol}' AND binding=? AND resource_id=? AND generation=?
      AND revision=? AND attach_seq=? AND status='active' AND run_state=? AND ceiling=? AND ceiling_hash=?`;
    this.#exact = db.prepare(`SELECT 1 AS exact FROM main.roster_head WHERE ${predicate}`);
    this.#attach = db.prepare(`UPDATE main.roster_head SET revision=?, attach_seq=?, run_state='running' WHERE ${predicate}`);
    this.#checkpoint = db.prepare(`UPDATE main.roster_head SET revision=?, ceiling=?, ceiling_hash=? WHERE ${predicate}`);
    this.#clean = db.prepare(`UPDATE main.roster_head SET revision=?, run_state='clean' WHERE ${predicate}`);
  }

  readClean(): Head {
    const rows = this.#metadata.all(this.resource.generation);
    const metadata = rows[0];
    requireThat(rows.length === 1 && metadata?.compatible === 1n && positiveInteger(metadata.revision) &&
      typeof metadata.attach_seq === 'bigint' && metadata.attach_seq >= 0n, 'format');
    const row = this.#read.get();
    requireThat(row && this.#binding.equals(blob(row.binding)) && this.#resourceId.equals(blob(row.resource_id)), 'format');
    requireThat(metadata.active === 1n && metadata.clean === 1n, 'dirty');
    const bytes = blob(row.ceiling), hash = blob(row.ceiling_hash);
    requireThat(hash.equals(sha256(bytes)), 'format');
    let payload: Payload;
    try {
      payload = readPayload(JSON.parse(utf8.decode(bytes)) as unknown);
      canonicalize(payload);
      requireThat(bytes.equals(ceilingBytes(payload)), 'format');
    } catch {
      throw new RosterStorageError('format');
    }
    return { revision: metadata.revision, attachSeq: metadata.attach_seq, runState: 'clean', bytes, hash,
      config: ownPolicy(payload, this.resource.binding) };
  }

  #values(head: Head) {
    return [this.#binding, this.#resourceId, this.resource.generation, head.revision,
      head.attachSeq, head.runState, head.bytes, head.hash] as const;
  }

  verify(head: Head): void {
    requireThat(this.#exact.get(...this.#values(head))?.exact === 1n, 'unavailable');
  }

  transition(kind: 'attach' | 'checkpoint' | 'clean', old: Head, next: Head): void {
    const values = this.#values(old);
    const result = kind === 'attach' ? this.#attach.run(next.revision, next.attachSeq, ...values)
      : kind === 'checkpoint' ? this.#checkpoint.run(next.revision, next.bytes, next.hash, ...values)
      : this.#clean.run(next.revision, ...values);
    requireThat(result.changes === 1n, 'unavailable');
    this.verify(next);
  }
}

function stat(path: string): BigIntStats | undefined {
  return lstatSync(path, { bigint: true, throwIfNoEntry: false });
}

function sameInode(a: BigIntStats, b: BigIntStats): boolean {
  return a.dev === b.dev && a.ino === b.ino;
}

function isPrivateFile(entry: BigIntStats, uid: bigint): boolean {
  return entry.isFile() && entry.nlink === 1n && entry.uid === uid && (entry.mode & 0o7777n) === 0o600n;
}

function under(path: string, root: string): boolean {
  return path === root || path.startsWith(root === '/' ? root : `${root}/`);
}

function verifyExt4(path: string): void {
  // statfs shares a magic number with ext2/ext3, so also inspect the current mount namespace.
  let mount: { path: string; type: string | undefined; source: string | undefined } | undefined;
  for (const line of readFileSync('/proc/self/mountinfo', 'utf8').split('\n')) {
    const [left, right] = line.split(' - ', 2);
    const field = left?.split(' ')[4];
    if (!field || !right) continue;
    const root = field.replace(/\\([0-7]{3})/gu, (_match, octal: string) => String.fromCharCode(Number.parseInt(octal, 8)));
    if (under(path, root) && (!mount || root.length >= mount.path.length)) {
      const [type, source] = right.split(' ');
      mount = { path: root, type, source };
    }
  }
  requireThat(mount?.type === 'ext4' && mount.source?.startsWith('/dev/') && statfsSync(path).type === 0xef53, 'resource');
}

class DiskPath {
  readonly #uid: bigint;
  readonly #ancestors = new Map<string, BigIntStats>();
  readonly directory: string;
  #file: BigIntStats | undefined;

  constructor(readonly path: string, excludedRoots: readonly string[], genesis: boolean) {
    requireThat(process.platform === 'linux' && process.umask() === 0o077 && process.geteuid, 'resource');
    this.#uid = BigInt(process.geteuid());
    this.directory = dirname(path);
    requireThat(this.directory !== '/' && path !== '/' && !/(?:-journal|-wal|-shm)$/u.test(path), 'resource');
    const roots = array(excludedRoots, 64);
    requireThat(roots.length > 0, 'resource');
    for (const root of roots) {
      const excluded = canonicalPath(root);
      const assertDisjoint = (candidate: string) =>
        requireThat(!under(this.directory, candidate) && !under(candidate, this.directory), 'resource');
      assertDisjoint(excluded);
      if (stat(excluded)) assertDisjoint(realpathSync(excluded));
    }
    const first = genesis ? dirname(this.directory) : this.directory;
    for (let parent = first;; parent = dirname(parent)) {
      const entry = stat(parent);
      requireThat(entry && this.#safeDirectory(parent, entry), 'resource');
      this.#ancestors.set(parent, entry);
      if (parent === '/') break;
    }
    verifyExt4(first);
    if (genesis) requireThat(stat(this.directory) === undefined, 'resource');
    else this.#rememberFile(true);
  }

  #safeDirectory(path: string, entry: BigIntStats): boolean {
    if (!entry.isDirectory()) return false;
    if (path === this.directory) return entry.uid === this.#uid && (entry.mode & 0o7777n) === 0o700n;
    return (entry.uid === 0n || entry.uid === this.#uid) &&
      ((entry.mode & 0o022n) === 0n || (entry.uid === 0n && (entry.mode & 0o1000n) !== 0n));
  }

  #rememberFile(preopen = false): void {
    const file = stat(this.path);
    requireThat(file && isPrivateFile(file, this.#uid), 'resource');
    this.#file = file;
    this.verify(false, preopen);
  }

  prepareCreate(): void {
    this.#verifyAncestors();
    verifyExt4(dirname(this.directory));
  }

  create(): void {
    mkdirSync(this.directory, { mode: 0o700 });
    const directory = stat(this.directory);
    requireThat(directory && this.#safeDirectory(this.directory, directory), 'resource');
    this.#ancestors.set(this.directory, directory);
    closeSync(openSync(this.path, 'wx', 0o600));
    this.#rememberFile();
  }

  #verifyAncestors(): void {
    requireThat(process.umask() === 0o077, 'resource');
    for (const [path, initial] of this.#ancestors) {
      const current = stat(path);
      requireThat(current && this.#safeDirectory(path, current) && sameInode(initial, current), 'resource');
    }
  }

  verify(owned: boolean, preopen = false): void {
    this.#verifyAncestors();
    const file = stat(this.path);
    requireThat(file && this.#file && isPrivateFile(file, this.#uid) && sameInode(this.#file, file), 'resource');
    const directory = this.#ancestors.get(this.directory);
    requireThat(directory && file.dev === directory.dev && realpathSync(this.path) === this.path, 'resource');
    requireThat(!stat(`${this.path}-wal`) && !stat(`${this.path}-shm`), 'resource');
    const journal = stat(`${this.path}-journal`);
    requireThat(!journal || (owned && journal.dev === file.dev && isPrivateFile(journal, this.#uid)),
      preopen ? 'journal-present' : 'resource');
  }

  flushGenesis(): void {
    for (const [path, directory] of [[this.path, false], [this.directory, true], [dirname(this.directory), true]] as const) {
      const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | (directory ? constants.O_DIRECTORY : 0));
      try { fsyncSync(fd); } finally { closeSync(fd); }
    }
    this.verify(false);
  }
}

function connect(path: string): DatabaseSync {
  usableInstrumentation();
  return new DatabaseSync(path, { timeout: 0, readBigInts: true, enableForeignKeyConstraints: true,
    enableDoubleQuotedStringLiterals: false, allowExtension: false, defensive: true });
}

function rollback(db: DatabaseSync): void {
  if (db.isTransaction) {
    usableInstrumentation();
    db.exec('ROLLBACK');
  }
}

function failedOpen(db: DatabaseSync | undefined, error: unknown): never {
  if (db) {
    let uncertain = false;
    try { rollback(db); } catch { uncertain = true; }
    try { db.close(); } catch { uncertain = true; }
    if (uncertain) throw new RosterStorageError('uncertain');
  }
  throw storageError(error, 'unavailable');
}

class Attachment implements RosterConfigAttachment {
  readonly #staged = new WeakMap<StagedRosterReduction, { previous: Head; next: Head }>();
  readonly #db: DatabaseSync;
  readonly #queries: HeadQueries;
  readonly #disk: DiskPath;
  #head: Head;
  #sealed = false;
  #uncertain = false;
  #operating = false;
  #closed: 'clean' | 'dirty' | 'uncertain' | undefined;

  constructor(db: DatabaseSync, queries: HeadQueries, disk: DiskPath, head: Head) {
    this.#db = db;
    this.#queries = queries;
    this.#disk = disk;
    this.#head = head;
    Object.freeze(this);
  }

  get ceiling(): AccessConfig { return this.#head.config; }

  stage(reduction: RosterReduction): StagedRosterReduction | undefined {
    if (this.#operating) this.#invalidate();
    requireThat(!this.#sealed && !this.#closed && !this.#uncertain, 'unavailable');
    const config = reduceRosterPolicy(this.#head.config, reduction);
    if (!config) return undefined;
    const revision = advance(this.#head.revision);
    advance(revision); // Reserve a representable clean transition as well.
    const pair = ({ issuer, subject }: SubjectId) => [issuer, subject];
    // The four deltas preserve canonical order, scope, cardinality and nesting.
    let admins = 0;
    const bytes = Buffer.from(JSON.stringify([1, config.roster.map(({ identity, role }) => {
      if (role === 'admin') admins++;
      return [...pair(identity), role];
    }), config.spaces.map(({ id, audience, approvers }) => [id, audience.map(pair), approvers.map(pair)])]));
    requireCapacity(bytes, admins, 'unavailable');
    const stage = Object.freeze({}) as StagedRosterReduction;
    this.#staged.set(stage, { previous: this.#head, next: { ...this.#head, revision, config, bytes, hash: sha256(bytes) } });
    return stage;
  }

  #invalidate(): void {
    this.#sealed = true;
    this.#uncertain = true;
  }

  #commit(kind: 'checkpoint' | 'clean', next: Head): void {
    usableInstrumentation();
    this.#disk.verify(true);
    this.#db.exec('BEGIN IMMEDIATE');
    this.#queries.transition(kind, this.#head, next);
    requireThat(!this.#uncertain, 'uncertain');
    this.#disk.verify(true);
    this.#db.exec('COMMIT');
    requireThat(!this.#db.isTransaction && !this.#uncertain, 'uncertain');
    this.#disk.verify(true);
    this.#head = next;
  }

  checkpoint(stage: StagedRosterReduction): RosterCheckpoint {
    const staged = this.#staged.get(stage);
    this.#staged.delete(stage);
    if (this.#sealed || this.#uncertain || this.#closed || this.#operating || !staged || staged.previous !== this.#head) {
      this.#invalidate();
      return { kind: 'applied-unconfirmed-closed' };
    }
    this.#operating = true;
    try {
      this.#commit('checkpoint', staged.next);
      return { kind: 'retained', diskRevision: staged.next.revision };
    } catch {
      this.#invalidate();
      try { rollback(this.#db); } catch { /* Keep the original running fence; close only after join. */ }
      return { kind: 'applied-unconfirmed-closed' };
    } finally {
      this.#operating = false;
    }
  }

  seal(): void {
    this.#sealed = true;
    if (this.#operating) this.#invalidate();
  }

  closeAfterJoin(outcome: 'healthy' | 'unhealthy'): 'clean' | 'dirty' {
    this.seal();
    if (this.#operating || this.#closed === 'uncertain') throw new RosterStorageError('uncertain');
    if (this.#closed) return this.#closed;
    this.#operating = true;
    let result: 'clean' | 'dirty' | 'uncertain' = 'dirty';
    try {
      if (outcome === 'healthy' && !this.#uncertain) {
        this.#commit('clean', { ...this.#head, revision: advance(this.#head.revision), runState: 'clean' });
        result = 'clean';
      } else {
        rollback(this.#db);
      }
    } catch {
      result = 'uncertain';
      try { rollback(this.#db); } catch { /* Still uncertain; native close is attempted below. */ }
    }
    try {
      this.#db.close();
      this.#disk.verify(false);
    } catch {
      result = 'uncertain';
    } finally {
      this.#operating = false;
    }
    this.#closed = result;
    if (result === 'uncertain') throw new RosterStorageError('uncertain');
    return result;
  }
}

/** Existing only. Host must establish independent current G/A, known custody and prior clean handoff first. */
export function attachRosterResource(selection: ExistingRosterResource, excludedRoots: readonly string[]): RosterConfigAttachment {
  let db: DatabaseSync | undefined;
  try {
    const resource = validateRosterResource(selection);
    const disk = new DiskPath(resource.path, excludedRoots, false);
    db = connect(resource.path);
    disk.verify(false);
    configure(db);
    db.exec('BEGIN EXCLUSIVE');
    validateSchema(db);
    const queries = new HeadQueries(db, resource);
    const previous = queries.readClean();
    const revision = advance(previous.revision);
    advance(revision); // Start only if a healthy close can still be represented.
    const running: Head = { ...previous, revision, attachSeq: advance(previous.attachSeq), runState: 'running' };
    queries.transition('attach', previous, running);
    disk.verify(true);
    db.exec('COMMIT');
    requireThat(!db.isTransaction, 'uncertain');
    disk.verify(true);
    return new Attachment(db, queries, disk, running);
  } catch (error) {
    return failedOpen(db, error);
  }
}

interface GenesisIssued {
  readonly owner: object;
  readonly id: string;
  readonly revision: bigint;
  /** Both bounds and the trusted clock use epoch milliseconds, with an exclusive upper bound. */
  readonly validFrom: number;
  readonly validUntil: number;
}

interface GenesisClaim extends GenesisIssued {
  readonly operation: 'genesis';
  readonly protocol: typeof protocol;
  readonly nonce: string;
  readonly selection: RosterGenesisSelection;
}

export interface RosterGenesisLaunchObservation extends GenesisClaim {
  readonly admission: 'closed';
  readonly provenance: 'never-provisioned';
  readonly oldWorkExcluded: true;
}

export interface RosterGenesisApprovalObservation extends GenesisClaim {
  readonly ceiling: AccessConfig;
  readonly administrator: SubjectId;
}

export interface RosterGenesisEligibilityObservation extends GenesisIssued {
  readonly installationId: string;
  readonly teamId: string;
  readonly administrator: SubjectId;
  readonly eligible: true;
}

export interface RosterGenesisAuthority {
  readonly now: () => number;
  readonly nonce: string;
  readonly launch: {
    readonly owner: object;
    readonly id: string;
    current(selection: RosterGenesisSelection): RosterGenesisLaunchObservation | undefined;
  };
  readonly approval: {
    readonly owner: object;
    readonly id: string;
    current(selection: RosterGenesisSelection): RosterGenesisApprovalObservation | undefined;
  };
  readonly eligibilityAuthority: {
    readonly owner: object;
    readonly id: string;
    readonly teamId: string;
    current(administrator: SubjectId, binding: RosterBinding): RosterGenesisEligibilityObservation | undefined;
  };
}

function sameSelection(value: unknown, selection: RosterGenesisSelection): boolean {
  const claim = validateRosterResource(value as ExistingRosterResource);
  return claim.path === selection.path && claim.generation === selection.generation && claim.resourceId === selection.resourceId &&
    bindingKeys.every(key => claim.binding[key] === selection.binding[key]);
}

function checkedGenesisAdmin(value: unknown): SubjectId {
  const id = shape(value, ['issuer', 'subject'], 'unauthorized');
  return identity([string(id.issuer, policyBytes), string(id.subject, 255)]);
}

type GenesisDuty = 'launch' | 'approval' | 'eligibility';
interface GenesisProof {
  readonly revision: bigint;
  readonly validFrom: number;
  readonly validUntil: number;
  readonly content: string;
  readonly bytes?: Buffer;
}

interface StagedGenesis {
  readonly now: RosterGenesisAuthority['now'];
  readonly g: GenesisProof;
  readonly a: GenesisProof;
  readonly t: GenesisProof;
  readonly bytes: Buffer;
  recheck(): void;
}

const issuedKeys = ['owner', 'id', 'revision', 'validFrom', 'validUntil'] as const;
const claimKeys = [...issuedKeys, 'operation', 'protocol', 'nonce', 'selection'] as const;
const genesisClocks = new WeakMap<RosterGenesisAuthority['now'], number>();
const genesisSources = new WeakMap<object, { readonly duty: GenesisDuty; readonly id: string; readonly proof: GenesisProof }>();

function sameProof(a: GenesisProof, b: GenesisProof): boolean {
  return a.revision === b.revision && a.validFrom === b.validFrom && a.validUntil === b.validUntil && a.content === b.content &&
    (a.bytes ? b.bytes !== undefined && a.bytes.equals(b.bytes) : b.bytes === undefined);
}

function rememberProof(
  source: { readonly owner: object; readonly id: string }, duty: GenesisDuty, observation: Record<string, unknown>,
  content: readonly unknown[], bytes?: Buffer,
): GenesisProof {
  const { revision, validFrom, validUntil } = observation;
  const { owner, id } = source;
  requireThat(observation.owner === owner && observation.id === id && positiveInteger(revision) &&
    typeof validFrom === 'number' && Number.isFinite(validFrom) &&
    typeof validUntil === 'number' && Number.isFinite(validUntil) && validFrom < validUntil, 'unauthorized');
  const proof = { revision, validFrom, validUntil, content: JSON.stringify(content), ...(bytes && { bytes }) };
  const previous = genesisSources.get(owner);
  requireThat(!previous || (previous.id === id && previous.duty === duty &&
    (revision > previous.proof.revision || sameProof(previous.proof, proof))), 'unauthorized');
  if (!previous || revision > previous.proof.revision) genesisSources.set(owner, { duty, id, proof });
  return proof;
}

function sampleGenesisClock(now: RosterGenesisAuthority['now']): number {
  const t = now();
  const previous = genesisClocks.get(now);
  requireThat(Number.isFinite(t) && (previous === undefined || t >= previous), 'unauthorized');
  genesisClocks.set(now, t);
  return t;
}

function currentAt(proof: GenesisProof, t: number): boolean {
  return proof.validFrom <= t && t < proof.validUntil;
}

function stageGenesis(selection: RosterGenesisSelection, authority: RosterGenesisAuthority): StagedGenesis {
  const { launch, approval, eligibilityAuthority, nonce, now } = authority;
  const { binding } = selection;
  const gSource = { owner: launch.owner, id: launch.id };
  const aSource = { owner: approval.owner, id: approval.id };
  const tSource = { owner: eligibilityAuthority.owner, id: eligibilityAuthority.id };
  const teamId = string(eligibilityAuthority.teamId, bindingBytes);
  const sources = [gSource, aSource, tSource];
  requireThat(typeof now === 'function' && string(nonce, bindingBytes) &&
    gSource.id === binding.launchAuthorityId && aSource.id === binding.approvalAuthorityId &&
    sources.every(({ owner, id }) => owner && typeof owner === 'object' && !types.isProxy(owner) && string(id, bindingBytes)) &&
    new Set(sources.map(source => source.id)).size === 3 && new Set(sources.map(source => source.owner)).size === 3, 'unauthorized');
  const claimContent = [protocol, nonce, selection.path, selection.resourceId, selection.generation.toString(),
    ...bindingKeys.map(key => binding[key])];

  function checkClaim(claim: Record<string, unknown>): void {
    requireThat(claim.operation === 'genesis' && claim.protocol === protocol && claim.nonce === nonce &&
      sameSelection(claim.selection, selection), 'unauthorized');
  }

  function readLaunch(): GenesisProof {
    const issued = launch.current(selection);
    const g = shape(issued, [...claimKeys, 'admission', 'provenance', 'oldWorkExcluded'], 'unauthorized');
    checkClaim(g);
    requireThat(Object.isFrozen(issued) && g.admission === 'closed' && g.provenance === 'never-provisioned' &&
      g.oldWorkExcluded === true, 'unauthorized');
    return rememberProof(gSource, 'launch', g, claimContent);
  }

  function readApproval() {
    const issued = approval.current(selection);
    const a = shape(issued, [...claimKeys, 'ceiling', 'administrator'], 'unauthorized');
    checkClaim(a);
    requireThat(Object.isFrozen(issued), 'unauthorized');
    const payload = policyPayload(a.ceiling, binding, true);
    canonicalize(payload);
    const administrator = checkedGenesisAdmin(a.administrator);
    requireThat(administrator.issuer === binding.issuer &&
      payload[1].some(([issuer, subject, role]) => role === 'admin' &&
        issuer === administrator.issuer && subject === administrator.subject), 'unauthorized');
    const bytes = ceilingBytes(payload);
    return { administrator, bytes, proof: rememberProof(aSource, 'approval', a,
      [...claimContent, administrator.issuer, administrator.subject], bytes) };
  }

  function readEligibility(administrator: SubjectId): GenesisProof {
    const issued = eligibilityAuthority.current(administrator, binding);
    const t = shape(issued, [...issuedKeys, 'installationId', 'teamId', 'administrator', 'eligible'], 'unauthorized');
    const eligibleAdmin = checkedGenesisAdmin(t.administrator);
    requireThat(Object.isFrozen(issued) && t.eligible === true && t.installationId === binding.installationId &&
      t.teamId === teamId && same(eligibleAdmin, administrator), 'unauthorized');
    return rememberProof(tSource, 'eligibility', t, [binding.installationId, teamId, administrator.issuer, administrator.subject]);
  }

  sampleGenesisClock(now);
  const g = readLaunch();
  const a = readApproval();
  const t = readEligibility(a.administrator);
  return {
    now, g, a: a.proof, t, bytes: a.bytes,
    recheck() {
      const currentG = readLaunch();
      const currentA = readApproval();
      const currentT = readEligibility(a.administrator);
      requireThat(sameProof(g, currentG) && sameProof(a.proof, currentA.proof) && sameProof(t, currentT), 'unauthorized');
    },
  };
}

let provisioning = false;
let reenteredGenesis = false;

/** Operator-only API, exposed through roster-config-maintenance. Never used by ordinary startup. */
export function provisionRosterResource(
  input: RosterGenesisSelection, authority: RosterGenesisAuthority, excludedRoots: readonly string[],
): ExistingRosterResource {
  // The adapters are synchronous, separately authenticated and observational. No recursive creation,
  // even for another path/authority object, from an evidence callback.
  if (provisioning) {
    reenteredGenesis = true;
    throw new RosterStorageError('unauthorized');
  }
  provisioning = true;
  reenteredGenesis = false;
  let db: DatabaseSync | undefined;
  try {
    const resource = validateRosterResource(input);
    let genesis: StagedGenesis;
    try {
      genesis = stageGenesis(resource, authority);
    } catch {
      throw new RosterStorageError('unauthorized');
    }
    const disk = new DiskPath(resource.path, excludedRoots, true);
    const resourceId = Buffer.from(resource.resourceId, 'hex');
    const binding = encodeBinding(resource.binding);
    const bytes = genesis.bytes;
    const hash = sha256(bytes);
    disk.prepareCreate();
    try {
      genesis.recheck();
    } catch {
      throw new RosterStorageError('unauthorized');
    }
    usableInstrumentation();
    // No evidence callbacks or filesystem operations may intervene between this sample and mkdir.
    const t = sampleGenesisClock(genesis.now);
    requireThat(!reenteredGenesis && currentAt(genesis.g, t) && currentAt(genesis.a, t) &&
      currentAt(genesis.t, t), 'unauthorized');
    disk.create();
    db = connect(resource.path);
    disk.verify(false);
    configure(db);
    db.exec('BEGIN EXCLUSIVE');
    db.exec(`PRAGMA application_id=0x44525231; PRAGMA user_version=1; ${ddl}`);
    const result = db.prepare(`INSERT INTO main.roster_head VALUES (1,'${protocol}',?,?,?,1,0,'active','clean',?,?)`)
      .run(binding, resourceId, resource.generation, bytes, hash);
    requireThat(result.changes === 1n, 'unavailable');
    validateSchema(db);
    const head = new HeadQueries(db, resource).readClean();
    requireThat(head.revision === 1n && head.attachSeq === 0n && head.bytes.equals(bytes), 'unavailable');
    disk.verify(true);
    db.exec('COMMIT');
    requireThat(!db.isTransaction, 'uncertain');
    db.close();
    db = undefined;
    disk.flushGenesis();
    return resource;
  } catch (error) {
    return failedOpen(db, error);
  } finally {
    provisioning = false;
  }
}
