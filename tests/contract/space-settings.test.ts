import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextSpaceSettingsRevision, parseSpaceSettingsValue } from '../../src/domain/space-settings.js';
import type { ConfigActionContext, ConfigReadContext } from '../../src/server/auth.js';
import type { SpaceSettingsCatalogGrant } from '../../src/server/space-settings.js';
import { admin, pauseTransition, reader, sibling, spaceSettingsFixture, startTime, target } from '../support/space-settings-fixture.js';

type Fixture = ReturnType<typeof spaceSettingsFixture>;
type Credential = Awaited<ReturnType<Fixture['credentials']>>;
type PolicyEdit = Parameters<Fixture['authority']['revise']>[0];

function draft(displayName = 'Morning notes', exampleText = 'Preserve this text.\n  Including these spaces. ') {
  return { schemaVersion: 1, displayName, template: { version: 1, scenario: 'bug', defaultKind: 'bug', exampleText } };
}

async function mutation(f: Fixture, credential: Credential) {
  const context = await f.settings.authenticateConfigMutation(credential.token, 'space.configure', credential.csrf);
  assert.ok(context);
  return context;
}

async function readContext(f: Fixture, credential: Credential) {
  const context = await f.settings.authenticateConfigRead(credential.token);
  assert.ok(context);
  return context;
}

async function read(f: Fixture, credential: Credential, path = target) {
  return f.settings.readSpaceSettings(await readContext(f, credential), path);
}

async function present(f: Fixture, credential: Credential, path = target) {
  const context = await readContext(f, credential);
  const result = await f.settings.readSpaceSettings(context, path);
  assert.ok(result.kind === 'present');
  return { ...result, context };
}

async function insert(f: Fixture, credential: Credential, path = target) {
  const result = await f.settings.insertSpaceSettings(await mutation(f, credential), path, draft());
  assert.ok(result.kind === 'inserted');
  return result.ref;
}

function held<T>(pause: { readonly entered: Promise<void> }, operation: Promise<T>) {
  return Promise.race([pause.entered, operation.then(() => assert.fail('operation settled without reaching barrier'))]);
}

test('S1 real insert, independent read, and revision-checked changes to both display and template', async () => {
  const f = spaceSettingsFixture();
  const writer = await f.credentials();
  const viewer = await f.credentials(reader.subject);
  const empty = await read(f, viewer);
  assert.equal(empty.kind, 'absent');
  await insert(f, writer);
  const old = await present(f, viewer);
  const { value, observation, context, scope } = old;
  assert.deepEqual(value, { ...draft(), spaceId: target, settingsId: value.settingsId, revision: 1n });
  assert.deepEqual(scope, { tenantId: f.binding.auth.tenantId, installationId: f.binding.auth.installationId,
    issuer: f.binding.auth.issuer, audience: f.binding.auth.audience, boardId: f.binding.auth.boardId,
    resource: f.binding.resource, incarnation: f.binding.incarnation });
  assert.equal(f.settings.isCurrent(context, observation), true);
  const changed = draft('Evening notes', 'Different editable text');
  const result = await f.settings.editSpaceSettings(await mutation(f, writer), target, value, changed);
  assert.equal(result.kind, 'edited');
  assert.deepEqual((await present(f, viewer)).value,
    { ...changed, spaceId: target, settingsId: value.settingsId, revision: 2n });
  assert.equal(f.settings.isCurrent(context, observation), false);
});

test('S2 exact schema: present null, absence, incompatibility and read unavailability stay distinct', async () => {
  const f = spaceSettingsFixture();
  const writer = await f.credentials();
  const viewer = await f.credentials(reader.subject);
  const base = draft();
  const nested = base.template;
  const nullValue = { schemaVersion: 1, displayName: 'Without template', template: null };
  assert.equal((await read(f, viewer)).kind, 'absent');
  for (const malformed of [
    { ...base, schemaVersion: 2 }, { ...base, additional: null }, { displayName: base.displayName, schemaVersion: 1 },
    { ...base, template: { ...nested, version: 2 } }, { ...base, template: { ...nested, extra: true } },
    { ...base, template: { ...nested, scenario: 'unknown' } }, { ...base, template: { ...nested, defaultKind: 'other' } },
    { ...base, template: { ...nested, exampleText: '' } }, { ...base, template: { ...nested, exampleText: 'x'.repeat(10_001) } },
  ]) {
    assert.deepEqual(await f.settings.insertSpaceSettings(await mutation(f, writer), target, malformed), { kind: 'incompatible' });
  }
  for (const invalid of ['Notes/sample', '/notes/sample', 'notes//sample', 'notes/sample\n', 'x'.repeat(2049)]) {
    assert.deepEqual(await f.settings.insertSpaceSettings(await mutation(f, writer), invalid, base), { kind: 'denied' });
  }
  assert.equal((await read(f, viewer)).kind, 'absent');
  const stored = await f.settings.insertSpaceSettings(await mutation(f, writer), target, nullValue);
  assert.ok(stored.kind === 'inserted');
  const expected = { ...nullValue, spaceId: target, ...stored.ref };
  assert.deepEqual((await present(f, viewer)).value, expected);
  assert.deepEqual(await f.settings.editSpaceSettings(await mutation(f, writer), target, stored.ref,
    { ...base, schemaVersion: 2 }), { kind: 'incompatible' });
  for (const phase of ['before', 'after'] as const) {
    f.hooks[phase] = () => { throw new Error('reader unavailable'); };
    assert.deepEqual(await read(f, viewer), { kind: 'unavailable' });
    delete f.hooks[phase];
  }
  assert.deepEqual((await present(f, viewer)).value, expected);
});

test('S3 equal inserts and same-revision edits each have one winner; conflicts preserve the winner', async () => {
  const f = spaceSettingsFixture();
  const writer = await f.credentials();
  const viewer = await f.credentials(reader.subject);
  const [a, b] = await Promise.all([mutation(f, writer), mutation(f, writer)]);
  const inserted = await Promise.all([f.settings.insertSpaceSettings(a, target, draft()), f.settings.insertSpaceSettings(b, target, draft())]);
  assert.deepEqual(inserted.map(({ kind }) => kind).sort(), ['conflict', 'inserted']);
  const { value } = await present(f, viewer);
  const [c, d] = await Promise.all([mutation(f, writer), mutation(f, writer)]);
  const left = draft('Left');
  const right = draft('Right');
  const edits = await Promise.all([f.settings.editSpaceSettings(c, target, value, left), f.settings.editSpaceSettings(d, target, value, right)]);
  assert.deepEqual(edits.map(({ kind }) => kind).sort(), ['conflict', 'edited']);
  const winner = (await present(f, viewer)).value;
  assert.deepEqual(winner, { ...(edits[0]?.kind === 'edited' ? left : right), spaceId: target, settingsId: value.settingsId, revision: 2n });
  const max = 2n ** 63n - 1n;
  assert.equal(nextSpaceSettingsRevision(max - 1n), max);
  assert.equal(nextSpaceSettingsRevision(max), undefined);
  for (const stale of [value, { ...winner, settingsId: 'different' }, { ...winner, revision: max + 1n }]) {
    assert.deepEqual(await f.settings.editSpaceSettings(await mutation(f, writer), target, stale, draft()), { kind: 'conflict' });
    assert.deepEqual((await present(f, viewer)).value, winner);
  }
});

