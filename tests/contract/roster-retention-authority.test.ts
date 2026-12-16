import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import type { SubjectId } from '../../src/server/config.js';
import {
  validateRosterPolicy, type RosterBinding,
} from '../../src/server/roster-config-sqlite.js';
import { provisionRosterResource, type RosterGenesisSelection } from '../../src/server/roster-config-maintenance.js';
import {
  bindRosterRetention, createRosterRetention, type RosterApprovalObservation, type RosterLaunchObservation,
  type RosterRetentionHost, type RosterRetentionSelection,
} from '../../src/server/roster-retention.js';

const binding: RosterBinding = Object.freeze({ tenantId: 'tenant', installationId: 'installation', boardId: 'board',
  issuer: 'issuer', audience: 'desk', localDeploymentId: 'deployment', launchAuthorityId: 'G', approvalAuthorityId: 'A' });
const { tenantId, installationId, boardId, issuer } = binding;
const scope = { tenantId, installationId, boardId };
const admin: SubjectId = { issuer, subject: 'admin' };
const target: SubjectId = { issuer, subject: 'target' };
const hidden: SubjectId = { issuer, subject: 'hidden' };
const seed = validateRosterPolicy({ ...scope,
  roster: [{ identity: admin, role: 'admin' }, { identity: target, role: 'member' }, { identity: hidden, role: 'member' }],
  spaces: [{ id: 'area/sub', audience: [admin, target, hidden], approvers: [target] }],
}, binding);
const narrow = validateRosterPolicy({ ...scope, roster: seed.roster.filter(row => row.identity.subject !== hidden.subject),
  spaces: [{ id: 'area/sub', audience: [admin, target], approvers: [target] }],
}, binding);
const authorizationError = { code: 'unauthorized' };

function fixture(t: TestContext) {
  const prior = process.umask(0o077);
  const directory = mkdtempSync('/var/tmp/desk-roster-authority-');
  const hosts: RosterRetentionHost[] = [];
  t.after(() => {
    try {
      for (const host of hosts) host.closeAfterJoin('unhealthy');
      rmSync(directory, { recursive: true, force: true });
    } finally { process.umask(prior); }
  });
  const genesis: RosterGenesisSelection = Object.freeze({
    path: join(directory, 'owned', 'head.sqlite'), binding, generation: 1n, resourceId: randomBytes(16).toString('hex'),
  });
  const excludedRoots = [realpathSync(process.cwd())];
  const issued = { revision: 1n, validFrom: 10, validUntil: 20 };
  const claim = { ...issued, operation: 'genesis', protocol: 'desk-roster-retention/1', nonce: 'fixture-genesis', selection: genesis } as const;
  const genesisLaunch = Object.freeze({ ...claim, owner: {}, id: binding.launchAuthorityId,
    admission: 'closed' as const, provenance: 'never-provisioned' as const, oldWorkExcluded: true as const });
  const genesisApproval = Object.freeze({ ...claim, owner: {}, id: binding.approvalAuthorityId, ceiling: seed, administrator: admin });
  const eligibility = Object.freeze({ ...issued, owner: {}, id: 'team-authority', installationId, teamId: 'team',
    administrator: admin, eligible: true as const });
  const resource = provisionRosterResource(genesis, {
    now: () => 10,
    nonce: claim.nonce,
    launch: { owner: genesisLaunch.owner, id: genesisLaunch.id, current: () => genesisLaunch },
    approval: { owner: genesisApproval.owner, id: genesisApproval.id, current: () => genesisApproval },
    eligibilityAuthority: { owner: eligibility.owner, id: eligibility.id, teamId: eligibility.teamId, current: () => eligibility },
  }, excludedRoots);
  const common = { revision: 9n, validFrom: 10, validUntil: 30, resource, protocol: 'desk-roster-retention/1' as const };
  const launchOwner = {}, approvalOwner = {};
  const launch: RosterLaunchObservation = Object.freeze({ ...common, owner: launchOwner, id: binding.launchAuthorityId,
    operation: 'ordinary-start', admission: 'open', custody: 'same-intact-resource', priorCustody: 'controlled-genesis-handoff' });
  const approval: RosterApprovalObservation = Object.freeze({ ...common, owner: approvalOwner, id: binding.approvalAuthorityId,
    config: narrow, validUntil: 20 });
  const control = {
    now: () => 10,
    launch: (): RosterLaunchObservation | undefined => launch,
    approval: (): RosterApprovalObservation | undefined => approval,
    onClosed() {},
  };
  const selection: RosterRetentionSelection = { mode: 'reduction-retention', resource,
    launchAuthority: { owner: launchOwner, id: launch.id, current: () => control.launch() },
    approvalAuthority: { owner: approvalOwner, id: approval.id, current: () => control.approval() } };
  const makeHost = (input = selection) => {
    const host = createRosterRetention(input, { excludedRoots, now: () => control.now(), onClosed: () => control.onClosed() });
    hosts.push(host);
    return host;
  };
  function head() {
    const db = new DatabaseSync(resource.path, { readOnly: true, readBigInts: true });
    try { return db.prepare('SELECT revision, run_state FROM roster_head').get(); }
    finally { db.close(); }
  }
  return { makeHost, selection, control, launch, approval, head };
}

