import assert from 'node:assert/strict';
import { fork, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { once } from 'node:events';
import { chmodSync, existsSync, linkSync, mkdtempSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync, StatementSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { AccessConfig, SubjectId } from '../../src/server/config.js';
import {
  attachRosterResource, intersectRosterPolicy, RosterStorageError, validateRosterPolicy, validateRosterResource,
  type ExistingRosterResource, type RosterBinding, type RosterConfigAttachment, type RosterReduction,
} from '../../src/server/roster-config-sqlite.js';
import {
  provisionRosterResource, type RosterGenesisAuthority, type RosterGenesisSelection,
  type RosterGenesisApprovalObservation, type RosterGenesisLaunchObservation, type RosterGenesisEligibilityObservation,
} from '../../src/server/roster-config-maintenance.js';

const filename = fileURLToPath(import.meta.url);
const excluded = [realpathSync(process.cwd()), dirname(filename)];
const deadline = 5_000;
const fixtureCleanup = new WeakMap<TestContext, (() => void)[]>();
const binding: RosterBinding = Object.freeze({ tenantId: 'tenant', installationId: 'install', boardId: 'board',
  issuer: 'a-issuer', audience: 'desk', localDeploymentId: 'local', launchAuthorityId: 'test-G', approvalAuthorityId: 'test-A',
});
const subject = (value: string, issuer = binding.issuer): SubjectId => Object.freeze({ issuer, subject: value });
const admin = subject('Z');
const demoted = subject('A');
const removed = subject('a');
const reader = subject('a\0');
const approver = subject(' a ');
const otherIssuer = subject('a', 'b-issuer');
const unicode = [subject('b', 'x\0a'), subject('a\0b', 'x'), subject('rocket-🚀'), subject('surrogate-\ud800'), subject('x'.repeat(255))];
const scope = { tenantId: binding.tenantId, installationId: binding.installationId, boardId: binding.boardId };
const initial: AccessConfig = Object.freeze({ ...scope,
  roster: Object.freeze([otherIssuer, ...unicode, removed, reader, approver, admin, demoted].map(identity =>
    Object.freeze({ identity, role: identity === admin || identity === demoted ? 'admin' as const : 'member' as const }))),
  spaces: Object.freeze([
    Object.freeze({ id: 'kept/nested-1', audience: Object.freeze([removed, reader]), approvers: Object.freeze([removed, reader]) }),
    Object.freeze({ id: 'changed/sub_2', audience: Object.freeze([removed, reader, approver, otherIssuer, demoted]),
      approvers: Object.freeze([removed, reader, approver, otherIssuer, demoted]) }),
  ]),
});
const changed = 'changed/sub_2';
const reductions: readonly RosterReduction[] = [
  { kind: 'remove-member', target: removed }, { kind: 'demote-admin', target: demoted },
  { kind: 'remove-audience', target: reader, spaceId: changed }, { kind: 'remove-approver', target: approver, spaceId: changed },
];

function checkedError(code: RosterStorageError['code']) {
  return (error: unknown) => error instanceof RosterStorageError && error.code === code &&
    error.message === `Roster storage ${code}` && error.cause === undefined;
}

function genesisFixture(selection: RosterGenesisSelection, ceiling = initial) {
  const issued = { revision: 1n, validFrom: 10, validUntil: 20 };
  const claim = { ...issued, operation: 'genesis', protocol: 'desk-roster-retention/1', nonce: 'fixture-genesis', selection } as const;
  const launch: RosterGenesisLaunchObservation = Object.freeze({ ...claim, owner: {}, id: binding.launchAuthorityId,
    admission: 'closed', provenance: 'never-provisioned', oldWorkExcluded: true });
  const approval: RosterGenesisApprovalObservation = Object.freeze({ ...claim, owner: {}, id: binding.approvalAuthorityId,
    ceiling, administrator: admin });
  const eligibility: RosterGenesisEligibilityObservation = Object.freeze({ ...issued, owner: {}, id: 'test-team',
    installationId: binding.installationId, teamId: 'team', administrator: admin, eligible: true });
  const control = {
    now: () => 10,
    launch: (): RosterGenesisLaunchObservation | undefined => launch,
    approval: (): RosterGenesisApprovalObservation | undefined => approval,
    eligibility: (): RosterGenesisEligibilityObservation | undefined => eligibility,
  };
  const authority: RosterGenesisAuthority = {
    now: () => control.now(),
    nonce: claim.nonce,
    launch: { owner: launch.owner, id: launch.id, current: () => control.launch() },
    approval: { owner: approval.owner, id: approval.id, current: () => control.approval() },
    eligibilityAuthority: { owner: eligibility.owner, id: eligibility.id, teamId: eligibility.teamId, current: () => control.eligibility() },
  };
  return { authority, control, launch, approval, eligibility };
}

function refusesGenesis(selection: RosterGenesisSelection, authority: RosterGenesisAuthority): void {
  assert.throws(() => provisionRosterResource(selection, authority, excluded), checkedError('unauthorized'));
  assert.equal(existsSync(dirname(selection.path)), false);
  assert.equal(existsSync(selection.path), false);
}

const capacity = 1_048_576;
const secondAdmin = subject('B');

function tightCeiling(extra: number) {
  const payload: [1, [string, string, 'admin' | 'member'][], []] = [1, [
    [binding.issuer, demoted.subject, 'admin'], [binding.issuer, secondAdmin.subject, 'admin'],
    [binding.issuer, admin.subject, 'admin'], ['', 'padding', 'member'],
  ], []];
  payload[1][3]![0] = 'x'.repeat(capacity - 3 - Buffer.byteLength(JSON.stringify(payload)) + extra);
  const bytes = Buffer.from(JSON.stringify(payload));
  const config: AccessConfig = { ...scope, roster: payload[1].map(([issuer, subject, role]) => ({ identity: { issuer, subject }, role })),
    spaces: [] };
  return { payload, bytes, config };
}

function fixture(t: TestContext, name = 'owned'): RosterGenesisSelection {
  const prior = process.umask(0o077);
  const cleanup: (() => void)[] = [];
  fixtureCleanup.set(t, cleanup);
  t.after(() => {
    try {
      for (const dispose of cleanup) dispose();
    } finally {
      process.umask(prior);
    }
  });
  const root = mkdtempSync('/var/tmp/desk-roster-contract-');
  cleanup.push(() => { rmSync(root, { recursive: true, force: true }); });
  return Object.freeze({ path: join(root, name, 'head.sqlite'), binding, generation: 29n, resourceId: randomBytes(16).toString('hex') });
}

function provision(selection: RosterGenesisSelection): ExistingRosterResource {
  return provisionRosterResource(selection, genesisFixture(selection).authority, excluded);
}

function withDb<T>(path: string, run: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(path, { timeout: 0, readBigInts: true });
  try { return run(db); } finally { db.close(); }
}

function head(path: string) {
  return withDb(path, db => {
    const row = db.prepare('SELECT revision,attach_seq,run_state,status,ceiling,ceiling_hash FROM roster_head').get();
    assert.ok(row?.ceiling instanceof Uint8Array && row.ceiling_hash instanceof Uint8Array);
    const bytes = Buffer.from(row.ceiling);
    assert.deepEqual(Buffer.from(row.ceiling_hash), createHash('sha256').update(bytes).digest());
    return { revision: row.revision, attachSeq: row.attach_seq, state: row.run_state, status: row.status,
      bytes, payload: JSON.parse(bytes.toString('utf8')) as unknown };
  });
}

function retain(attachment: RosterConfigAttachment, delta: RosterReduction): bigint {
  const staged = attachment.stage(delta);
  assert.ok(staged);
  const result = attachment.checkpoint(staged);
  assert.equal(result.kind, 'retained');
  return result.diskRevision;
}

// The production constructor/owner exposes no raw DB. These isolated contract probes instrument
// only the test process, on a disposable fixture, to submit real constraints/changes to SQLite.
function inspectOwned(t: TestContext, resource: ExistingRosterResource) {
  const prepare = DatabaseSync.prototype.prepare;
  const captured: { db?: DatabaseSync } = {};
  const spy = t.mock.method(DatabaseSync.prototype, 'prepare', function (this: DatabaseSync, sql: string) {
    captured.db = this;
    return prepare.call(this, sql);
  });
  let owner: RosterConfigAttachment;
  try { owner = attachRosterResource(resource, excluded); } finally { spy.mock.restore(); }
  const db = captured.db;
  assert.ok(db);
  const cleanup = fixtureCleanup.get(t);
  assert.ok(cleanup);
  cleanup.unshift(() => { if (db.isOpen) owner.closeAfterJoin('unhealthy'); });
  return { owner, db };
}

function writePayload(path: string, bytes: Buffer, hash = createHash('sha256').update(bytes).digest()): void {
  withDb(path, db => { db.prepare('UPDATE roster_head SET ceiling=?,ceiling_hash=?').run(bytes, hash); });
}

function childProbe(path: string): void {
  const result = (() => {
    try {
      return withDb(path, db => {
        const row = db.prepare('SELECT run_state FROM roster_head').get();
        db.exec('BEGIN EXCLUSIVE; ROLLBACK');
        return { state: row?.run_state };
      });
    } catch (error) {
      if (!(error instanceof Error && 'errcode' in error)) throw error;
      return { sqlite: error.errcode };
    }
  })();
  process.stdout.write(JSON.stringify(result));
}

function probe(path: string): unknown {
  const result = spawnSync(process.execPath, [filename, 'probe', path], { timeout: deadline, killSignal: 'SIGKILL',
    encoding: 'utf8', maxBuffer: 2048 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout) as unknown;
}

function childOwner(): void {
  let owner: RosterConfigAttachment | undefined;
  let nonce: string | undefined;
  process.on('message', (message: { step: string; nonce: string; resource?: ExistingRosterResource }) => {
    // Nonces correlate milestones only; the parent constructed this private synthetic fixture.
    if (message.step === 'attach' && !owner && message.resource) {
      nonce = message.nonce;
      owner = attachRosterResource(message.resource, excluded);
      process.send?.({ nonce, step: 'held', revision: retain(owner, reductions[0]!) });
    } else if (owner && nonce === message.nonce && message.step === 'seal') {
      owner.seal();
      process.send?.({ nonce, step: 'sealed' });
    } else if (owner && nonce === message.nonce && message.step === 'joined') {
      process.send?.({ nonce, step: owner.closeAfterJoin('healthy') }, () => { process.disconnect?.(); });
    } else {
      process.exitCode = 1;
      process.disconnect?.();
    }
  });
}

async function milestone(child: ChildProcess, nonce: string, step: string, resource?: ExistingRosterResource): Promise<unknown> {
  const waiting = once(child, 'message', { signal: AbortSignal.timeout(deadline) });
  child.send({ nonce, step, resource });
  const [message] = await waiting;
  return message;
}

async function withOwner(run: (child: ChildProcess, nonce: string, exit: Promise<unknown[]>) => Promise<void>): Promise<void> {
  const child = fork(filename, ['owner'], { execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'], serialization: 'advanced' });
  const exited = once(child, 'exit', { signal: AbortSignal.timeout(deadline * 4) });
  try { await run(child, randomUUID(), exited); } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await exited;
  }
}

if (process.argv[2] === 'probe') {
  assert.ok(process.argv[3]);
  childProbe(process.argv[3]);
} else if (process.argv[2] === 'owner') {
  childOwner();
} else {
  test('RR8 canonical bytes and four exact deltas retain only the targeted restrictions across SQLite reopen', t => {
    const resource = provision(fixture(t));
    assert.match(resource.resourceId, /^[0-9a-f]{32}$/u);
    const before = head(resource.path);
    assert.deepEqual([before.revision, before.attachSeq, before.status, before.state], [1n, 0n, 'active', 'clean']);
    assert.deepEqual(before.payload, [1, [
      ['a-issuer', ' a ', 'member'], ['a-issuer', 'A', 'admin'], ['a-issuer', 'Z', 'admin'], ['a-issuer', 'a', 'member'],
      ['a-issuer', 'a\0', 'member'], ['a-issuer', 'rocket-🚀', 'member'], ['a-issuer', 'surrogate-\ud800', 'member'],
      ['a-issuer', 'x'.repeat(255), 'member'], ['b-issuer', 'a', 'member'], ['x', 'a\0b', 'member'], ['x\0a', 'b', 'member'],
    ], [
      [changed, [ ['a-issuer', ' a '], ['a-issuer', 'A'], ['a-issuer', 'a'], ['a-issuer', 'a\0'], ['b-issuer', 'a'] ],
        [ ['a-issuer', ' a '], ['a-issuer', 'A'], ['a-issuer', 'a'], ['a-issuer', 'a\0'], ['b-issuer', 'a'] ]],
      ['kept/nested-1', [['a-issuer', 'a'], ['a-issuer', 'a\0']], [['a-issuer', 'a'], ['a-issuer', 'a\0']]],
    ]]);
    const { owner, db } = inspectOwned(t, resource);
    const original = owner.ceiling;
    assert.equal(db.isTransaction, false);
    const stage = owner.stage(reductions[0]!);
    assert.ok(stage);
    assert.strictEqual(owner.ceiling, original);
    assert.equal(db.prepare('SELECT revision FROM roster_head').get()?.revision, 2n);
    assert.deepEqual(owner.checkpoint(stage), { kind: 'retained', diskRevision: 3n });
    assert.equal(owner.stage(reductions[0]!), undefined);
    assert.deepEqual(reductions.slice(1).map(delta => retain(owner, delta)), [4n, 5n, 6n]);
    assert.equal(db.isTransaction, false);
    owner.seal();
    assert.throws(() => owner.stage(reductions[0]!), checkedError('unavailable'));
    assert.equal(owner.closeAfterJoin('healthy'), 'clean');
    assert.equal(owner.closeAfterJoin('unhealthy'), 'clean');
    assert.deepEqual([head(resource.path).revision, head(resource.path).attachSeq], [7n, 1n]);
    const reopened = inspectOwned(t, resource).owner;
    const effective = intersectRosterPolicy(validateRosterPolicy(initial, binding), reopened.ceiling);
    assert.deepEqual(effective.roster.map(entry => entry.identity), [approver, demoted, admin, reader, unicode[2], unicode[3], unicode[4], otherIssuer, unicode[1], unicode[0]]);
    assert.equal(effective.roster.find(entry => entry.identity.subject === demoted.subject)?.role, 'member');
    assert.deepEqual(effective.spaces, [
      { id: changed, audience: [approver, demoted, otherIssuer], approvers: [demoted, otherIssuer] },
      { id: 'kept/nested-1', audience: [reader], approvers: [reader] },
    ]);
    assert.equal(reopened.closeAfterJoin('healthy'), 'clean');
  });

  test('RR8 rejects inexact, oversized and unnested external inputs without invoking getters', () => {
    const row = initial.roster[0]!;
    assert.throws(() => validateRosterPolicy({ ...initial, roster: [...initial.roster, row] }, binding), checkedError('invalid'));
    assert.throws(() => validateRosterPolicy({ ...initial, spaces: [{ id: 'valid', audience: [admin], approvers: [reader] }] }, binding), checkedError('invalid'));
    assert.throws(() => validateRosterPolicy({ ...initial, spaces: [{ id: 'valid\n', audience: [], approvers: [] }] }, binding), checkedError('invalid'));
    assert.throws(() => validateRosterPolicy({ ...initial, roster: Array.from({ length: 1025 }, () => row) }, binding), checkedError('invalid'));
    assert.throws(() => validateRosterPolicy({ ...initial, spaces: Array.from({ length: 257 }, (_, i) => ({ id: `space-${i}`, audience: [], approvers: [] })) }, binding), checkedError('invalid'));
    const many = Array.from({ length: 1024 }, (_, i) => subject(`${i}-${'X'.repeat(25)}`));
    const manyRoster = many.map(identity => ({ identity, role: 'member' as const }));
    const full = Array.from({ length: 8 }, (_, i) => ({ id: `space-${i}`, audience: many, approvers: many }));
    validateRosterPolicy({ ...scope, roster: manyRoster, spaces: full }, binding);
    assert.throws(() => validateRosterPolicy({ ...scope, roster: manyRoster, spaces: [...full, { id: 'extra', audience: [many[0]!], approvers: [] }] }, binding), checkedError('invalid'));
    const huge = subject('member', 'x'.repeat(capacity + 1));
    assert.throws(() => validateRosterPolicy({ ...scope, roster: [{ identity: huge, role: 'member' }], spaces: [] }, binding), checkedError('invalid'));
    assert.throws(() => validateRosterResource({ path: '/var/tmp/x/roster', generation: 1n, resourceId: '00'.repeat(16),
      binding: { ...binding, issuer: '"'.repeat(8192) } }), checkedError('invalid'));
    let accessed = false;
    const hostile = { ...initial, get roster() { accessed = true; return initial.roster; } };
    assert.throws(() => validateRosterPolicy(hostile, binding), checkedError('invalid'));
    assert.throws(() => validateRosterPolicy(new Proxy(initial, { ownKeys() { accessed = true; return []; } }), binding), checkedError('invalid'));
    assert.equal(accessed, false);
  });

  test('RR8 closed genesis matches both distinct issued selections, role and current eligibility before any creation', t => {
    const selection = fixture(t);
    const directory = dirname(selection.path);
    const { authority } = genesisFixture(selection);
    const wrong = genesisFixture({ ...selection, generation: 30n });
    refusesGenesis(selection, { ...authority, approval: wrong.authority.approval });
    refusesGenesis(selection, { ...authority, approval: { ...authority.approval, owner: authority.launch.owner } });
    refusesGenesis(selection, { ...authority, eligibilityAuthority: { ...authority.eligibilityAuthority, id: authority.launch.id } });
    const resource = provision(selection);
    assert.throws(() => provision(selection), checkedError('resource'));
    assert.equal(statSync(directory).mode & 0o777, 0o700);
    assert.equal(statSync(resource.path).mode & 0o777, 0o600);
    assert.throws(() => attachRosterResource({ ...resource, resourceId: 'ff'.repeat(16) }, excluded), checkedError('format'));
    assert.throws(() => attachRosterResource({ ...resource, generation: 30n }, excluded), checkedError('format'));
    assert.throws(() => attachRosterResource({ ...resource, binding: { ...binding, audience: 'wrong' } }, excluded), checkedError('format'));
    assert.equal(head(resource.path).revision, 1n);
  });

  test('F41 uses one final inclusive-start, exclusive-end time after all three reinspections', t => {
    const selection = fixture(t);
    const run = (selected: RosterGenesisSelection, final: number, expires: readonly string[], permit = false, entry = 10) => {
      const f = genesisFixture(selected);
      const order: string[] = [];
      const samples = [entry, final];
      f.control.now = () => {
        order.push('clock');
        assert.equal(existsSync(dirname(selected.path)), false);
        return samples.shift()!;
      };
      const g = Object.freeze({ ...f.launch, validUntil: expires.includes('G') ? 20 : 30 });
      const a = Object.freeze({ ...f.approval, validUntil: expires.includes('A') ? 20 : 30 });
      const team = Object.freeze({ ...f.eligibility, validUntil: expires.includes('T') ? 20 : 30 });
      f.control.launch = () => { order.push('G'); return g; };
      f.control.approval = () => { order.push('A'); return a; };
      f.control.eligibility = () => { order.push('T'); return team; };
      if (permit) {
        const closed = provisionRosterResource(selected, f.authority, excluded);
        assert.deepEqual(closed, selected);
        const { state, revision, attachSeq } = head(closed.path);
        assert.deepEqual([state, revision, attachSeq], ['clean', 1n, 0n]);
      } else refusesGenesis(selected, f.authority);
      assert.deepEqual(order, ['clock', 'G', 'A', 'T', 'G', 'A', 'T', 'clock']);
    };
    for (const expires of [['G', 'A', 'T'], ['G'], ['A'], ['T']]) run(selection, 20, expires);
    for (const invalid of [NaN, Infinity, -Infinity, 9]) run(selection, invalid, []);
    run(selection, 9, [], false, 9);
    run(selection, 10, [], true);
    const beforeEnd = { ...selection, path: join(dirname(dirname(selection.path)), 'before-end', 'head.sqlite'),
      resourceId: randomBytes(16).toString('hex') };
    run(beforeEnd, 19, ['G', 'A', 'T'], true);
  });

  test('F41 rejects a rewound clock across attempts and a caught reentrant genesis before creation', t => {
    const selection = fixture(t);
    const f = genesisFixture(selection);
    f.control.now = () => 20;
    refusesGenesis(selection, f.authority); // A valid clock sample, but issued proofs have expired.
    f.control.now = () => 19;
    refusesGenesis(selection, f.authority);

    const reentrant = genesisFixture(selection);
    reentrant.control.eligibility = () => {
      assert.throws(() => provisionRosterResource(selection, f.authority, excluded), checkedError('unauthorized'));
      return reentrant.eligibility;
    };
    refusesGenesis(selection, reentrant.authority);
  });

  test('F41 refuses withdrawal, supersession and same-revision equivocation of each original proof', t => {
    const selection = fixture(t);
    function reinspection<T extends { readonly revision: bigint; readonly validUntil: number }>(original: T, change: string) {
      let first = true;
      return () => {
        if (first) { first = false; return original; }
        if (change === 'withdrawn') return undefined;
        return Object.freeze({ ...original, ...(change === 'superseded' ? { revision: 2n } : { validUntil: 21 }) });
      };
    }
    for (const change of ['withdrawn', 'superseded', 'equivocated']) {
      const g = genesisFixture(selection);
      g.control.launch = reinspection(g.launch, change);
      refusesGenesis(selection, g.authority);
      const a = genesisFixture(selection);
      a.control.approval = reinspection(a.approval, change);
      refusesGenesis(selection, a.authority);
      const team = genesisFixture(selection);
      team.control.eligibility = reinspection(team.eligibility, change);
      refusesGenesis(selection, team.authority);
      if (change === 'superseded') {
        team.control.eligibility = () => team.eligibility;
        refusesGenesis(selection, team.authority); // The earlier revision is still a regression on a new attempt.
      }
    }
    const ceiling = { ...initial };
    const f = genesisFixture(selection, ceiling);
    let first = true;
    f.control.approval = () => {
      if (!first) ceiling.spaces = [];
      first = false;
      return f.approval; // Same retained object, different nested policy at the same revision.
    };
    refusesGenesis(selection, f.authority);
  });

  test('F41 requires exactly the named administrator, team, issued duties and nonce', t => {
    const selection = fixture(t);
    const f = genesisFixture(selection);
    for (const wrong of [{ administrator: demoted }, { administrator: subject(admin.subject, 'other-issuer') },
      { installationId: 'other-installation' }, { teamId: 'other-team' }, { eligible: false }, { owner: {} }, { id: 'spoof' }]) {
      f.control.eligibility = () => Object.freeze({ ...f.eligibility, ...wrong }) as RosterGenesisEligibilityObservation;
      refusesGenesis(selection, f.authority);
    }
    f.control.eligibility = () => f.eligibility;
    for (const roster of [initial.roster.filter(entry => entry.identity !== admin),
      initial.roster.map(entry => entry.identity === admin ? { ...entry, role: 'member' as const } : entry)]) {
      f.control.approval = () => Object.freeze({ ...f.approval, ceiling: { ...initial, roster } });
      refusesGenesis(selection, f.authority);
    }
    f.control.approval = () => f.approval;
    for (const wrong of [{ operation: 'ordinary-start', admission: 'open', custody: 'same-intact-resource' },
      { oldWorkExcluded: false }, { province: 'extra' }, { nonce: 'wrong-nonce' }, { protocol: 'other' },
      { selection: { ...selection, resourceId: 'ff'.repeat(16) } }]) {
      f.control.launch = () => Object.freeze({ ...f.launch, ...wrong }) as RosterGenesisLaunchObservation;
      refusesGenesis(selection, f.authority);
    }
    f.control.launch = () => f.launch;
    f.control.approval = () => Object.freeze({
      owner: f.approval.owner, id: f.approval.id, protocol: f.approval.protocol, operation: 'ordinary-start',
      resource: selection, config: initial, revision: 1n, validFrom: 10, validUntil: 20,
    }) as unknown as RosterGenesisApprovalObservation;
    refusesGenesis(selection, f.authority);
  });

  test('F42 reserves every admin byte at genesis, attach and two exact durable demotions', t => {
    const selection = fixture(t);
    const { payload, bytes, config } = tightCeiling(0);
    assert.equal(bytes.length, capacity - 3);
    const resource = provisionRosterResource(selection, genesisFixture(selection, config).authority, excluded);
    assert.deepEqual(head(resource.path).bytes, bytes);
    const { owner, db } = inspectOwned(t, resource);
    for (const [index, target] of [demoted, secondAdmin].entries()) {
      assert.equal(retain(owner, { kind: 'demote-admin', target }), 3n + BigInt(index));
      payload[1][index]![2] = 'member';
      const row = db.prepare('SELECT ceiling FROM roster_head').get();
      assert.ok(row?.ceiling instanceof Uint8Array);
      const exact = Buffer.from(row.ceiling);
      assert.equal(exact.length, capacity - 2 + index);
      assert.equal(owner.ceiling.roster.filter(entry => entry.role === 'admin').length, 2 - index);
      assert.deepEqual(exact, Buffer.from(JSON.stringify(payload)));
    }
    assert.equal(owner.closeAfterJoin('healthy'), 'clean');
    const reopened = inspectOwned(t, resource).owner;
    assert.deepEqual(reopened.ceiling.roster.map(entry => [entry.identity.issuer, entry.identity.subject, entry.role]), payload[1]);
    assert.deepEqual(reopened.ceiling.spaces, []);
    assert.equal(reopened.closeAfterJoin('healthy'), 'clean');
  });

  test('F42 rejects one byte over persistent capacity without restricting ordinary approval', t => {
    const selection = fixture(t);
    const over = tightCeiling(1);
    assert.equal(over.bytes.length, capacity - 2);
    refusesGenesis(selection, genesisFixture(selection, over.config).authority);
    const broader = validateRosterPolicy({ ...over.config,
      roster: [...over.config.roster, { identity: subject('extra'), role: 'member' }] }, binding);
    const narrower = validateRosterPolicy({ ...scope, roster: initial.roster.filter(entry => entry.identity === admin), spaces: [] }, binding);
    const resource = provision(selection);
    const original = head(resource.path).bytes;
    const { owner } = inspectOwned(t, resource);
    const { ceiling } = owner;
    assert.deepEqual(intersectRosterPolicy(broader, ceiling).roster, [
      { identity: demoted, role: 'admin' }, { identity: admin, role: 'admin' },
    ]);
    assert.deepEqual(intersectRosterPolicy(narrower, ceiling), narrower);
    assert.equal(owner.closeAfterJoin('healthy'), 'clean');
    assert.deepEqual(head(resource.path).bytes, original);
    writePayload(resource.path, over.bytes);
    const overHead = head(resource.path);
    assert.throws(() => attachRosterResource(resource, excluded), checkedError('format'));
    assert.deepEqual(head(resource.path), overHead);

    const oversized = Buffer.alloc(capacity + 1);
    withDb(resource.path, db => {
      // Prepare a malformed row under the exact v1 schema, without weakening the application connection.
      db.exec('PRAGMA ignore_check_constraints=ON');
      db.prepare('UPDATE roster_head SET ceiling=?,ceiling_hash=?').run(oversized, createHash('sha256').update(oversized).digest());
    });
    const get = StatementSync.prototype.get;
    const oversizedReads: string[] = [];
    const spy = t.mock.method(StatementSync.prototype, 'get', function (this: StatementSync, ...args: Parameters<StatementSync['get']>) {
      if (this.sourceSQL.includes('binding, resource_id, ceiling, ceiling_hash')) oversizedReads.push(this.sourceSQL);
      return Reflect.apply(get, this, args) as Record<string, unknown> | undefined;
    });
    try { assert.throws(() => attachRosterResource(resource, excluded), checkedError('format')); }
    finally { spy.mock.restore(); }
    assert.deepEqual(oversizedReads, []);
    withDb(resource.path, db => {
      assert.deepEqual({ ...db.prepare('SELECT revision,attach_seq,run_state,length(ceiling) AS bytes FROM roster_head').get() },
        { revision: overHead.revision, attach_seq: overHead.attachSeq, run_state: 'clean', bytes: BigInt(capacity + 1) });
    });
  });

  test('RR8 existing-only path rejects writable directories, links, journals, unsafe diagnostics and incompatible modes', t => {
    const resource = provision(fixture(t));
    const folder = dirname(resource.path);
    const alias = join(folder, 'alias.sqlite');
    const journal = `${resource.path}-journal`;
    for (const path of ['', ':memory:', `file:${resource.path}`, join(folder, 'missing.sqlite'), `${folder}/./head.sqlite`]) {
      assert.throws(() => attachRosterResource({ ...resource, path }, excluded), RosterStorageError);
    }
    assert.equal(existsSync(join(folder, 'missing.sqlite')), false);
    assert.throws(() => attachRosterResource(resource, [folder]), checkedError('resource'));
    chmodSync(folder, 0o770);
    assert.throws(() => attachRosterResource(resource, excluded), checkedError('resource'));
    chmodSync(folder, 0o700);
    symlinkSync(resource.path, alias);
    assert.throws(() => attachRosterResource({ ...resource, path: alias }, excluded), checkedError('resource'));
    rmSync(alias);
    linkSync(resource.path, alias);
    assert.throws(() => attachRosterResource(resource, excluded), checkedError('resource'));
    rmSync(alias);
    for (const sidecar of [journal, `${resource.path}-wal`, `${resource.path}-shm`]) {
      writeFileSync(sidecar, 'preserve this data', { mode: 0o600 });
      assert.throws(() => attachRosterResource(resource, excluded), checkedError(sidecar === journal ? 'journal-present' : 'resource'));
      assert.equal(statSync(sidecar).size, 18);
      rmSync(sidecar);
    }
    const diagnostics = t.mock.fn();
    subscribe('sqlite.db.query', diagnostics);
    try { assert.throws(() => attachRosterResource(resource, excluded), checkedError('unavailable')); }
    finally { unsubscribe('sqlite.db.query', diagnostics); }
    assert.equal(diagnostics.mock.callCount(), 0);
    withDb(resource.path, db => { assert.equal(db.prepare('PRAGMA journal_mode=WAL').get()?.journal_mode, 'wal'); });
    assert.throws(() => attachRosterResource(resource, excluded), checkedError('format'));
    withDb(resource.path, db => { assert.equal(db.prepare('PRAGMA journal_mode').get()?.journal_mode, 'wal'); });
  });

  test('RR8 bounded read refuses malformed bytes, corrupt hash, schema variants and closed status', t => {
    const resource = provision(fixture(t));
    const { bytes } = head(resource.path);
    for (const malformed of [
      Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytes]), Buffer.from([0xc0, 0xaf]),
      Buffer.concat([bytes, Buffer.from('\n')]), Buffer.from('[1,[["i","s","admin"],["i","s","member"]],[]]'),
      Buffer.from('[1,[["i","s","admin"]],[["s",[],[["i","s"]]]]]'),
      Buffer.from('[1,[["i","s","admin"]],[["s",[["i","no-roster"]],[]]]]'),
      Buffer.from('[1,[["i","s","owner"]],[]]'), Buffer.from('[1,[["i","s","admin"]],[["S",[],[]]]]'),
      Buffer.from('[1,[["i","\\u0073","admin"]],[]]'), Buffer.from('[1,[["i","z","admin"],["i","s","member"]],[]]'),
    ]) {
      writePayload(resource.path, malformed);
      assert.throws(() => attachRosterResource(resource, excluded), checkedError('format'));
    }
    writePayload(resource.path, bytes, Buffer.alloc(32));
    assert.throws(() => attachRosterResource(resource, excluded), checkedError('format'));
    writePayload(resource.path, bytes);
    withDb(resource.path, db => { db.exec('UPDATE roster_head SET binding=zeroblob(16385)'); });
    assert.throws(() => attachRosterResource(resource, excluded), checkedError('format'));
    withDb(resource.path, db => {
      db.prepare('UPDATE roster_head SET binding=?').run(Buffer.from(JSON.stringify([1, binding.tenantId, binding.installationId,
        binding.boardId, binding.issuer, binding.audience, binding.localDeploymentId, binding.launchAuthorityId, binding.approvalAuthorityId])));
      db.exec('CREATE TABLE extra (secret TEXT)');
    });
    assert.throws(() => attachRosterResource(resource, excluded), checkedError('format'));
    withDb(resource.path, db => { db.exec('DROP TABLE extra; PRAGMA user_version=2'); });
    assert.throws(() => attachRosterResource(resource, excluded), checkedError('format'));
    withDb(resource.path, db => { db.exec("PRAGMA user_version=1; UPDATE roster_head SET status='retired'"); });
    assert.throws(() => attachRosterResource(resource, excluded), checkedError('dirty'));
    assert.equal(head(resource.path).revision, 1n);
  });

  test('RR8 bigint transitions remain exact and reject overflow before prospective effect', t => {
    const resource = provision(fixture(t));
    const max = (1n << 63n) - 1n;
    withDb(resource.path, db => { db.prepare('UPDATE roster_head SET revision=?,attach_seq=?').run(max - 3n, max - 1n); });
    const { owner, db } = inspectOwned(t, resource);
    assert.equal(retain(owner, reductions[0]!), max - 1n);
    assert.throws(() => owner.stage(reductions[1]!), checkedError('unavailable'));
    assert.equal(db.prepare('SELECT attach_seq FROM roster_head').get()?.attach_seq, max);
    assert.equal(owner.closeAfterJoin('healthy'), 'clean');
    assert.equal(head(resource.path).revision, max);
    assert.throws(() => attachRosterResource(resource, excluded), checkedError('unavailable'));
    assert.equal(head(resource.path).state, 'clean');
    withDb(resource.path, db => { db.exec('UPDATE roster_head SET revision=1'); });
    assert.throws(() => attachRosterResource(resource, excluded), checkedError('unavailable'));
    assert.equal(head(resource.path).attachSeq, max);
  });

  test('RR8 exact previous-head CAS conflict and native SQLite error both fail closed and release after unhealthy join', t => {
    const first = fixture(t, 'conflict');
    const second = { ...first, path: join(dirname(dirname(first.path)), 'sqlite-error', 'head.sqlite') };
    for (const [selection, conflict] of [[first, true], [second, false]] as const) {
      const resource = provision(selection);
      const { owner, db } = inspectOwned(t, resource);
      const staged = owner.stage(reductions[0]!);
      assert.ok(staged);
      // Keep counters, status, binding and hash unchanged: differing full previous bytes alone must miss.
      if (conflict) db.prepare('UPDATE roster_head SET ceiling=?').run(Buffer.from('[1,[],[]]'));
      else db.exec('PRAGMA query_only=ON');
      let nativeError: unknown, changedRows: number | bigint | undefined;
      const run = StatementSync.prototype.run, exec = db.exec;
      const statement = t.mock.method(StatementSync.prototype, 'run', function (this: StatementSync, ...args: Parameters<StatementSync['run']>) {
        try {
          const result = run.call(this, ...args);
          changedRows = result.changes;
          return result;
        } catch (error) { nativeError = error; throw error; }
      });
      const transaction = t.mock.method(db, 'exec', function (this: DatabaseSync, sql: string) {
        try { exec.call(this, sql); } catch (error) { nativeError = error; throw error; }
      });
      try { assert.deepEqual(owner.checkpoint(staged), { kind: 'applied-unconfirmed-closed' }); }
      finally { transaction.mock.restore(); statement.mock.restore(); }
      if (conflict) {
        assert.equal(nativeError, undefined);
        assert.equal(changedRows, 0n);
      } else {
        assert.ok(nativeError instanceof Error && 'errcode' in nativeError && typeof nativeError.errcode === 'number');
        assert.equal(nativeError.errcode & 255, 8); // SQLITE_READONLY from SQLite, not synthesized by the spy
      }
      assert.equal(db.isTransaction, false);
      assert.equal(db.prepare('SELECT revision FROM roster_head').get()?.revision, 2n);
      assert.throws(() => owner.stage(reductions[1]!), checkedError('unavailable'));
      assert.equal(owner.closeAfterJoin('unhealthy'), 'dirty');
      assert.deepEqual(probe(resource.path), { state: 'running' });
      assert.throws(() => attachRosterResource(resource, excluded), checkedError('dirty'));
    }
  });

  test('RR8 injected post-commit uncertainty is not rollback or a healthy close witness', t => {
    const first = fixture(t, 'checkpoint');
    const second = { ...first, path: join(dirname(dirname(first.path)), 'close', 'head.sqlite') };
    for (const [selection, onClose] of [[first, false], [second, true]] as const) {
      const resource = provision(selection);
      const { owner, db } = inspectOwned(t, resource);
      const staged = owner.stage(reductions[0]!);
      assert.ok(staged);
      const exec = db.exec;
      const spy = t.mock.method(db, 'exec', function (this: DatabaseSync, sql: string) {
        exec.call(this, sql);
        if (sql === 'COMMIT') throw new Error('private injected uncertainty');
      });
      try {
        if (onClose) assert.throws(() => owner.closeAfterJoin('healthy'), checkedError('uncertain'));
        else assert.deepEqual(owner.checkpoint(staged), { kind: 'applied-unconfirmed-closed' });
      } finally { spy.mock.restore(); }
      if (onClose) {
        assert.throws(() => owner.closeAfterJoin('healthy'), checkedError('uncertain'));
        assert.deepEqual(probe(resource.path), { state: 'clean' });
      } else {
        assert.equal(owner.closeAfterJoin('healthy'), 'dirty');
        assert.equal(existsSync(`${resource.path}-journal`), false);
        assert.deepEqual(probe(resource.path), { state: 'running' });
        assert.equal(head(resource.path).revision, 3n);
        assert.throws(() => attachRosterResource(resource, excluded), checkedError('dirty'));
      }
    }
  });

  test('RR2 native lock excludes independent SQLite connections until joined close; killed owner leaves running', { timeout: 30_000 }, async t => {
    const resource = provision(fixture(t));
    await withOwner(async (child, nonce, exit) => {
      assert.deepEqual(await milestone(child, nonce, 'attach', resource), { nonce, step: 'held', revision: 3n });
      assert.deepEqual(probe(resource.path), { sqlite: 5 });
      assert.throws(() => attachRosterResource(resource, excluded), (error: unknown) =>
        checkedError('busy')(error) || checkedError('journal-present')(error)); // native DELETE can retain its owned journal until close
      assert.deepEqual(await milestone(child, nonce, 'seal'), { nonce, step: 'sealed' });
      assert.deepEqual(probe(resource.path), { sqlite: 5 });
      assert.deepEqual(await milestone(child, nonce, 'joined'), { nonce, step: 'clean' });
      assert.deepEqual(await exit, [0, null]);
    });
    assert.deepEqual(probe(resource.path), { state: 'clean' });
    const reopened = inspectOwned(t, resource).owner;
    assert.equal(reopened.ceiling.roster.some(entry => entry.identity.subject === 'a' && entry.identity.issuer === binding.issuer), false);
    assert.equal(reopened.closeAfterJoin('healthy'), 'clean');
    const die = provision({ path: join(dirname(dirname(resource.path)), 'kill', 'head.sqlite'),
      binding: resource.binding, generation: resource.generation, resourceId: randomBytes(16).toString('hex') });
    await withOwner(async (child, nonce, exit) => {
      assert.deepEqual(await milestone(child, nonce, 'attach', die), { nonce, step: 'held', revision: 3n });
      assert.equal(child.kill('SIGKILL'), true);
      assert.deepEqual(await exit, [null, 'SIGKILL']);
    });
    // Exclusive DELETE leaves a rollback journal on this engine when killed before native close.
    // The actual ordinary reader must reject it before any SQLite recovery; never remove it as a test step.
    assert.throws(() => attachRosterResource(die, excluded), checkedError('journal-present'));
    assert.equal(existsSync(`${die.path}-journal`), true);
    assert.deepEqual(probe(die.path), { state: 'running' });
  });
}