test('S4 independent instances cannot substitute opaque reads or row references', async (t) => {
  for (const [name, change] of [
    ['equal advertised scope', {}], ['different resource', { resource: 'foreign-settings' }],
    ['different incarnation', { incarnation: 2n }],
  ] as const) await t.test(name, async () => {
    const f = spaceSettingsFixture();
    const other = spaceSettingsFixture(change);
    const writer = await f.credentials();
    const foreignWriter = await other.credentials();
    await insert(f, writer);
    await insert(other, foreignWriter);
    const local = await present(f, writer);
    const foreign = await present(other, foreignWriter);
    assert.deepEqual({ ...foreign.value, settingsId: local.value.settingsId }, local.value);
    assert.equal(other.settings.isCurrent(foreign.context, foreign.observation), true);
    assert.equal(f.settings.isCurrent(foreign.context, foreign.observation), false);
    assert.equal(f.settings.isCurrent(local.context, foreign.observation), false);
    assert.equal(f.settings.isCurrent(foreign.context, local.observation), false);
    assert.equal(f.settings.isCurrent(local.context, local.observation), true);
    assert.deepEqual(await f.settings.readSpaceSettings(await readContext(other, foreignWriter), target), { kind: 'denied' });
    assert.deepEqual(await f.settings.removeSpaceSettings(await mutation(other, foreignWriter), target, local.value), { kind: 'denied' });
    assert.deepEqual(await f.settings.editSpaceSettings(await mutation(f, writer), target, foreign.value, draft()), { kind: 'conflict' });
    assert.deepEqual((await present(f, writer)).value, local.value);
  });
});

test('S4 real deletion ends currentness and same-valued replacement at revision one has a new ID', async () => {
  const f = spaceSettingsFixture();
  const writer = await f.credentials();
  const viewer = await f.credentials(reader.subject);
  await insert(f, writer);
  const old = await present(f, viewer);
  assert.equal((await f.settings.removeSpaceSettings(await mutation(f, writer), target, old.value)).kind, 'removed');
  assert.equal((await read(f, viewer)).kind, 'absent');
  assert.equal(f.settings.isCurrent(old.context, old.observation), false);
  await insert(f, writer);
  const replacement = await present(f, viewer);
  assert.notEqual(replacement.value.settingsId, old.value.settingsId);
  assert.deepEqual({ ...replacement.value, settingsId: old.value.settingsId }, old.value);
  assert.equal(f.settings.isCurrent(old.context, old.observation), false);
  assert.deepEqual(await f.settings.removeSpaceSettings(await mutation(f, writer), target, old.value), { kind: 'conflict' });
  assert.deepEqual((await present(f, viewer)).value, replacement.value);
});

test('S5 signed credential, opaque read/write separation and exact action and CSRF', async () => {
  const f = spaceSettingsFixture();
  const writer = await f.credentials();
  const unrelated = await f.credentials();
  const { settings } = f;
  const wrongAction = 'member.invite';
  const wrongCsrf = await f.auth.csrfToken(writer.token, wrongAction);
  const otherAction = await settings.authenticateConfigMutation(writer.token, wrongAction, wrongCsrf);
  const validRead = await readContext(f, writer);
  const validWrite = await mutation(f, writer);
  assert.ok(otherAction);
  assert.deepEqual(await f.auth.authenticate(writer.token), {
    tenantId: f.binding.auth.tenantId, installationId: f.binding.auth.installationId, identity: admin,
  });
  assert.equal(await f.login(admin.subject, 'https://other.invalid'), undefined);
  assert.equal(await settings.authenticateConfigMutation(writer.token, 'space.configure', wrongCsrf), undefined);
  assert.equal(await settings.authenticateConfigMutation(unrelated.token, 'space.configure', writer.csrf), undefined);
  for (const forged of [otherAction, { ...validWrite }, validRead as unknown as ConfigActionContext]) {
    assert.deepEqual(await settings.insertSpaceSettings(forged, target, draft()), { kind: 'denied' });
  }
  assert.deepEqual(await settings.readSpaceSettings(validWrite as unknown as ConfigReadContext, target), { kind: 'denied' });
  const revoked = await mutation(f, writer);
  await f.auth.revokeSession(writer.token);
  assert.deepEqual(await settings.insertSpaceSettings(revoked, target, draft()), { kind: 'denied' });
  assert.equal(await settings.authenticateConfigRead(writer.token), undefined);
  assert.equal((await read(f, unrelated)).kind, 'absent');
  await insert(f, unrelated);
});

test('S6 actor, target audience, read rights and initial entitlement are independent conjuncts', async (t) => {
  const changes: [string, PolicyEdit][] = [
    ['admin', (p) => ({ ...p, config: { ...p.config, roster: p.config.roster.map((e) => ({ ...e, role: 'member' })) } })],
    ['roster', (p) => ({ ...p, config: { ...p.config, roster: p.config.roster.filter((e) => e.identity.subject !== admin.subject) } })],
    ['eligibility', (p) => ({ ...p, eligibility: p.eligibility.map((e) => ({ ...e, eligible: false })) })],
    ['contradictory eligibility', (p) => ({ ...p, eligibility: [...p.eligibility,
      ...p.eligibility.filter((e) => e.identity.subject === admin.subject).map((e) => ({ ...e, eligible: false }))] })],
    ['wrong issuer eligibility', (p) => ({ ...p, eligibility: p.eligibility.map((e) => ({ ...e,
      identity: { ...e.identity, issuer: 'https://other.invalid' } })) })],
    ['audience', (p) => ({ ...p, config: { ...p.config, spaces: p.config.spaces.map((e) => e.id === target
      ? { ...e, audience: [reader] } : e) } })],
    ['read right', (p) => ({ ...p, rights: p.rights.filter((e) => e.spaceId !== target || e.identity.subject !== admin.subject) })],
    ['principal', (p) => ({ ...p, rights: p.rights.map((e) => ({ ...e, principal: {} })) })],
    ['initial entitlement', (p) => ({ ...p, initial: p.initial.filter((e) => e.spaceId !== target) })],
    ['initial entitlement actor', (p) => ({ ...p, initial: p.initial.map((e) => ({ ...e, identity: reader })) })],
  ];
  for (const [name, revise] of changes) await t.test(name, async () => {
    const f = spaceSettingsFixture();
    const writer = await f.credentials();
    const policy = f.authority.current();
    f.authority.revise(revise);
    assert.deepEqual(await f.settings.insertSpaceSettings(await mutation(f, writer), target, draft()), { kind: 'denied' });
    f.authority.revise(() => policy);
    assert.equal((await read(f, writer)).kind, 'absent');
    await insert(f, writer);
  });
  const f = spaceSettingsFixture();
  const writer = await f.credentials();
  const viewer = await f.credentials(reader.subject);
  await insert(f, writer);
  await insert(f, writer, sibling);
  f.authority.revise((p) => ({ ...p, initial: [] }));
  const initial = (await present(f, viewer)).value;
  assert.deepEqual(await read(f, viewer, sibling), { kind: 'denied' });
  assert.deepEqual(await f.settings.editSpaceSettings(await mutation(f, viewer), target, initial, draft('Member edit')), { kind: 'denied' });
  assert.deepEqual(await f.settings.removeSpaceSettings(await mutation(f, viewer), target, initial), { kind: 'denied' });
  assert.deepEqual((await present(f, viewer)).value, initial);
  assert.equal((await f.settings.editSpaceSettings(await mutation(f, writer), target, initial, draft('Admin edit'))).kind, 'edited');
  assert.equal((await f.settings.removeSpaceSettings(await mutation(f, writer), target, (await present(f, viewer)).value)).kind, 'removed');
  assert.equal((await read(f, viewer)).kind, 'absent');
});

test('S6 live exact-target create-only rights deny settings reads and writes', async () => {
  const f = spaceSettingsFixture();
  const writer = await f.credentials();
  const viewer = await f.credentials(reader.subject);
  await insert(f, writer);
  const initial = (await present(f, writer)).value;
  const policy = f.authority.current();
  f.authority.revise((p) => ({ ...p, rights: p.rights.map((right) =>
    right.spaceId === target && right.identity.subject === admin.subject ? { ...right, actions: ['create'] } : right) }));

  assert.deepEqual(await read(f, writer), { kind: 'denied' });
  const changed = draft('Admin edit');
  assert.deepEqual(await f.settings.editSpaceSettings(await mutation(f, writer), target, initial, changed), { kind: 'denied' });
  assert.deepEqual((await present(f, viewer)).value, initial);

  f.authority.revise(() => policy);
  assert.equal((await f.settings.editSpaceSettings(await mutation(f, writer), target, initial, changed)).kind, 'edited');
  assert.deepEqual((await present(f, viewer)).value,
    { ...changed, spaceId: target, settingsId: initial.settingsId, revision: 2n });
});