function use(host: RosterRetentionHost) {
  assert.equal(host.attach(), true);
  const board = {};
  const access = bindRosterRetention(host.profile, board, scope);
  const initial = access.initialPolicy;
  const permit = host.prepareEnable(board);
  assert.ok(permit);
  assert.equal(host.enable(board, permit), true);
  return { board, access, initial, permit };
}

test('RA1 requires independent inputs, exact immutable observations and positive custody before durable attach', t => {
  const f = fixture(t);
  let getterCalls = 0;
  const getter = Object.freeze({ ...f.launch, get validUntil() { getterCalls++; return 30; } });
  const wrongResource = Object.freeze({ ...f.launch.resource, generation: 2n });
  const wrongBinding = Object.freeze({ ...f.approval.resource, binding: Object.freeze({ ...binding, audience: 'other' }) });
  for (const observed of [undefined, getter, Object.freeze({ ...f.launch, resource: wrongResource }),
    Object.freeze({ ...f.launch, owner: {} }), Object.freeze({ ...f.launch, revision: 0n }),
    Object.freeze({ ...f.launch, validUntil: Infinity }),
    Object.freeze({ ...f.launch, revision: 10n, custody: 'copy-or-restore' as const }),
    Object.freeze({ ...f.launch, revision: 11n, priorCustody: 'unconfirmed' as const })]) {
    f.control.launch = () => observed;
    assert.throws(() => f.makeHost().attach(), authorizationError);
  }
  const nextLaunch = Object.freeze({ ...f.launch, revision: 12n });
  f.control.launch = () => nextLaunch;
  for (const observed of [Object.freeze({ ...f.approval, resource: wrongBinding }),
    Object.freeze({ ...f.approval, config: { ...f.approval.config } })]) {
    f.control.approval = () => observed;
    assert.throws(() => f.makeHost().attach(), authorizationError);
  }
  assert.throws(() => f.makeHost({ ...f.selection, approvalAuthority: { ...f.selection.approvalAuthority, owner: f.launch.owner } }),
    authorizationError);
  assert.equal(getterCalls, 0);
  assert.equal(f.head()?.revision, 1n);
  assert.equal(f.head()?.run_state, 'clean');
});