test('S7 final transition vetoes credential and authority invalidated while held after scoped auth', async (t) => {
  const controls: [string, (f: Fixture, writer: Credential) => void | Promise<void>][] = [
    ['revocation', (f, writer) => f.auth.revokeSession(writer.token)],
    ['rotation', async (f, writer) => { assert.ok(await f.auth.rotateSession(writer.token)); }],
    ['row replacement with unchanged expiry', (f, writer) => {
      const [key] = f.sessions.sessionRows().keys();
      assert.ok(key);
      f.sessions.replaceSessionExpiry(key, writer.expiresAt);
      return f.auth.authenticate(writer.token).then((identity) => { assert.ok(identity); });
    }],
    ['epoch', (f) => f.sessions.advanceEpoch()], ['generation', (f) => f.sessions.advanceGeneration(admin.subject)],
    ['authority revision', (f) => f.authority.revise((p) => p)],
    ['foreign authority at the same numeric revision', (f) => {
      const foreign = f.replaceOwner().current();
      const own = f.authority.current();
      assert.equal(foreign.revision, own.revision);
      assert.equal(foreign.binding, own.binding);
      assert.notEqual(foreign.owner, own.owner);
    }],
  ];
  for (const [name, invalidate] of controls) await t.test(name, async () => {
    const f = spaceSettingsFixture();
    const writer = await f.credentials();
    const context = await mutation(f, writer);
    const pause = pauseTransition();
    f.hooks.before = pause.hold;
    const pending = f.settings.insertSpaceSettings(context, target, draft());
    await held(pause, pending);
    await invalidate(f, writer);
    delete f.hooks.before;
    pause.resume();
    assert.deepEqual(await pending, { kind: 'denied' });
    f.restoreOwner();
    const fresh = await f.credentials();
    assert.equal((await read(f, fresh)).kind, 'absent');
    assert.deepEqual(await f.settings.insertSpaceSettings(context, target, draft()), { kind: 'denied' });
    await insert(f, fresh);
  });
});

test('S7 final transition requires the exact immutable registration, even at the same authority revision', async (t) => {
  for (const [name, fields] of [
    ['equal fields, different registration identity', {}],
    ['source scope', { source: Object.freeze({}) }],
    ['resource scope', { resource: 'replacement-settings' }],
    ['incarnation scope', { incarnation: 2n }],
  ] as const) await t.test(name, async () => {
    const f = spaceSettingsFixture();
    const writer = await f.credentials();
    const viewer = await f.credentials(reader.subject);
    const initial = draft();
    const pause = pauseTransition();
    const context = await mutation(f, writer);
    f.hooks.before = pause.hold;
    const pending = f.settings.insertSpaceSettings(context, target, initial);
    await held(pause, pending);

    const registration = Object.freeze({ ...f.binding, ...fields });
    await f.authority.withRegistrationAtSameRevision(registration, async () => {
      // Context issuance checks the registration before any per-space proof is consulted.
      assert.equal(await f.settings.authenticateConfigRead(viewer.token), undefined);
      assert.equal(await f.settings.authenticateConfigMutation(writer.token, 'space.configure', writer.csrf), undefined);
      delete f.hooks.before;
      pause.resume();
      assert.deepEqual(await pending, { kind: 'denied' });
    });

    assert.deepEqual((await read(f, viewer)).kind, 'absent');
    const inserted = await f.settings.insertSpaceSettings(await mutation(f, writer), target, initial);
    assert.ok(inserted.kind === 'inserted');
    const stored = (await present(f, viewer)).value;
    assert.deepEqual(stored, { ...initial, spaceId: target, settingsId: stored.settingsId, revision: 1n });
  });
});

test('S7 a row extracted by the asynchronous auth read does not survive a winning rotation', async () => {
  const f = spaceSettingsFixture();
  const writer = await f.credentials();
  const pause = pauseTransition();
  f.authHooks.after = (operation) => { if (operation === 'read') return pause.hold(); };
  const pending = mutation(f, writer);
  await held(pause, pending);
  delete f.authHooks.after;
  const successor = await f.auth.rotateSession(writer.token);
  assert.ok(successor);
  pause.resume();
  assert.deepEqual(await f.settings.insertSpaceSettings(await pending, target, draft()), { kind: 'denied' });
  assert.equal((await read(f, await f.credentials())).kind, 'absent');
});

test('S7 finite final-time checks independently cover session, eligibility, read rights and initial entitlement', async (t) => {
  for (const proof of ['session', 'eligibility', 'rights', 'initial'] as const) {
    const cases = [
      ['at expiry', 1, 1, 0, false], ['fraction before expiry', 0.75, 1, 0, true],
      ...(proof === 'session' ? [] : [
        ['at lower bound', 1, 2, 1, true], ['before lower bound', 0.75, 2, 1, false],
        ['NaN expiry', 1, NaN, 0, false], ['infinite expiry', 1, Infinity, 0, false],
        ['infinite lower bound', 1, 2, -Infinity, false], ['NaN lower bound', 1, 2, NaN, false],
      ] as const),
    ] as const;
    for (const [name, time, expiry, lower, allowed] of cases) await t.test(`${proof}: ${name}`, async () => {
      const f = spaceSettingsFixture();
      const writer = await f.credentials();
      const viewer = await f.credentials(reader.subject);
      const base = proof === 'session' ? writer.expiresAt - 1 : startTime;
      if (proof !== 'session') f.authority.revise((p) => ({ ...p, [proof]: p[proof].map((e) =>
        e.identity.subject !== admin.subject ? e : { ...e, expiresAt: base + expiry, validFrom: base + lower }) }));
      const context = await mutation(f, writer);
      const pause = pauseTransition();
      f.hooks.before = pause.hold;
      const pending = f.settings.insertSpaceSettings(context, target, draft());
      await held(pause, pending);
      f.setTime(base + time);
      delete f.hooks.before;
      pause.resume();
      assert.equal((await pending).kind, allowed ? 'inserted' : 'denied');
      const freshViewer = proof === 'session' ? await f.credentials(reader.subject) : viewer;
      assert.equal((await read(f, freshViewer)).kind, allowed ? 'present' : 'absent');
    });
  }
  for (const time of [NaN, Infinity, -Infinity]) await t.test(`nonfinite sample: ${time}`, async () => {
    const f = spaceSettingsFixture();
    const writer = await f.credentials();
    const context = await mutation(f, writer);
    f.hooks.before = () => f.setTime(time);
    assert.deepEqual(await f.settings.insertSpaceSettings(context, target, draft()), { kind: 'denied' });
    delete f.hooks.before;
    f.setTime(startTime);
    assert.deepEqual(await f.settings.insertSpaceSettings(context, target, draft()), { kind: 'denied' });
    assert.equal((await read(f, writer)).kind, 'absent');
    await insert(f, writer);
  });
});

test('S8 before-transition fault proves no effect; lost insert/edit/remove ACKs never undo the actual effect', async (t) => {
  for (const operation of ['insert', 'edit', 'remove'] as const) await t.test(operation, async () => {
    const f = spaceSettingsFixture();
    const writer = await f.credentials();
    const viewer = await f.credentials(reader.subject);
    if (operation !== 'insert') await insert(f, writer);
    const old = operation === 'insert' ? undefined : (await present(f, viewer)).value;
    const changed = draft('Changed display', 'Changed template');
    const apply = (context: ConfigActionContext) => {
      if (operation === 'insert') return f.settings.insertSpaceSettings(context, target, changed);
      assert.ok(old);
      return operation === 'edit' ? f.settings.editSpaceSettings(context, target, old, changed) :
        f.settings.removeSpaceSettings(context, target, old);
    };
    f.hooks.before = () => { throw new Error('before transition'); };
    assert.deepEqual(await apply(await mutation(f, writer)), { kind: 'unavailable' });
    delete f.hooks.before;
    if (old === undefined) assert.equal((await read(f, viewer)).kind, 'absent');
    else assert.deepEqual((await present(f, viewer)).value, old);
    f.hooks.after = () => { throw new Error('lost ACK'); };
    const context = await mutation(f, writer);
    assert.deepEqual(await apply(context), { kind: 'unknown' });
    delete f.hooks.after;
    assert.deepEqual(await apply(context), { kind: 'denied' });
    if (operation === 'remove') assert.equal((await read(f, viewer)).kind, 'absent');
    else {
      const observed = (await present(f, viewer)).value;
      assert.deepEqual(observed, { ...changed, spaceId: target, settingsId: old?.settingsId ?? observed.settingsId,
        revision: operation === 'edit' ? 2n : 1n });
    }
  });
});

test('S8 postcommit credential/entitlement loss suppresses protected ACK without turning commit into rejection', async (t) => {
  for (const cause of ['revocation', 'session expiry', 'entitlement regrant'] as const) await t.test(cause, async () => {
    const f = spaceSettingsFixture();
    const writer = await f.credentials();
    const context = await mutation(f, writer);
    const pause = pauseTransition();
    f.hooks.after = (op) => { if (op === 'insert') return pause.hold(); };
    const pending = f.settings.insertSpaceSettings(context, target, draft());
    await held(pause, pending);
    const viewer = await f.credentials(reader.subject);
    const committed = (await present(f, viewer)).value;
    if (cause === 'revocation') await f.auth.revokeSession(writer.token);
    else if (cause === 'session expiry') f.setTime(writer.expiresAt);
    else {
      const policy = f.authority.current();
      f.authority.revise((p) => ({ ...p, initial: [] }));
      f.authority.revise(() => policy);
    }
    delete f.hooks.after;
    pause.resume();
    assert.deepEqual(await pending, { kind: 'committed-unpublished' });
    assert.deepEqual(await f.settings.insertSpaceSettings(context, sibling, draft()), { kind: 'denied' });
    assert.deepEqual((await present(f, await f.credentials(reader.subject))).value, committed);
  });
});

test('S8 an intervening sibling edit suppresses a held insert receipt without changing credential or authority', async () => {
  const f = spaceSettingsFixture();
  const writer = await f.credentials();
  const viewer = await f.credentials(reader.subject);
  await insert(f, writer, sibling);
  const before = (await present(f, writer, sibling)).value;
  const policy = f.authority.current();
  const pause = pauseTransition();
  const initial = draft();
  const context = await mutation(f, writer);
  f.hooks.after = (op) => { if (op === 'insert') return pause.hold(); };
  const pending = f.settings.insertSpaceSettings(context, target, initial);
  await held(pause, pending);
  const committed = (await present(f, viewer)).value;
  assert.deepEqual(committed, { ...initial, spaceId: target, settingsId: committed.settingsId, revision: 1n });

  const changed = draft('Intervening sibling edit');
  assert.equal((await f.settings.editSpaceSettings(await mutation(f, writer), sibling, before, changed)).kind, 'edited');
  assert.equal(f.authority.current(), policy);
  delete f.hooks.after;
  pause.resume();

  assert.deepEqual(await pending, { kind: 'committed-unpublished' });
  assert.deepEqual((await present(f, writer, sibling)).value,
    { ...changed, spaceId: sibling, settingsId: before.settingsId, revision: 2n });
  assert.deepEqual((await present(f, viewer)).value, committed);
});

test('S9 staged input and immutable output are independent of the real row and its observation token', async () => {
  const f = spaceSettingsFixture();
  const writer = await f.credentials();
  const viewer = await f.credentials(reader.subject);
  const other = await f.credentials(reader.subject);
  const input = draft();
  const pause = pauseTransition();
  f.hooks.before = pause.hold;
  const pending = f.settings.insertSpaceSettings(await mutation(f, writer), target, input);
  await held(pause, pending);
  input.displayName = 'Injected display';
  input.template.exampleText = 'Injected text';
  delete f.hooks.before;
  pause.resume();
  assert.equal((await pending).kind, 'inserted');
  const first = await present(f, viewer);
  assert.ok(first.value.template);
  assert.equal(Reflect.set(first.value, 'displayName', input.displayName), false);
  assert.equal(Reflect.set(first.value.template, 'exampleText', input.template.exampleText), false);
  assert.equal(f.settings.isCurrent(first.context, first.observation), true);
  assert.equal(f.settings.isCurrent(await readContext(f, viewer), first.observation), false);
  assert.equal(f.settings.isCurrent(await readContext(f, other), first.observation), false);
  assert.equal(f.settings.isCurrent(first.context, { ...first.observation }), false);
  assert.equal(f.settings.isCurrent(first.context, first.observation), true);
  const second = await present(f, other);
  assert.notEqual(first.value, second.value);
  assert.notEqual(first.value.template, second.value.template);
  assert.deepEqual(second.value, { ...draft(), spaceId: target, settingsId: first.value.settingsId, revision: 1n });
});

test('S9 observing nonfinite time closes the original retained read even after time recovers', async () => {
  const f = spaceSettingsFixture();
  const writer = await f.credentials();
  const viewer = await f.credentials(reader.subject);
  await insert(f, writer);
  const finite = startTime + 1;
  f.setTime(finite);
  const retained = await present(f, viewer);
  assert.equal(f.settings.isCurrent(retained.context, retained.observation), true);

  f.setTime(NaN);
  assert.equal(f.settings.isCurrent(retained.context, retained.observation), false);
  f.setTime(finite);
  assert.equal(f.settings.isCurrent(retained.context, retained.observation), false);

  const fresh = await present(f, viewer);
  assert.deepEqual(fresh.value, retained.value);
  assert.equal(f.settings.isCurrent(fresh.context, fresh.observation), true);
});

test('S9 late authority, reader revocation, and any settings-generation change veto held read publication', async (t) => {
  for (const cause of ['edit', 'remove', 'sibling edit', 'authority', 'reader revocation'] as const) await t.test(cause, async () => {
    const f = spaceSettingsFixture();
    const writer = await f.credentials();
    const viewer = await f.credentials(reader.subject);
    const ref = await insert(f, writer);
    const siblingRef = await insert(f, writer, sibling);
    const readerContext = await readContext(f, viewer);
    const old = await present(f, viewer);
    const pause = pauseTransition();
    f.hooks.after = (op) => { if (op === 'read') return pause.hold(); };
    const pending = f.settings.readSpaceSettings(readerContext, target);
    await held(pause, pending);
    if (cause === 'edit' || cause === 'sibling edit') {
      assert.equal((await f.settings.editSpaceSettings(await mutation(f, writer), cause === 'edit' ? target : sibling,
        cause === 'edit' ? ref : siblingRef, draft('Intervening edit'))).kind, 'edited');
    } else if (cause === 'remove') {
      assert.equal((await f.settings.removeSpaceSettings(await mutation(f, writer), target, ref)).kind, 'removed');
    } else if (cause === 'authority') f.authority.revise((p) => p);
    else await f.auth.revokeSession(viewer.token);
    delete f.hooks.after;
    pause.resume();
    assert.deepEqual(await pending, { kind: 'denied' });
    assert.equal(f.settings.isCurrent(old.context, old.observation), false);
    const fresh = await read(f, await f.credentials(reader.subject));
    if (cause === 'remove') assert.equal(fresh.kind, 'absent');
    else {
      assert.ok(fresh.kind === 'present');
      assert.equal(fresh.value.settingsId, ref.settingsId);
      assert.equal(fresh.value.revision, cause === 'edit' ? 2n : 1n);
      assert.equal(fresh.value.displayName, cause === 'edit' ? 'Intervening edit' : old.value.displayName);
    }
  });
});

async function observation(f: Fixture, viewer: Credential, path = target) {
  const context = await readContext(f, viewer);
  const result = await f.settings.readSpaceSettings(context, path);
  assert.ok(result.kind === 'absent' || result.kind === 'present');
  assert.equal(f.settings.isCurrent(context, result.observation), true);
  return { result, pair: { reader: context, observation: result.observation } };
}