test('RA2 sealed E binds to only the exact Board and contributes no dispatch or writer permit', t => {
  const f = fixture(t);
  const host = f.makeHost();
  assert.equal(host.attach(), true);
  const unbound: unknown = Reflect.apply(host.prepareEnable, host, []);
  assert.equal(unbound, undefined);
  assert.equal(Reflect.apply(host.enable, host, [undefined, unbound]), false);
  for (const invalid of [undefined, null, 'board']) {
    assert.throws(() => Reflect.apply(bindRosterRetention, undefined, [host.profile, invalid, scope]), authorizationError);
  }
  const owner = {};
  const access = bindRosterRetention(host.profile, owner, scope);
  assert.deepEqual(access.initialPolicy, narrow);
  assert.equal(access.matchesBinding(binding), true);
  assert.equal(access.matchesBinding({ ...binding, issuer: 'other' }), false);
  assert.equal(access.inspect(), undefined);
  assert.equal(access.stage(access.initialPolicy, { kind: 'remove-member', target }), undefined);
  assert.equal(host.prepareEnable({}), undefined);
  const permit = host.prepareEnable(owner);
  assert.ok(permit);
  assert.equal(host.enable({}, permit), false);
  assert.equal(access.inspect(), undefined);
  const prepared = host.prepareEnable(owner);
  assert.ok(prepared);
  assert.equal(Reflect.apply(host.enable, host, [undefined, prepared]), false);
  const ready = host.prepareEnable(owner);
  assert.ok(ready);
  assert.equal(host.enable(owner, ready), true);
  assert.ok(access.inspect());
  assert.throws(() => access.initialPolicy, authorizationError);
  assert.throws(() => bindRosterRetention(host.profile, owner, scope), authorizationError);
  assert.equal(access.inspect(), undefined);
});

test('RA3 rechecks captured observations after the actual attach and before enabling', async t => {
  await t.test('a post-attach loss stays closed with the running owner', sub => {
    const f = fixture(sub);
    let calls = 0;
    f.control.launch = () => ++calls < 3 ? f.launch : undefined;
    let closed = false;
    f.control.onClosed = () => { closed = true; };
    const host = f.makeHost();
    assert.equal(host.attach(), false);
    assert.ok(closed);
    assert.throws(() => bindRosterRetention(host.profile, {}, scope), authorizationError);
    assert.deepEqual(host.closeAfterJoin('unhealthy'), { kind: 'dirty' });
    assert.equal(f.head()?.revision, 2n);
    assert.equal(f.head()?.run_state, 'running');
  });
  await t.test('expiry between final staging and enable is exclusive at the deadline', sub => {
    const f = fixture(sub);
    const host = f.makeHost();
    assert.equal(host.attach(), true);
    const board = {};
    const access = bindRosterRetention(host.profile, board, scope);
    const permit = host.prepareEnable(board);
    assert.ok(permit);
    f.control.now = () => f.approval.validUntil;
    let closed = false;
    f.control.onClosed = () => { closed = true; };
    assert.equal(host.enable(board, permit), false);
    assert.equal(access.inspect(), undefined);
    assert.ok(closed);
  });
});

test('RA4 final-time guard has no G/A supplier after original inspection and closes at expiry', t => {
  const f = fixture(t);
  let launchCalls = 0, approvalCalls = 0;
  f.control.launch = () => { launchCalls++; return f.launch; };
  f.control.approval = () => { approvalCalls++; return f.approval; };
  const host = f.makeHost();
  const { access } = use(host);
  const permit = access.inspect();
  assert.ok(permit);
  const before = [launchCalls, approvalCalls];
  f.control.now = () => 19;
  assert.equal(access.finalTime(permit), 19);
  assert.deepEqual([launchCalls, approvalCalls], before);
  let dispatch = true;
  f.control.onClosed = () => { dispatch = false; };
  f.control.now = () => 20;
  assert.equal(access.finalTime(permit), undefined);
  assert.equal(dispatch, false);
  f.control.now = () => 19;
  assert.equal(access.inspect(), undefined);
  assert.equal(host.closeAfterJoin('healthy').kind, 'clean');
});

test('RA5 closes on G/A supersession and rejects source-lifetime regression and equivocation', t => {
  const f = fixture(t);
  const first = f.makeHost();
  const { access, permit } = use(first);
  let closed = 0;
  f.control.onClosed = () => { closed++; };
  const approval = Object.freeze({ ...f.approval, revision: 10n });
  f.control.approval = () => approval;
  assert.equal(access.inspect(), undefined);
  assert.equal(closed, 1);
  assert.equal(access.finalTime(permit), undefined);
  assert.equal(first.closeAfterJoin('healthy').kind, 'clean');
  const successorG = Object.freeze({ ...f.launch, revision: 10n, priorCustody: 'joined-clean-close-and-exit' as const });
  f.control.launch = () => successorG;
  f.control.approval = () => f.approval;
  assert.throws(() => f.makeHost().attach(), authorizationError);
  f.control.approval = () => Object.freeze({ ...approval, validUntil: 19 });
  assert.throws(() => f.makeHost().attach(), authorizationError);
  f.control.approval = () => approval;
  assert.throws(() => f.makeHost().attach(), authorizationError);
  assert.equal(f.head()?.revision, 3n);
});