async function reserve(f: Fixture, writer: Credential, viewer: Credential) {
  const context = await mutation(f, writer);
  const value = draft();
  const key = f.catalog.register(context, await readContext(f, viewer), value);
  const result = f.catalog.reserve(key, context);
  assert.ok(result.kind === 'reserved');
  return { key, context, capability: result.reservation, expected: { ...value,
    settingsId: result.settingsId, revision: 1n, spaceId: target } };
}

test('A preallocation freezes registered intent and creates no row; covered sibling generation needs a new exact pair', async () => {
  const f = spaceSettingsFixture({}, true);
  const writer = await f.credentials();
  const viewer = await f.credentials(reader.subject);
  const siblingBefore = await observation(f, writer, sibling);
  const initial = draft();
  const context = await mutation(f, writer);
  const key = f.catalog.register(context, await readContext(f, viewer), initial);
  initial.displayName = 'Not the registered value';
  initial.template.exampleText = 'Not the registered text';
  const reserved = f.catalog.reserve(key, context);
  assert.ok(reserved.kind === 'reserved');
  const expected = { ...draft(), spaceId: target, settingsId: reserved.settingsId, revision: 1n };
  const original = await observation(f, viewer);
  const abandoned = await reserve(f, writer, viewer);
  assert.deepEqual(f.catalog.close(abandoned.key, abandoned.capability), { kind: 'closed' });
  assert.deepEqual(f.catalog.reserve(abandoned.key, await mutation(f, writer)), { kind: 'denied' });
  assert.equal(f.settings.isCurrent(siblingBefore.pair.reader, siblingBefore.pair.observation), true);
  assert.equal(f.settings.isCurrent(original.pair.reader, original.pair.observation), true);
  assert.equal(original.result.kind, 'absent');
  const ordinary = await insert(f, writer, sibling);
  assert.equal(await read(f, viewer).then((r) => r.kind), 'absent');
  assert.deepEqual(await f.catalog.dispatch(key, reserved.reservation, await mutation(f, writer), original.pair),
    { kind: 'stale' });
  assert.equal(f.settings.isCurrent(original.pair.reader, original.pair.observation), false);
  const fresh = await observation(f, viewer);
  assert.deepEqual(await f.catalog.dispatch(key, reserved.reservation, await mutation(f, writer),
    { ...original.pair, reader: fresh.pair.reader }), { kind: 'denied' });
  assert.deepEqual(await f.catalog.dispatch(key, reserved.reservation, await mutation(f, writer), fresh.pair),
    { kind: 'delivered' });
  assert.deepEqual((await present(f, viewer)).value, expected);
  assert.equal(new Set([ordinary.settingsId, abandoned.expected.settingsId, reserved.settingsId]).size, 3);
});

test('A one issuance and settled pre-effect retry; matched calls serialize and foreign calls cannot join or poison', async () => {
  const f = spaceSettingsFixture({}, true);
  const foreign = spaceSettingsFixture({}, true);
  const writer = await f.credentials();
  const viewer = await f.credentials(reader.subject);
  const foreignWriter = await foreign.credentials();
  const foreignViewer = await foreign.credentials(reader.subject);
  const a = await reserve(f, writer, viewer);
  const b = await reserve(foreign, foreignWriter, foreignViewer);
  const other = await reserve(f, writer, viewer);
  const { pair } = await observation(f, viewer);
  const foreignPair = (await observation(foreign, foreignViewer)).pair;
  const attemptContext = await mutation(f, writer);
  const concurrent = await mutation(f, writer);
  const replacement = await mutation(f, await f.credentials());
  const wrongSubject = await mutation(f, viewer);
  const foreignContext = await mutation(foreign, foreignWriter);
  const duplicate = async () => assert.deepEqual(f.catalog.reserve(a.key, await mutation(f, writer)), { kind: 'denied' });
  await duplicate();
  assert.deepEqual(await f.catalog.dispatch(a.key, a.capability, a.context, pair), { kind: 'denied' });
  const paused = pauseTransition();
  f.hooks.before = async (op) => {
    if (op !== 'insert') return;
    await paused.hold();
    throw new Error('pre-transition delivery fault');
  };
  const running = f.catalog.dispatch(a.key, a.capability, attemptContext, pair);
  await held(paused, running);
  assert.deepEqual(await Promise.race([Promise.resolve({ kind: 'wrapper-aborted' }), running]), { kind: 'wrapper-aborted' });
  assert.deepEqual(f.catalog.inspect(a.key, a.capability), { kind: 'phase', phase: 'preparing', closed: false });
  assert.equal((await read(f, viewer)).kind, 'absent');
  assert.deepEqual(await f.catalog.dispatch(a.key, a.capability, concurrent, pair), { kind: 'busy' });
  for (const [key, handle, wrongOwner] of [
    [a.key, a.capability, {}], [{ ...a.key }, a.capability, undefined], [other.key, a.capability, undefined],
    [a.key, { ...a.capability }, undefined], [a.key, b.capability, undefined],
    [a.key, a.expected.settingsId as unknown as typeof a.capability, undefined],
  ] as const) {
    assert.deepEqual(await f.catalog.dispatch(key, handle, concurrent, pair, wrongOwner), { kind: 'denied' });
    assert.deepEqual(f.catalog.inspect(key, handle, wrongOwner), { kind: 'denied' });
    assert.deepEqual(f.catalog.close(key, handle, wrongOwner), { kind: 'denied' });
  }
  for (const invalid of [replacement, wrongSubject, foreignContext, { ...concurrent }]) {
    assert.deepEqual(await f.catalog.dispatch(a.key, a.capability, invalid, pair), { kind: 'denied' });
  }
  const otherReader = await f.credentials(reader.subject);
  assert.deepEqual(await f.catalog.dispatch(a.key, a.capability, concurrent,
    (await observation(f, otherReader)).pair), { kind: 'denied' });
  assert.deepEqual(await f.catalog.dispatch(a.key, a.capability, concurrent, foreignPair), { kind: 'denied' });
  assert.deepEqual(f.catalog.reserve({ ...a.key }, concurrent), { kind: 'denied' });
  delete f.hooks.before;
  paused.resume();
  assert.deepEqual(await running, { kind: 'no-effect' });
  assert.deepEqual(f.catalog.inspect(a.key, a.capability), { kind: 'phase', phase: 'no-effect', closed: false });
  assert.equal((await read(f, viewer)).kind, 'absent');
  await duplicate();
  assert.deepEqual(await f.catalog.dispatch(a.key, a.capability, attemptContext, pair), { kind: 'denied' });
  f.catalog.release(a.key);
  f.catalog.acquire(a.key);
  assert.deepEqual(await f.catalog.dispatch(a.key, a.capability, concurrent, pair), { kind: 'denied' });
  const refreshed = (await observation(f, viewer)).pair;
  assert.deepEqual(await f.catalog.dispatch(a.key, a.capability, concurrent, refreshed), { kind: 'delivered' });
  await duplicate();
  assert.deepEqual(f.catalog.close(a.key, a.capability), { kind: 'closed' });
  await duplicate();
  assert.deepEqual((await present(f, viewer)).value, a.expected);
  assert.deepEqual(await foreign.catalog.dispatch(b.key, b.capability, foreignContext, foreignPair), { kind: 'delivered' });
  assert.deepEqual((await present(foreign, foreignViewer)).value, b.expected);
});

test('A settled unsent reservation needs fresh absence from replacement coverage', async () => {
  const f = spaceSettingsFixture({}, true);
  const writer = await f.credentials();
  const viewer = await f.credentials(reader.subject);
  const a = await reserve(f, writer, viewer);
  const { pair, result } = await observation(f, viewer);
  assert.equal(result.kind, 'absent');
  f.hooks.before = (op) => { if (op === 'insert') throw new Error('known pre-entry fault'); };
  assert.deepEqual(await f.catalog.dispatch(a.key, a.capability, await mutation(f, writer), pair), { kind: 'no-effect' });
  delete f.hooks.before;
  f.catalog.release(a.key);
  f.catalog.replaceCoverage(target);
  assert.deepEqual(f.catalog.inspect(a.key, a.capability), { kind: 'phase', phase: 'no-effect', closed: false });
  f.catalog.acquire(a.key);

  assert.equal(f.settings.isCurrent(pair.reader, pair.observation), true);
  const context = await mutation(f, writer);
  assert.deepEqual(await f.catalog.dispatch(a.key, a.capability, context, pair), { kind: 'denied' });
  const fresh = await observation(f, viewer);
  assert.equal(fresh.result.kind, 'absent');
  assert.deepEqual(await f.catalog.dispatch(a.key, a.capability, context, fresh.pair), { kind: 'delivered' });
  assert.deepEqual((await present(f, viewer)).value, a.expected);
});