test('RA5 accounts for newer valid observations even when the peer denies attach or recheck', async t => {
  await t.test('closed G cannot mask newer A at attach', sub => {
    const f = fixture(sub);
    const first = f.makeHost();
    use(first);
    assert.equal(first.closeAfterJoin('healthy').kind, 'clean');
    const before = f.head();
    assert.equal(before?.run_state, 'clean');
    const closedG = Object.freeze({ ...f.launch, revision: 10n, admission: 'closed' as const });
    const newerA = Object.freeze({ ...f.approval, revision: 10n,
      config: validateRosterPolicy({ ...narrow, spaces: [] }, binding) });
    f.control.launch = () => closedG;
    f.control.approval = () => newerA;
    assert.throws(() => f.makeHost().attach(), authorizationError);
    const openG = Object.freeze({ ...f.launch, revision: 11n, priorCustody: 'joined-clean-close-and-exit' as const });
    f.control.launch = () => openG;
    f.control.approval = () => f.approval;
    assert.throws(() => f.makeHost().attach(), authorizationError);
    assert.deepEqual(f.head(), before);
  });
  for (const unavailable of ['missing', 'throwing', 'invalid'] as const) {
    await t.test(`${unavailable} A cannot mask newer G at attach`, sub => {
      const f = fixture(sub);
      const first = f.makeHost();
      use(first);
      assert.equal(first.closeAfterJoin('healthy').kind, 'clean');
      const before = f.head();
      assert.equal(before?.run_state, 'clean');
      const newerG = Object.freeze({ ...f.launch, revision: 10n, priorCustody: 'joined-clean-close-and-exit' as const });
      const invalidA = Object.freeze({ ...f.approval, revision: 10n, config: { ...f.approval.config } });
      f.control.launch = () => newerG;
      f.control.approval = {
        missing: () => undefined,
        throwing: () => { throw new Error('A unavailable'); },
        invalid: () => invalidA,
      }[unavailable];
      assert.throws(() => f.makeHost().attach());
      f.control.launch = () => f.launch;
      f.control.approval = () => f.approval;
      assert.throws(() => f.makeHost().attach(), authorizationError);
      assert.deepEqual(f.head(), before);
      f.control.launch = () => newerG;
      assert.equal(f.makeHost().attach(), true);
    });
  }
  await t.test('equivocating G cannot mask newer A at live recheck', sub => {
    const f = fixture(sub);
    const first = f.makeHost();
    const { access, permit } = use(first);
    const forkG = Object.freeze({ ...f.launch, validUntil: 29 });
    const newerA = Object.freeze({ ...f.approval, revision: 10n });
    f.control.launch = () => forkG;
    f.control.approval = () => newerA;
    assert.equal(access.inspect(), undefined);
    assert.equal(access.finalTime(permit), undefined);
    assert.equal(first.closeAfterJoin('healthy').kind, 'clean');
    const before = f.head();
    assert.equal(before?.run_state, 'clean');
    f.control.launch = () => f.launch;
    assert.throws(() => f.makeHost().attach(), authorizationError);
    const openG = Object.freeze({ ...f.launch, revision: 10n, priorCustody: 'joined-clean-close-and-exit' as const });
    f.control.launch = () => openG;
    f.control.approval = () => f.approval;
    assert.throws(() => f.makeHost().attach(), authorizationError);
    assert.deepEqual(f.head(), before);
  });
  await t.test('throwing A cannot mask newer closed G at live recheck', sub => {
    const f = fixture(sub);
    const first = f.makeHost();
    const { access, permit } = use(first);
    const closedG = Object.freeze({ ...f.launch, revision: 10n, admission: 'closed' as const });
    f.control.launch = () => closedG;
    f.control.approval = () => { throw new Error('A unavailable'); };
    assert.equal(access.inspect(), undefined);
    assert.equal(access.finalTime(permit), undefined);
    assert.equal(first.closeAfterJoin('healthy').kind, 'clean');
    const before = f.head();
    assert.equal(before?.run_state, 'clean');
    f.control.launch = () => f.launch;
    f.control.approval = () => f.approval;
    assert.throws(() => f.makeHost().attach(), authorizationError);
    assert.deepEqual(f.head(), before);
  });
});

test('RA6 a rewound/nonfinite clock or reentrant evidence cannot revive dispatch or certify a clean close', async t => {
  for (const [name, invalidTime] of [['rewind', 9], ['nonfinite', NaN]] as const) await t.test(name, sub => {
    const f = fixture(sub);
    const host = f.makeHost();
    const { access, permit } = use(host);
    let revoked = false;
    f.control.onClosed = () => { revoked = true; };
    f.control.now = () => invalidTime;
    assert.equal(access.finalTime(permit), undefined);
    assert.ok(revoked);
    assert.equal(host.closeAfterJoin('healthy').kind, 'dirty');
  });
  await t.test('reentrant evidence', sub => {
    const f = fixture(sub);
    const host = f.makeHost();
    const { access } = use(host);
    f.control.launch = () => {
      assert.equal(access.inspect(), undefined);
      return f.launch;
    };
    assert.equal(access.inspect(), undefined);
    assert.equal(host.closeAfterJoin('healthy').kind, 'dirty');
  });
});

test('RA7 retains the exact reduction, not incidental narrowing, and refuses unchecked prior exit', t => {
  const f = fixture(t);
  const host = f.makeHost();
  const { access, initial } = use(host);
  const staged = access.stage(initial, { kind: 'remove-member', target });
  assert.ok(staged);
  const permit = access.inspect();
  assert.ok(permit);
  assert.equal(access.finalTime(permit), 10);
  assert.deepEqual(staged.next.spaces[0], { id: 'area/sub', audience: [admin], approvers: [] });
  assert.deepEqual(access.checkpoint(staged.checkpoint), { kind: 'retained', diskRevision: 3n });
  const close = host.closeAfterJoin('healthy');
  assert.equal(close.kind, 'clean');
  assert.equal(host.closeAfterJoin('healthy'), close);
  const unconfirmed = Object.freeze({ ...f.launch, revision: 10n, priorCustody: 'unconfirmed' as const });
  f.control.launch = () => unconfirmed;
  assert.throws(() => f.makeHost().attach(), authorizationError);
  assert.equal(f.head()?.run_state, 'clean');
  assert.equal(f.head()?.revision, 4n);
  const confirmed = Object.freeze({ ...unconfirmed, revision: 11n, priorCustody: 'joined-clean-close-and-exit' as const });
  const reapproved = Object.freeze({ ...f.approval, revision: 10n, config: seed });
  f.control.launch = () => confirmed;
  f.control.approval = () => reapproved;
  const reopened = f.makeHost();
  const { initial: after } = use(reopened);
  assert.deepEqual(after.roster.map(row => row.identity), [admin, hidden]);
  assert.deepEqual(after.spaces[0]?.audience, [admin, hidden]);
  assert.deepEqual(after.spaces[0]?.approvers, []);
  assert.equal(reopened.closeAfterJoin('healthy').kind, 'clean');
});

test('RA8 a stale checkpoint closes before returning and never releases a healthy receipt', t => {
  const f = fixture(t);
  const host = f.makeHost();
  const { access, initial } = use(host);
  const stale = access.stage(initial, { kind: 'remove-approver', target, spaceId: 'area/sub' });
  const current = access.stage(initial, { kind: 'remove-member', target });
  assert.ok(stale && current);
  assert.equal(access.checkpoint(current.checkpoint).kind, 'retained');
  let accepts = true;
  f.control.onClosed = () => { accepts = false; };
  assert.equal(access.checkpoint(stale.checkpoint).kind, 'applied-unconfirmed-closed');
  assert.equal(accepts, false);
  assert.equal(access.inspect(), undefined);
  assert.equal(host.closeAfterJoin('healthy').kind, 'dirty');
  assert.equal(f.head()?.run_state, 'running');
});