test('A a fresh attempt cannot reserve on a superseded component source', async () => {
  const f = spaceSettingsFixture({}, true);
  const writer = await f.credentials();
  const viewer = await f.credentials(reader.subject);
  const policy = f.authority.current();
  const source = f.catalog.replaceSource();
  const context = await mutation(f, writer);
  const key = f.catalog.register(context, await readContext(f, viewer), draft());
  assert.equal(f.authority.current(), policy);
  assert.deepEqual(f.catalog.reserve(key, context), { kind: 'denied' });
  assert.equal((await read(f, viewer)).kind, 'absent');
  const ordinary = await f.settings.insertSpaceSettings(context, target, draft());
  assert.ok(ordinary.kind === 'inserted');
  assert.deepEqual((await present(f, viewer)).value, { ...draft(), ...ordinary.ref, spaceId: target });

  const current = spaceSettingsFixture({ source }, true);
  const currentWriter = await current.credentials();
  const currentViewer = await current.credentials(reader.subject);
  const a = await reserve(current, currentWriter, currentViewer);
  const fresh = await observation(current, currentViewer);
  assert.equal(fresh.result.kind, 'absent');
  assert.deepEqual(await current.catalog.dispatch(a.key, a.capability, await mutation(current, currentWriter), fresh.pair),
    { kind: 'delivered' });
  assert.deepEqual((await present(current, currentViewer)).value, a.expected);
});

test('A held pre-effect admission rechecks reader, writer, authority, coverage and time before any effect', async (t) => {
  const cases = ['reader row', 'writer row', 'reader session deadline', 'reader right deadline', 'catalog deadline', 'authority owner',
    'catalog revoke/regrant', 'target interval', 'source', 'attempt', 'covered sibling', 'reader token retired',
    'NaN', 'Infinity', '-Infinity', 'rewind after expiry'] as const;
  for (const cause of cases) await t.test(cause, async () => {
    const f = spaceSettingsFixture({}, true);
    const viewer = await f.credentials(reader.subject);
    if (cause === 'reader session deadline') f.setTime(startTime + 1);
    const writer = await f.credentials();
    if (cause === 'reader right deadline') f.authority.revise((p) => ({ ...p, rights: p.rights.map((right) =>
      right.identity.subject === reader.subject ? { ...right, expiresAt: startTime + 1 } : right) }));
    if (cause === 'catalog deadline' || cause === 'rewind after expiry') f.authority.revise((p) =>
      ({ ...p, catalog: p.catalog?.map((grant) => ({ ...grant, expiresAt: startTime + 1 })) ?? [] }));
    const a = await reserve(f, writer, viewer);
    const { pair } = await observation(f, viewer);
    const pause = pauseTransition();
    f.hooks.before = pause.hold;
    const running = f.catalog.dispatch(a.key, a.capability, await mutation(f, writer), pair);
    await held(pause, running);
    delete f.hooks.before;
    if (cause === 'reader row') {
      const entry = [...f.sessions.sessionRows()].find(([, row]) => row.identity.subject === reader.subject);
      assert.ok(entry);
      f.sessions.replaceSessionExpiry(entry[0], viewer.expiresAt);
    } else if (cause === 'writer row') await f.auth.revokeSession(writer.token);
    else if (cause === 'reader session deadline') f.setTime(viewer.expiresAt);
    else if (cause === 'authority owner') f.replaceOwner();
    else if (cause === 'catalog revoke/regrant') {
      const policy = f.authority.current();
      f.authority.revise((p) => ({ ...p, catalog: [] }));
      f.authority.revise(() => policy);
    } else if (cause === 'target interval') f.catalog.release(a.key);
    else if (cause === 'source') f.catalog.replaceSource();
    else if (cause === 'attempt') f.catalog.replaceAttempt(a.key);
    else if (cause === 'covered sibling') await insert(f, writer, sibling);
    else if (cause === 'reader token retired') {
      // Genuine pairing was retired by an ordinary currentness check, not forged by the fault driver.
      f.setTime(NaN);
      assert.equal(f.settings.isCurrent(pair.reader, pair.observation), false);
      f.setTime(startTime);
    } else if (cause === 'rewind after expiry') {
      f.setTime(startTime + 1);
      f.rewindClockForTest(startTime);
    } else if (cause === 'reader right deadline' || cause === 'catalog deadline') f.setTime(startTime + 1);
    else f.setTime(Number(cause));

    pause.resume();
    const refreshable = cause === 'covered sibling';
    assert.deepEqual(await running, { kind: refreshable ? 'stale' : 'denied' });
    assert.deepEqual(f.catalog.inspect(a.key, a.capability), { kind: 'phase', phase: 'no-effect', closed: !refreshable });
    if (cause === 'authority owner') f.restoreOwner();
    if (['NaN', 'Infinity', '-Infinity'].includes(cause)) f.setTime(startTime);
    if (cause === 'reader right deadline') f.authority.revise((p) => ({ ...p, rights: p.rights.map((right) =>
      ({ ...right, expiresAt: startTime + 10 })) }));
    const freshViewer = cause === 'reader session deadline' ? await f.credentials(reader.subject) : viewer;
    assert.equal((await read(f, freshViewer)).kind, 'absent');
    if (cause === 'target interval') f.catalog.acquire(a.key);
    if (refreshable) {
      const fresh = (await observation(f, viewer)).pair;
      assert.deepEqual(await f.catalog.dispatch(a.key, a.capability, await mutation(f, writer), fresh), { kind: 'delivered' });
      assert.deepEqual((await present(f, viewer)).value, a.expected);
    } else {
      const freshWriter = cause === 'writer row' ? await f.credentials() : writer;
      assert.deepEqual(await f.catalog.dispatch(a.key, a.capability, await mutation(f, freshWriter),
        (await observation(f, freshViewer)).pair), { kind: 'denied' });
      assert.equal((await read(f, freshViewer)).kind, 'absent');
    }
  });
});

test('A transition samples time once for both principals, including inclusive activation and just-live expiry', async () => {
  const f = spaceSettingsFixture({}, true);
  const writer = await f.credentials();
  const viewer = await f.credentials(reader.subject);
  const deadline = startTime + 1;
  f.authority.revise((p) => ({ ...p,
    catalog: p.catalog?.map((grant) => ({ ...grant, validFrom: startTime, expiresAt: deadline })) ?? [],
    rights: p.rights.map((right) => ({ ...right, validFrom: startTime, expiresAt: deadline })),
    initial: p.initial.map((grant) => ({ ...grant, validFrom: startTime, expiresAt: deadline })),
  }));
  const a = await reserve(f, writer, viewer);
  const { pair } = await observation(f, viewer);
  const before = pauseTransition();
  const after = pauseTransition();
  f.hooks.before = before.hold;
  f.hooks.after = after.hold;
  const running = f.catalog.dispatch(a.key, a.capability, await mutation(f, writer), pair);
  await held(before, running);
  f.setTime(deadline - 0.25);
  const samples = f.clockSamples();
  before.resume();
  await held(after, running);
  assert.equal(f.clockSamples() - samples, 1);
  delete f.hooks.before;
  delete f.hooks.after;
  assert.deepEqual((await present(f, viewer)).value, a.expected);
  after.resume();
  assert.deepEqual(await running, { kind: 'delivered' });
});

test('A closing held preparation preserves owner accounting until actual no-effect settlement', async () => {
  const f = spaceSettingsFixture({}, true);
  const writer = await f.credentials();
  const viewer = await f.credentials(reader.subject);
  const a = await reserve(f, writer, viewer);
  const { pair } = await observation(f, viewer);
  const pause = pauseTransition();
  f.hooks.before = (op) => { if (op === 'insert') return pause.hold(); };
  const running = f.catalog.dispatch(a.key, a.capability, await mutation(f, writer), pair);
  try {
    await held(pause, running);
    assert.deepEqual(f.catalog.close(a.key, a.capability), { kind: 'closed' });
    assert.deepEqual(f.catalog.inspect(a.key, a.capability, {}), { kind: 'denied' });
    assert.deepEqual(f.catalog.inspect(a.key, a.capability), { kind: 'phase', phase: 'preparing', closed: true });
    assert.equal((await read(f, viewer)).kind, 'absent');
    const draining = f.catalog.drain();
    const pending = Symbol('pending');
    assert.equal(await Promise.race([running, draining, Promise.resolve(pending)]), pending);
    pause.resume();
    assert.deepEqual(await running, { kind: 'denied' });
    await draining;
  } finally {
    delete f.hooks.before;
    pause.resume();
    await f.catalog.drain();
  }
  assert.deepEqual(f.catalog.inspect(a.key, a.capability), { kind: 'phase', phase: 'no-effect', closed: true });
  const fresh = await observation(f, viewer);
  assert.equal(fresh.result.kind, 'absent');
  assert.deepEqual(await f.catalog.dispatch(a.key, a.capability, await mutation(f, writer), fresh.pair), { kind: 'denied' });
  assert.deepEqual(f.catalog.reserve(a.key, await mutation(f, writer)), { kind: 'denied' });
  assert.equal((await read(f, viewer)).kind, 'absent');
});

test('A actual settlement is independent of delivery loss and post-effect vetoes', async (t) => {
  for (const cause of ['lost ACK', 'close', 'catalog expiry', 'writer revocation', 'authority', 'source', 'attempt',
    'sibling generation', 'interval loss'] as const) await t.test(cause, async () => {
    const f = spaceSettingsFixture({}, true);
    const writer = await f.credentials();
    const viewer = await f.credentials(reader.subject);
    if (cause === 'catalog expiry') f.authority.revise((p) =>
      ({ ...p, catalog: p.catalog?.map((grant) => ({ ...grant, expiresAt: startTime + 1 })) ?? [] }));
    const a = await reserve(f, writer, viewer);
    const { pair } = await observation(f, viewer);
    const delivery = pauseTransition();
    f.hooks.after = async (op) => {
      if (op !== 'insert') return;
      await delivery.hold();
      if (cause === 'lost ACK') throw new Error('delivery failed after settlement');
    };
    const running = f.catalog.dispatch(a.key, a.capability, await mutation(f, writer), pair);
    await held(delivery, running);
    delete f.hooks.after;
    assert.deepEqual(f.catalog.inspect(a.key, a.capability), { kind: 'phase', phase: 'spent', closed: false });
    if (cause === 'close') f.catalog.close(a.key, a.capability);
    else if (cause === 'catalog expiry') f.setTime(startTime + 1);
    else if (cause === 'writer revocation') await f.auth.revokeSession(writer.token);
    else if (cause === 'authority') f.authority.revise((p) => p);
    else if (cause === 'source') f.catalog.replaceSource();
    else if (cause === 'attempt') f.catalog.replaceAttempt(a.key);
    else if (cause === 'sibling generation') await insert(f, writer, sibling);
    else if (cause === 'interval loss') {
      f.catalog.release(a.key);
      f.catalog.acquire(a.key);
    }
    delivery.resume();
    assert.deepEqual(await running, { kind: cause === 'lost ACK' ? 'unknown' : 'withheld' });
    await f.catalog.drain();
    const actual = await present(f, viewer);
    assert.deepEqual(actual.value, a.expected);
    assert.equal(f.settings.isCurrent(actual.context, actual.observation), true);
    assert.deepEqual(f.catalog.inspect(a.key, a.capability),
      { kind: 'phase', phase: 'spent', closed: cause !== 'lost ACK' && cause !== 'sibling generation' });
    const liveWriter = cause === 'writer revocation' ? await f.credentials() : writer;
    assert.deepEqual(await f.catalog.dispatch(a.key, a.capability, await mutation(f, liveWriter), pair), { kind: 'denied' });
    assert.deepEqual((await present(f, viewer)).value, a.expected);
  });
});

test('A replacing coverage after acknowledged delivery closes the spent reservation', async () => {
  const f = spaceSettingsFixture({}, true);
  const writer = await f.credentials();
  const viewer = await f.credentials(reader.subject);
  const a = await reserve(f, writer, viewer);
  const { pair } = await observation(f, viewer);
  let inserts = 0;
  f.hooks.before = (op) => { if (op === 'insert') ++inserts; };
  assert.deepEqual(await f.catalog.dispatch(a.key, a.capability, await mutation(f, writer), pair), { kind: 'delivered' });
  assert.deepEqual(f.catalog.inspect(a.key, a.capability), { kind: 'phase', phase: 'spent', closed: false });

  f.catalog.replaceCoverage(target);

  const actual = await present(f, viewer);
  assert.deepEqual(actual.value, a.expected);
  assert.deepEqual(f.catalog.inspect(a.key, a.capability), { kind: 'phase', phase: 'spent', closed: true });
  assert.deepEqual(await f.catalog.dispatch(a.key, a.capability, await mutation(f, writer),
    { reader: actual.context, observation: actual.observation }), { kind: 'denied' });
  assert.equal(inserts, 1);
  assert.deepEqual((await present(f, viewer)).value, a.expected);
});

test('A ordinary competitor is never adopted; a spent original is not recreated after edit or ABA', async () => {
  const f = spaceSettingsFixture({}, true);
  const writer = await f.credentials();
  const viewer = await f.credentials(reader.subject);
  const competitor = await reserve(f, writer, viewer);
  const a = await reserve(f, writer, viewer);
  const { pair } = await observation(f, viewer);
  assert.deepEqual(await f.catalog.dispatch(a.key, a.capability, await mutation(f, writer), pair), { kind: 'delivered' });
  const committed = await observation(f, viewer);
  assert.notEqual(a.expected.settingsId, competitor.expected.settingsId);
  assert.deepEqual(await f.catalog.dispatch(competitor.key, competitor.capability, await mutation(f, writer), committed.pair),
    { kind: 'conflict' });
  const changed = draft('Before initial confirmation');
  assert.equal((await f.settings.editSpaceSettings(await mutation(f, writer), target, a.expected, changed)).kind, 'edited');
  const edited = (await present(f, viewer)).value;
  assert.deepEqual(edited, { ...a.expected, ...changed, revision: 2n });
  assert.equal(f.settings.isCurrent(committed.pair.reader, committed.pair.observation), false);
  assert.equal((await f.settings.removeSpaceSettings(await mutation(f, writer), target, edited)).kind, 'removed');
  const absent = await observation(f, viewer);
  assert.deepEqual(await f.catalog.dispatch(a.key, a.capability, await mutation(f, writer), absent.pair), { kind: 'denied' });
  const newRef = await insert(f, writer);
  const replaced = (await present(f, viewer)).value;
  assert.deepEqual(replaced, { ...a.expected, settingsId: newRef.settingsId });
  assert.notEqual(replaced.settingsId, a.expected.settingsId);
  assert.deepEqual(f.catalog.inspect(a.key, a.capability), { kind: 'phase', phase: 'spent', closed: true });
});

test('A settled no-effect reacquisition cannot overwrite a legitimate ordinary insertion', async () => {
  const f = spaceSettingsFixture({}, true);
  const writer = await f.credentials();
  const viewer = await f.credentials(reader.subject);
  const a = await reserve(f, writer, viewer);
  const { pair } = await observation(f, viewer);
  f.hooks.before = () => { throw new Error('known pre-entry fault'); };
  assert.deepEqual(await f.catalog.dispatch(a.key, a.capability, await mutation(f, writer), pair), { kind: 'no-effect' });
  delete f.hooks.before;
  f.catalog.release(a.key);
  const winner = await insert(f, writer);
  f.catalog.acquire(a.key);
  assert.deepEqual(await f.catalog.dispatch(a.key, a.capability, await mutation(f, writer), (await observation(f, viewer)).pair),
    { kind: 'conflict' });
  assert.notEqual(winner.settingsId, a.expected.settingsId);
  assert.deepEqual((await present(f, viewer)).value, { ...a.expected, ...winner });
});

test('A catalog entitlement is separate, exact and finite; ordinary configuration stays live without it', async (t) => {
  type Grant = SpaceSettingsCatalogGrant;
  const mutations: [string, (grant: Grant) => Grant[]][] = [
    ['disabled', () => []], ['wrong cell', (g) => [{ ...g, cell: 'other' }]],
    ['wrong revision', (g) => [{ ...g, catalogRevision: 'other' }]],
    ['wrong actor', (g) => [{ ...g, identity: reader }]],
    ['wrong source binding', (g) => [{ ...g, binding: { ...g.binding, source: {} } }]],
    ['wrong target', (g) => [{ ...g, spaceId: sibling }]],
    ['wrong audience', (g) => [{ ...g, audience: [admin] }]],
    ['wrong effects', (g) => [{ ...g, effects: ['channel.create', 'settings.insert', 'settings.insert'] }]],
    ['duplicate grant', (g) => [g, g]], ['future lower bound', (g) => [{ ...g, validFrom: startTime + 0.25 }]],
    ['at expiry', (g) => [{ ...g, expiresAt: startTime }]],
    ['NaN lower bound', (g) => [{ ...g, validFrom: NaN }]],
    ['infinite lower bound', (g) => [{ ...g, validFrom: -Infinity }]],
    ['NaN expiry', (g) => [{ ...g, expiresAt: NaN }]], ['infinite expiry', (g) => [{ ...g, expiresAt: Infinity }]],
  ];
  for (const [name, change] of mutations) await t.test(name, async () => {
    const f = spaceSettingsFixture({}, true);
    f.authority.revise((p) => ({ ...p, catalog: p.catalog?.flatMap(change) ?? [] }));
    const writer = await f.credentials();
    const viewer = await f.credentials(reader.subject);
    const parsed = parseSpaceSettingsValue(draft());
    assert.ok(parsed);
    const context = await mutation(f, writer);
    const key = f.catalog.register(context, await readContext(f, viewer), parsed);
    assert.deepEqual(f.catalog.reserve(key, context), { kind: 'denied' });
    assert.equal((await read(f, viewer)).kind, 'absent');
    assert.deepEqual(await f.settings.insertSpaceSettings(context, target, draft()), { kind: 'denied' });
    const ordinary = await insert(f, writer);
    assert.deepEqual((await present(f, viewer)).value, { ...draft(), ...ordinary, spaceId: target });
    assert.equal((await f.settings.editSpaceSettings(await mutation(f, writer), target, ordinary, draft('Edited'))).kind, 'edited');
    const edited = (await present(f, viewer)).value;
    assert.equal((await f.settings.removeSpaceSettings(await mutation(f, writer), target, edited)).kind, 'removed');
    assert.equal((await read(f, viewer)).kind, 'absent');
  });
});

test('A actual ordinary store accepts exactly four matching scenario/default pairs', async () => {
  const f = spaceSettingsFixture();
  const writer = await f.credentials();
  const viewer = await f.credentials(reader.subject);
  const kinds = ['bug', 'feature', 'security', 'question', 'unknown'] as const;
  for (const scenario of kinds) for (const defaultKind of kinds) {
    const initial = draft('Exact schema', ' \n𝄞\t ');
    const input = { ...initial, template: { ...initial.template, scenario, defaultKind } };
    const result = await f.settings.insertSpaceSettings(await mutation(f, writer), target, input);
    if (scenario === defaultKind && scenario !== 'unknown') {
      assert.equal(result.kind, 'inserted');
      assert.ok(result.kind === 'inserted');
      assert.deepEqual(Object.keys(result).sort(), ['kind', 'ref']);
      assert.deepEqual((await present(f, viewer)).value, { ...input, ...result.ref, spaceId: target });
      assert.equal((await f.settings.removeSpaceSettings(await mutation(f, writer), target, result.ref)).kind, 'removed');
    } else {
      assert.deepEqual(result, { kind: 'incompatible' });
      assert.equal((await read(f, viewer)).kind, 'absent');
    }
  }
  assert.equal('reservation' in f.settings, false);
});

test('A a pending ordinary target writer blocks dispatch; unavailable and stale reads give no presence oracle', async () => {
  const f = spaceSettingsFixture({}, true);
  const writer = await f.credentials();
  const viewer = await f.credentials(reader.subject);
  const a = await reserve(f, writer, viewer);
  const { pair } = await observation(f, viewer);
  const blocked = pauseTransition();
  f.hooks.before = blocked.hold;
  const ordinary = f.settings.insertSpaceSettings(await mutation(f, writer), target, draft());
  await held(blocked, ordinary);
  f.hooks.before = (operation) => {
    if (operation === 'read') throw new Error('independent read unavailable');
  };
  const unread = await readContext(f, viewer);
  assert.deepEqual(await f.settings.readSpaceSettings(unread, target), { kind: 'unavailable' });
  assert.deepEqual(await f.catalog.dispatch(a.key, a.capability, await mutation(f, writer),
    { reader: unread, observation: pair.observation }), { kind: 'denied' });
  assert.deepEqual(await f.catalog.dispatch(a.key, a.capability, await mutation(f, writer), pair), { kind: 'stale' });
  delete f.hooks.before;
  assert.equal((await read(f, viewer)).kind, 'absent');
  const beforeCompetitor = (await observation(f, viewer)).pair;
  blocked.resume();
  const won = await ordinary;
  assert.ok(won.kind === 'inserted');
  assert.deepEqual(await f.catalog.dispatch(a.key, a.capability, await mutation(f, writer), beforeCompetitor), { kind: 'stale' });
  assert.deepEqual(await f.catalog.dispatch(a.key, a.capability, await mutation(f, writer),
    (await observation(f, viewer)).pair), { kind: 'conflict' });
  assert.deepEqual((await present(f, viewer)).value, { ...a.expected, ...won.ref });
});

test('A exact catalog grant does not bypass ordinary insert predicates', async (t) => {
  const changes: [string, PolicyEdit][] = [
    ['admin role', (p) => ({ ...p, config: { ...p.config,
      roster: p.config.roster.map((entry) => ({ ...entry, role: 'member' })) } })],
    ['eligibility', (p) => ({ ...p, eligibility: p.eligibility.filter((entry) => entry.identity.subject !== admin.subject) })],
    ['audience', (p) => ({ ...p, config: { ...p.config,
      spaces: p.config.spaces.map((space) => space.id === target ? { ...space, audience: [reader] } : space) },
    catalog: p.catalog?.map((grant) => ({ ...grant, audience: [reader] })) ?? [] })],
    ['read right', (p) => ({ ...p, rights: p.rights.filter((entry) => entry.identity.subject !== admin.subject) })],
    ['initial entitlement', (p) => ({ ...p, initial: [] })],
  ];
  for (const [name, change] of changes) await t.test(name, async () => {
    const f = spaceSettingsFixture({}, true);
    const writer = await f.credentials();
    const viewer = await f.credentials(reader.subject);
    const policy = f.authority.current();
    f.authority.revise(change);
    const value = parseSpaceSettingsValue(draft());
    assert.ok(value);
    const context = await mutation(f, writer);
    const key = f.catalog.register(context, await readContext(f, viewer), value);
    assert.deepEqual(f.catalog.reserve(key, context), { kind: 'denied' });
    assert.equal((await read(f, viewer)).kind, 'absent');
    f.authority.revise(() => policy);
    const allowed = await reserve(f, writer, viewer);
    assert.deepEqual(await f.catalog.dispatch(allowed.key, allowed.capability, await mutation(f, writer),
      (await observation(f, viewer)).pair), { kind: 'delivered' });
    assert.deepEqual((await present(f, viewer)).value, allowed.expected);
  });
});
