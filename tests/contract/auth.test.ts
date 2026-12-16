import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { test } from 'node:test';
import { authorizeSpaceAction } from '../../src/server/access.js';
import {
  evaluateAssistantChange, evaluateAssistantWork, type AssistantChange, type AssistantEvidence, type AssistantWork,
} from '../../src/server/assistant-policy.js';
import {
  AuthStorageError, createAuth, createCommandAuthenticator, createConfigAuthenticator,
  type AuthenticatedIdentity, type ConfigActionContext, type ConfigReadContext, type LoginAttempt,
  type SessionIssuance, type StoredSession, type TakenLoginContext,
} from '../../src/server/auth.js';
import type { BoardReadBatch } from '../../src/server/board/read-model.js';
import {
  commandBindingDigest, evaluateCommandPolicy, type CancellationSnapshot, type CommandCandidate,
  type CommandPolicyEvidence, type DecisionBinding, type RequestBinding, type ReviewedAction,
} from '../../src/server/command-policy.js';
import type { AccessConfig } from '../../src/server/config.js';
import { mapAuthLifecycle, type LifecycleHooks, type LifecycleOperation } from '../support/auth-lifecycle.js';

const installation = { tenantId: 'team-a', installationId: 'install-a' };
const issuer = 'https://local-test.example';
const audience = 'cl_fixture';
const realm = { ...installation, issuer, audience };
const binding = { ...realm, boardId: 'board-a', resource: 'auth-fixture', incarnation: 1n };
const identity = { issuer, subject: 'fixture-user' };
const jwkHeader = { kid: 'fixture-key', alg: 'RS256', use: 'sig' };
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const otherRsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwks = { keys: [{ ...rsa.publicKey.export({ format: 'jwk' }), ...jwkHeader }] };
const now = 1_800_000_000;

const scopedKey = (purpose: string, ...parts: string[]) => createHash('sha256')
  .update(JSON.stringify([purpose, installation.tenantId, installation.installationId, issuer, audience, ...parts]))
  .digest('base64url');
const loginKey = ({ browserSession, state }: LoginAttempt) => scopedKey('login', browserSession, state);
const sessionKey = (token: string) => scopedKey('session', token);
const noExchange = () => assert.fail('rejected or consumed attempt reached exchange');

function fixture(beforeWrite?: () => Promise<void>, storeBinding = binding) {
  let time = now;
  let storeTime = now;
  const calls: { operation: LifecycleOperation; key: string }[] = [];
  const hooks: LifecycleHooks = {
    before(operation, key) {
      calls.push({ operation, key });
      return control.before?.(operation, key);
    },
    after(operation, key) { return control.after?.(operation, key); },
  };
  const control: LifecycleHooks =
    beforeWrite === undefined ? {} : { before: (operation) => operation === 'issue' ? beforeWrite() : undefined };
  const store = mapAuthLifecycle(storeBinding, () => storeTime, hooks);
  const options = { installation, issuer, audience, now: () => time, jwks, lifecycle: store.lifecycle };
  const auth = createAuth(options);
  async function begin(previous?: string) {
    const attempt = await auth.beginLogin(previous);
    assert.ok(attempt);
    return attempt;
  }
  const complete = (attempt: LoginAttempt, claims?: Record<string, unknown>) =>
    auth.completeLogin(attempt.browserSession, attempt.state, () => Promise.resolve(signedToken(attempt.nonce, claims)));
  return {
    auth, options, begin, complete, store, control, calls,
    setTime(value: number) { time = storeTime = value; },
    setStoreTime(value: number) { storeTime = value; },
    setAuthTime(value: number) { time = value; },
    get writes() { return calls.filter(({ operation }) => operation === 'issue').length; },
    async login(previous?: string, claims?: Record<string, unknown>) {
      const session = await complete(await begin(previous), claims);
      assert.ok(session);
      return session;
    },
  };
}

function signedToken(
  nonce: string | undefined,
  claims: Record<string, unknown> = {},
  header: Record<string, unknown> = {},
  signingKey = rsa.privateKey,
): string {
  const encodedHeader = Buffer.from(JSON.stringify({ alg: 'RS256', kid: jwkHeader.kid, ...header })).toString('base64url');
  const encodedClaims = Buffer.from(JSON.stringify({
    iss: issuer, sub: identity.subject, aud: audience, exp: now + 3600, iat: now, nbf: now, nonce,
    email: 'pretend-owner@example.test', teamMember: true, role: 'admin', ...claims,
  })).toString('base64url');
  const input = `${encodedHeader}.${encodedClaims}`;
  return `${input}.${sign('RSA-SHA256', Buffer.from(input), signingKey).toString('base64url')}`;
}

test('verifies trusted RSA/JWKS and documented ID token claims, returning identity only', async () => {
  const { auth, login } = fixture();
  const session = await login();
  assert.deepEqual(await auth.authenticate(session.token), { ...installation, identity });
});

test('accepts and preserves an exact 255-character ASCII subject', async () => {
  const { auth, begin } = fixture();
  const subject = ` ${'X'.repeat(253)} `;
  const attempt = await begin();
  const session = await auth.completeLogin(attempt.browserSession, attempt.state,
    () => Promise.resolve(signedToken(attempt.nonce, { sub: subject })));
  assert.ok(session);
  assert.deepEqual(await auth.authenticate(session.token), { ...installation, identity: { issuer, subject } });
});

test('does not issue sessions for untrusted, invalid, or mistimed ID tokens', async (t) => {
  const f = fixture();
  const { auth, begin } = f;
  const rejected: Record<string, (nonce: string) => string> = {
    signature: (nonce) => signedToken(nonce, {}, {}, otherRsa.privateKey),
    audience: (nonce) => signedToken(nonce, { aud: 'wrong-app' }),
    'extra audience': (nonce) => signedToken(nonce, { aud: [audience, 'wrong-app'], azp: audience }),
    'authorized party': (nonce) => signedToken(nonce, { azp: 'wrong-app' }),
    issuer: (nonce) => signedToken(nonce, { iss: 'https://other.example' }),
    expiry: (nonce) => signedToken(nonce, { exp: now, iat: now - 1 }),
    'not before': (nonce) => signedToken(nonce, { nbf: now + 1 }),
    'future issuance': (nonce) => signedToken(nonce, { iat: now + 1 }),
    'missing issuance': (nonce) => signedToken(nonce, { iat: undefined }),
    'missing subject': (nonce) => signedToken(nonce, { sub: undefined }),
    'empty subject': (nonce) => signedToken(nonce, { sub: '' }),
    'non-string subject': (nonce) => signedToken(nonce, { sub: 123 }),
    'overlength subject': (nonce) => signedToken(nonce, { sub: 'x'.repeat(256) }),
    'non-ASCII subject': (nonce) => signedToken(nonce, { sub: 'caf\u00e9' }),
    'algorithm substitution': (nonce) => signedToken(nonce, {}, { alg: 'HS256' }),
    'unknown key ID': (nonce) => signedToken(nonce, {}, { kid: 'unknown' }),
    'token-supplied JWKS URL': (nonce) => signedToken(nonce, {}, { jku: 'https://other.example/jwks' }),
    'unexpected critical extension': (nonce) => signedToken(nonce, {}, { crit: ['extra'], extra: true }),
    'non-canonical encoding': (nonce) => `${signedToken(nonce)}=`,
  };
  for (const [name, token] of Object.entries(rejected)) {
    await t.test(name, async () => {
      const attempt = await begin();
      assert.equal(await auth.completeLogin(attempt.browserSession, attempt.state,
        () => Promise.resolve(token(attempt.nonce))), undefined);
      assert.equal(f.writes, 0);
    });
  }
});

test('state is bound to the initiating browser and installation, and only one callback can exchange', async () => {
  const { auth, options, begin } = fixture();
  const otherInstallation = createAuth({ ...options, installation: { ...installation, installationId: 'install-b' } });
  const attempt = await begin();
  const other = await begin();
  const unexpectedExchange = () => assert.fail('invalid or consumed state must not enter code exchange');
  assert.equal(await auth.completeLogin(undefined, attempt.state, unexpectedExchange), undefined);
  assert.equal(await auth.completeLogin(attempt.browserSession, undefined, unexpectedExchange), undefined);
  assert.equal(await auth.completeLogin(attempt.browserSession, other.state, unexpectedExchange), undefined);
  assert.equal(await auth.completeLogin(other.browserSession, attempt.state, unexpectedExchange), undefined);
  assert.equal(await otherInstallation.completeLogin(attempt.browserSession, attempt.state, unexpectedExchange), undefined);

  let exchanges = 0;
  const exchange = () => {
    exchanges += 1;
    return Promise.resolve(signedToken(attempt.nonce));
  };
  const sessions = await Promise.all([
    auth.completeLogin(attempt.browserSession, attempt.state, exchange),
    auth.completeLogin(attempt.browserSession, attempt.state, exchange),
  ]);
  assert.equal(exchanges, 1);
  assert.equal(sessions.filter(Boolean).length, 1);
  assert.equal(await auth.completeLogin(attempt.browserSession, attempt.state, unexpectedExchange), undefined);
});

test('missing, wrong, and previously accepted nonce fail, and failed token verification burns state', async () => {
  const { auth, begin } = fixture();
  const accepted = await begin();
  const acceptedToken = signedToken(accepted.nonce);
  assert.ok(await auth.completeLogin(accepted.browserSession, accepted.state, () => Promise.resolve(acceptedToken)));
  for (const token of [signedToken(undefined), signedToken('wrong-nonce'), acceptedToken]) {
    const attempt = await begin();
    assert.equal(await auth.completeLogin(attempt.browserSession, attempt.state, () => Promise.resolve(token)), undefined);
    assert.equal(await auth.completeLogin(attempt.browserSession, attempt.state,
      () => assert.fail('state survived a rejected nonce')), undefined);
  }
});

test('login attempts expire before exchange and cannot finish an exchange after expiry', async () => {
  const f = fixture();
  const { auth, begin, setTime } = f;
  const elapsed = await begin();
  const inFlight = await begin();
  assert.equal(await auth.completeLogin(inFlight.browserSession, inFlight.state, () => {
    setTime(inFlight.expiresAt);
    return Promise.resolve(signedToken(inFlight.nonce));
  }), undefined);
  assert.equal(await auth.completeLogin(elapsed.browserSession, elapsed.state,
    () => assert.fail('expired state must not enter code exchange')), undefined);
  assert.equal(f.writes, 0);
});

test('reauthentication rotates the prior session without letting a revoked session complete a pending login', async () => {
  const { auth, begin, login } = fixture();
  const original = await login();
  const current = await login(original.token);
  assert.equal(await auth.authenticate(original.token), undefined);
  assert.deepEqual(await auth.authenticate(current.token), { ...installation, identity });
  const pending = await begin(current.token);
  await auth.revokeSession(current.token);
  assert.equal(await auth.completeLogin(pending.browserSession, pending.state,
    () => Promise.resolve(signedToken(pending.nonce))), undefined);
});

test('session rotations are single-winner; CSRF is bound to the live session, installation and action', async () => {
  const { auth, options, login } = fixture();
  const session = await login();
  const unrelated = await login();
  const otherInstallation = createAuth({ ...options, installation: { ...installation, tenantId: 'team-b' } });
  const csrf = await auth.csrfToken(session.token, 'reply');
  assert.ok(csrf);
  assert.deepEqual(await auth.authenticateMutation(session.token, 'reply', csrf), { ...installation, identity });
  assert.equal(await auth.authenticateMutation(session.token, 'reply', undefined), undefined);
  assert.equal(await auth.authenticateMutation(session.token, 'approve', csrf), undefined);
  assert.equal(await auth.authenticateMutation(unrelated.token, 'reply', csrf), undefined);
  assert.equal(await otherInstallation.authenticateMutation(session.token, 'reply', csrf), undefined);
  assert.equal(await otherInstallation.authenticate(session.token), undefined);
  await otherInstallation.revokeSession(session.token);

  const rotated = (await Promise.all([auth.rotateSession(session.token), auth.rotateSession(session.token)]))
    .filter((result) => result !== undefined);
  assert.equal(rotated.length, 1);
  const [current] = rotated;
  assert.ok(current);
  assert.equal(current.expiresAt, session.expiresAt);
  assert.equal(await auth.authenticate(session.token), undefined);
  assert.equal(await auth.csrfToken(session.token, 'reply'), undefined);
  assert.equal(await auth.authenticateMutation(current.token, 'reply', csrf), undefined);
  const currentCsrf = await auth.csrfToken(current.token, 'reply');
  assert.ok(currentCsrf);
  assert.deepEqual(await auth.authenticateMutation(current.token, 'reply', currentCsrf), { ...installation, identity });
  await auth.revokeSession(current.token);
  assert.equal(await auth.authenticate(current.token), undefined);
  assert.equal(await auth.authenticateMutation(current.token, 'reply', currentCsrf), undefined);
  assert.equal(await auth.rotateSession(current.token), undefined);
});

test('expired sessions cannot authenticate, mint CSRF, or rotate', async () => {
  const { auth, setTime, login } = fixture();
  const session = await login();
  setTime(session.expiresAt);
  assert.equal(await auth.authenticate(session.token), undefined);
  assert.equal(await auth.csrfToken(session.token, 'reply'), undefined);
  assert.equal(await auth.rotateSession(session.token), undefined);
});

test('invalid comparison clocks fail closed before saving, before exchange, and after exchange', async () => {
  for (const time of [NaN, Infinity, -Infinity]) {
    const f = fixture();
    const { auth, begin, setTime, store } = f;
    setTime(time);
    assert.equal(await auth.beginLogin(), undefined);
    assert.equal(store.attemptRows().size, 0);

    setTime(now);
    const before = await begin();
    setTime(time);
    const unexpectedExchange = () => assert.fail('invalid or consumed attempt reached exchange');
    assert.equal(await auth.completeLogin(before.browserSession, before.state, unexpectedExchange), undefined);
    setTime(now);
    assert.equal(await auth.completeLogin(before.browserSession, before.state, unexpectedExchange), undefined);

    const after = await begin();
    assert.equal(await auth.completeLogin(after.browserSession, after.state, () => {
      setTime(time);
      return Promise.resolve(signedToken(after.nonce));
    }), undefined);
    setTime(now);
    assert.equal(await auth.completeLogin(after.browserSession, after.state, unexpectedExchange), undefined);
    assert.equal(f.writes, 0);
  }
});

test('an invalid store clock burns the attempt without granting a take at valid auth time', async () => {
  const { auth, begin, control, setStoreTime, store } = fixture();
  const attempt = await begin();
  const key = loginKey(attempt);
  assert.equal(store.attemptRows().get(key)?.status, 'pending');
  control.after = (operation) => {
    if (operation === 'take') assert.fail('invalid store time granted a take');
  };

  setStoreTime(-Infinity);
  assert.equal(await auth.completeLogin(attempt.browserSession, attempt.state, noExchange), undefined);
  assert.equal(store.attemptRows().get(key)?.status, 'terminal');
  setStoreTime(now);
  assert.equal(await auth.completeLogin(attempt.browserSession, attempt.state, noExchange), undefined);
  assert.deepEqual([...store.sessionRows().keys()], []);
});

test('rejects computed deadlines that cannot advance past a finite clock sample', async () => {
  const f = fixture();
  const { auth, begin, setTime, store } = f;
  const largeTime = Number.MAX_VALUE / 2;
  setTime(largeTime);
  assert.equal(await auth.beginLogin(), undefined);
  assert.equal(store.attemptRows().size, 0);

  setTime(now);
  const attempt = await begin();
  store.replaceLoginExpiry(loginKey(attempt), Number.MAX_VALUE);
  assert.equal(await auth.completeLogin(attempt.browserSession, attempt.state, () => {
    setTime(largeTime);
    return Promise.resolve(signedToken(attempt.nonce, { exp: Number.MAX_VALUE }));
  }), undefined);
  assert.equal(f.writes, 0);
});

test('nonfinite stored deadlines never allow exchange, authentication, or rotation', async () => {
  for (const expiresAt of [NaN, Infinity, -Infinity]) {
    const f = fixture();
    const { auth, begin, login, store, setTime } = f;
    const session = await login();
    setTime(NaN);
    assert.equal(await auth.authenticate(session.token), undefined);
    assert.equal(await auth.csrfToken(session.token, 'reply'), undefined);
    assert.equal(await auth.rotateSession(session.token), undefined);
    setTime(now);
    store.replaceSessionExpiry(sessionKey(session.token), expiresAt);
    assert.equal(await auth.authenticate(session.token), undefined);
    assert.equal(await auth.csrfToken(session.token, 'reply'), undefined);
    assert.equal(await auth.rotateSession(session.token), undefined);

    const attempt = await begin();
    store.replaceLoginExpiry(loginKey(attempt), expiresAt);
    assert.equal(await auth.completeLogin(attempt.browserSession, attempt.state,
      () => assert.fail('invalid expiry reached exchange')), undefined);
    assert.equal(f.writes, 1);
  }
});

test('an unknown exchange result is denied without a write; transport errors propagate and state is consumed', async () => {
  const f = fixture();
  const { auth, begin } = f;
  const unexpectedExchange = () => assert.fail('failed exchange must consume state');
  for (const value of [null, undefined, { id_token: 'not-a-token' }, 42, ['not-a-token']]) {
    const attempt = await begin();
    assert.equal(await auth.completeLogin(attempt.browserSession, attempt.state, () => Promise.resolve(value)), undefined);
    assert.equal(await auth.completeLogin(attempt.browserSession, attempt.state, unexpectedExchange), undefined);
  }
  const attempt = await begin();
  const error = new Error('fixture transport failure');
  await assert.rejects(auth.completeLogin(attempt.browserSession, attempt.state, () => Promise.reject(error)),
    (actual: unknown) => actual === error);
  assert.equal(await auth.completeLogin(attempt.browserSession, attempt.state, unexpectedExchange), undefined);
  assert.equal(f.writes, 0);
});

test('a delayed atomic write checks trusted commit time against every applicable issuance deadline', async (t) => {
  const sessionLifetime = 8 * 60 * 60;
  const cases = [
    { name: 'login attempt expiry', at: now + 600 },
    { name: 'ID token expiry', at: now + 1, claims: { exp: now + 1 } },
    { name: 'ID token issuance', at: now - 1, claims: { iat: now, nbf: now - 1 } },
    { name: 'ID token not-before', at: now - 1, claims: { iat: now - 1, nbf: now } },
    { name: 'predecessor expiry', at: now + sessionLifetime, previous: true },
    { name: 'invalid commit clock: NaN', at: NaN },
    { name: 'invalid commit clock: +Infinity', at: Infinity },
    { name: 'invalid commit clock: -Infinity', at: -Infinity },
    { name: 'successor expiry', at: now + sessionLifetime, longAttempt: true, claims: { exp: now + sessionLifetime + 1 } },
  ];
  for (const { name, at, claims, previous, longAttempt } of cases) {
    await t.test(name, async () => {
      const started = Promise.withResolvers<void>();
      const resume = Promise.withResolvers<void>();
      let pause = false;
      const f = fixture(() => {
        if (!pause) return Promise.resolve();
        started.resolve();
        return resume.promise;
      });
      const { auth, begin, login, setTime, setStoreTime, store } = f;
      const predecessor = previous ? await login() : undefined;
      const verifiedAt = predecessor === undefined ? now : predecessor.expiresAt - 1;
      setTime(verifiedAt);
      const attempt = await begin(predecessor?.token);
      if (longAttempt) store.replaceLoginExpiry(loginKey(attempt), at + 1);
      pause = true;
      const pending = auth.completeLogin(attempt.browserSession, attempt.state,
        () => Promise.resolve(signedToken(attempt.nonce, { exp: verifiedAt + 3600, ...claims })));
      assert.equal(await Promise.race([started.promise, pending.then(() => 'completed')]), undefined);
      setStoreTime(at);
      resume.resolve();
      assert.equal(await pending, undefined);
      assert.deepEqual([...store.sessionRows().keys()], predecessor ? [sessionKey(predecessor.token)] : []);
      assert.equal(store.attemptRows().get(loginKey(attempt))?.status, 'terminal');
      if (predecessor !== undefined) {
        setTime(verifiedAt);
        assert.deepEqual(await auth.authenticate(predecessor.token), { ...installation, identity });
      }
      assert.equal(await auth.completeLogin(attempt.browserSession, attempt.state,
        () => assert.fail('rejected write must not make state reusable')), undefined);
    });
  }
});

test('rotation rejects an invalid store commit clock without changing the live predecessor', async () => {
  const { auth, login, control, setStoreTime, store } = fixture();
  const session = await login();
  const key = sessionKey(session.token);
  const previous = await store.lifecycle.readSession(realm, key);
  assert.ok(previous);
  const before = store.sessionRows();
  const entered = Promise.withResolvers<string>();
  const resume = Promise.withResolvers<void>();
  control.before = (operation, successorKey) => {
    if (operation !== 'issue') return;
    entered.resolve(successorKey);
    return resume.promise;
  };

  const pending = auth.rotateSession(session.token);
  const rejectedKey = await Promise.race([entered.promise, pending.then(() => assert.fail('did not enter issue barrier'))]);
  setStoreTime(-Infinity);
  resume.resolve();
  assert.equal(await pending, undefined);
  assert.equal(store.sessionRows().has(rejectedKey), false);
  assert.deepEqual(store.sessionRows(), before);

  setStoreTime(now);
  delete control.before;
  const retained = await store.lifecycle.readSession(realm, key);
  assert.deepEqual(retained, previous);
  assert.equal(retained?.context, previous.context);
  const successor = await auth.rotateSession(session.token);
  assert.ok(successor);
  assert.equal(successor.expiresAt, session.expiresAt);
  assert.deepEqual(store.sessionRows(), new Map([[sessionKey(successor.token), {
    identity, expiresAt: session.expiresAt,
  }]]));
});

test('live sessions compose with independent team proof and current policy, not signed team or role claims', async () => {
  const { auth, login } = fixture();
  const session = await login();
  const config = {
    ...installation, boardId: 'board-a', roster: [{ identity, role: 'member' }],
    spaces: [{ id: 'work', audience: [identity], approvers: [] }],
  } satisfies AccessConfig;
  const request = { spaceId: 'work', action: 'read' } as const;
  const rights = { ...installation, boardId: config.boardId, spaceId: 'work', actions: ['read'] } as const;
  const authenticated = await auth.authenticate(session.token);
  assert.ok(authenticated);
  assert.deepEqual(authorizeSpaceAction(config, { ...authenticated, teamMember: false }, request, rights), { allowed: false });
  const eligible = { ...authenticated, teamMember: true }; // Independent I2a boundary evidence, not an ID token claim.
  assert.deepEqual(authorizeSpaceAction(config, eligible, request, rights), { allowed: true });
  const stillAuthenticated = await auth.authenticate(session.token);
  assert.ok(stillAuthenticated);
  assert.deepEqual(authorizeSpaceAction({ ...config, roster: [] }, { ...stillAuthenticated, teamMember: true },
    request, rights), { allowed: false });
});

const issuance = (take: TakenLoginContext): Extract<SessionIssuance, { kind: 'login' }> => ({
  kind: 'login', take, session: { identity, expiresAt: now + 1800 },
  tokenValidFrom: now, tokenExpiresAt: now + 1800,
});

test('save is insert-only; wrong realm cannot read, consume or revoke even with the exact digest', async () => {
  const { auth, store, control, begin, login, setStoreTime } = fixture();
  const { lifecycle } = store;
  let collision = '';
  const original = { nonce: 'existing', expiresAt: now + 30, previousSession: undefined };
  control.before = async (operation, key) => {
    if (operation !== 'save') return;
    delete control.before;
    collision = key;
    assert.deepEqual(await lifecycle.saveLogin(realm, key, original), { kind: 'saved' });
  };
  assert.equal(await auth.beginLogin(), undefined);
  assert.deepEqual(store.attemptRows(), new Map([[collision, {
    nonce: original.nonce, expiresAt: original.expiresAt, status: 'pending',
  }]]));

  setStoreTime(now + 600);
  assert.equal(await auth.beginLogin(), undefined);
  assert.deepEqual([...store.attemptRows().keys()], [collision]);
  setStoreTime(now);
  const session = await login();
  const digest = sessionKey(session.token);
  const attempt = await begin(session.token);
  const key = loginKey(attempt);
  for (const foreign of [
    { ...realm, tenantId: 'another-team' }, { ...realm, installationId: 'another-installation' },
    { ...realm, issuer: 'https://another-issuer.invalid' }, { ...realm, audience: 'another-audience' },
  ]) {
    assert.deepEqual(await lifecycle.saveLogin(foreign, scopedKey('foreign'), original), { kind: 'rejected' });
    assert.equal(await lifecycle.readSession(foreign, digest), undefined);
    assert.deepEqual(await lifecycle.takeLogin(foreign, key), { kind: 'rejected' });
    await lifecycle.revokeSession(foreign, digest);
  }
  assert.equal(store.attemptRows().get(key)?.status, 'pending');
  assert.deepEqual(await auth.authenticate(session.token), { ...installation, identity });
  assert.deepEqual(await lifecycle.takeLogin(realm, scopedKey('missing')), { kind: 'absent' });
  setStoreTime(attempt.expiresAt);
  assert.equal(await auth.completeLogin(attempt.browserSession, attempt.state, noExchange), undefined);
  assert.equal(store.attemptRows().get(key)?.status, 'terminal');
  setStoreTime(now);
  assert.equal(await auth.completeLogin(attempt.browserSession, attempt.state, noExchange), undefined);
});

test('save and take storage faults distinguish no effect from lost acknowledgement', async (t) => {
  for (const kind of ['unavailable', 'unknown'] as const) {
    await t.test(kind, async () => {
      const { auth, begin, calls, control, store } = fixture();
      const fault = new AuthStorageError(kind);
      const side = kind === 'unavailable' ? 'before' : 'after';
      control[side] = (operation) => { if (operation === 'save') throw fault; };
      await assert.rejects(auth.beginLogin(), (error) => error === fault);
      assert.deepEqual(calls.map(({ operation }) => operation), ['save']);
      assert.deepEqual([...store.attemptRows().keys()], kind === 'unknown' ? [calls[0]!.key] : []);
      if (kind === 'unknown') assert.equal(store.attemptRows().get(calls[0]!.key)?.status, 'pending');

      delete control[side];
      const attempt = await begin();
      const key = loginKey(attempt);
      control[side] = (operation) => { if (operation === 'take') throw fault; };
      calls.length = 0;
      await assert.rejects(auth.completeLogin(attempt.browserSession, attempt.state, noExchange), (error) => error === fault);
      assert.deepEqual(calls, [{ operation: 'take', key }]);
      assert.equal(store.attemptRows().get(key)?.status, kind === 'unknown' ? 'taken' : 'pending');
      assert.equal(store.sessionRows().size, 0);
      if (kind === 'unknown') {
        assert.equal(await auth.completeLogin(attempt.browserSession, attempt.state, noExchange), undefined);
        assert.deepEqual(calls, [{ operation: 'take', key }, { operation: 'take', key }]);
      }
    });
  }
});

test('login and rotation failures do not retry, disclose a successor, or compensate', async (t) => {
  for (const transition of ['login', 'rotation'] as const) {
    for (const kind of ['unavailable', 'unknown'] as const) {
      await t.test(`${transition}: ${kind}`, async () => {
        const { auth, begin, complete, login, calls, control, store } = fixture();
        const previous = await login();
        const unrelated = await login();
        const previousKey = sessionKey(previous.token);
        const unrelatedKey = sessionKey(unrelated.token);
        const attempt = transition === 'login' ? await begin(previous.token) : undefined;
        const fault = new AuthStorageError(kind);
        control[kind === 'unavailable' ? 'before' : 'after'] = (operation) => {
          if (operation === 'issue') throw fault;
        };
        calls.length = 0;
        await assert.rejects(attempt === undefined ? auth.rotateSession(previous.token) : complete(attempt),
          (error) => error === fault);
        assert.deepEqual(calls.map(({ operation }) => operation), [attempt === undefined ? 'read' : 'take', 'issue']);
        const successor = calls[1]!.key;
        assert.deepEqual([...store.sessionRows().keys()], kind === 'unknown' ?
          [unrelatedKey, successor] : [previousKey, unrelatedKey]);
        if (kind === 'unknown') {
          assert.deepEqual(store.sessionRows().get(successor), { identity, expiresAt: previous.expiresAt });
        }
        if (attempt !== undefined) {
          assert.equal(store.attemptRows().get(loginKey(attempt))?.status, kind === 'unknown' ? 'terminal' : 'taken');
          assert.equal(await auth.completeLogin(attempt.browserSession, attempt.state, noExchange), undefined);
        }
      });
    }
  }
});

test('read and revoke faults propagate instead of appearing as absence or success', async () => {
  const { auth, login, store, control } = fixture();
  const { token } = await login();
  const key = sessionKey(token);
  const unavailable = new AuthStorageError('unavailable');
  control.before = () => { throw unavailable; };
  await assert.rejects(auth.authenticate(token), (error) => error === unavailable);
  await assert.rejects(auth.revokeSession(token), (error) => error === unavailable);
  assert.deepEqual([...store.sessionRows().keys()], [key]);
  delete control.before;
  const unknown = new AuthStorageError('unknown');
  control.after = (operation) => { if (operation === 'revoke') throw unknown; };
  await assert.rejects(auth.revokeSession(token), (error) => error === unknown);
  assert.equal(store.sessionRows().has(key), false);
  assert.equal(await auth.authenticate(token), undefined);
});

test('issuance resolves its own take, saved deadline and predecessor, and spends a rejected handle', async () => {
  const { login, begin, store, setAuthTime, setStoreTime } = fixture();
  const { lifecycle } = store;
  const a = sessionKey((await login(undefined, { sub: 'a' })).token);
  const longPrevious = await login(undefined, { sub: 'a\0' });
  const b = sessionKey(longPrevious.token);
  const c = sessionKey((await login(undefined, { sub: 'A' })).token);
  const shortPredecessor = await login(undefined, { sub: ' a ' });
  const shortPrevious = sessionKey(shortPredecessor.token);
  const short = await begin(shortPredecessor.token);
  setAuthTime(now + 300);
  const long = await begin(longPrevious.token);
  setAuthTime(now);
  const longer = loginKey(long);
  const shortKey = loginKey(short);
  const shortTake = await lifecycle.takeLogin(realm, shortKey);
  const longTake = await lifecycle.takeLogin(realm, longer);
  assert.ok(shortTake.kind === 'taken' && longTake.kind === 'taken');
  assert.equal(longTake.nonce, long.nonce);
  assert.equal(shortTake.nonce, short.nonce);
  const foreign = mapAuthLifecycle(binding, () => now).lifecycle;
  assert.deepEqual(await foreign.saveLogin(realm, shortKey, {
    nonce: short.nonce, expiresAt: short.expiresAt, previousSession: undefined,
  }), { kind: 'saved' });
  const foreignTake = await foreign.takeLogin(realm, shortKey);
  assert.ok(foreignTake.kind === 'taken');
  const successor = scopedKey('chosen-successor');
  for (const take of [foreignTake.context, { ...shortTake.context }]) {
    assert.deepEqual(await lifecycle.issueSession(realm, successor, issuance(take)), { kind: 'rejected' });
  }
  assert.deepEqual(await lifecycle.issueSession({ ...realm, audience: 'foreign' }, successor,
    issuance(shortTake.context)), { kind: 'rejected' });
  assert.equal(store.attemptRows().get(shortKey)?.status, 'taken');

  const appended = { ...issuance(shortTake.context), attemptExpiresAt: longTake.expiresAt, previous: b };
  const changedCopy = { ...shortTake, expiresAt: longTake.expiresAt };
  setStoreTime(short.expiresAt);
  assert.deepEqual(await lifecycle.issueSession(realm, successor, { ...appended, take: changedCopy.context }),
    { kind: 'rejected' });
  assert.equal(store.attemptRows().get(shortKey)?.status, 'terminal');
  setStoreTime(now);
  assert.deepEqual(await lifecycle.issueSession(realm, successor, issuance(shortTake.context)), { kind: 'rejected' });
  assert.deepEqual([...store.sessionRows().keys()], [a, b, c, shortPrevious]);

  setStoreTime(short.expiresAt);
  const selected = { ...issuance(longTake.context), attemptExpiresAt: short.expiresAt, previous: shortPrevious };
  const otherSuccessor = scopedKey('competing-successor');
  assert.deepEqual(await Promise.all([
    lifecycle.issueSession(realm, successor, selected),
    lifecycle.issueSession(realm, otherSuccessor, selected),
  ]), [{ kind: 'issued', expiresAt: selected.session.expiresAt }, { kind: 'rejected' }]);
  assert.deepEqual([...store.sessionRows().keys()], [a, c, shortPrevious, successor]);
  assert.deepEqual(store.sessionRows().get(successor)?.identity, identity);
  assert.equal(store.attemptRows().get(longer)?.status, 'terminal');
});

test('known issuance collision preserves exact rows, burns the callback and cannot be retried at the store', async () => {
  const { auth, begin, complete, login, store, control } = fixture();
  const { lifecycle } = store;
  const previous = await login();
  const unrelated = await login(undefined, { sub: 'unrelated' });
  const seed = await login(undefined, { sub: 'collision' });
  const seedRow = await lifecycle.readSession(realm, sessionKey(seed.token));
  assert.ok(seedRow);
  const attempt = await begin(previous.token);
  let expected = store.sessionRows();
  control.before = async (operation, key) => {
    if (operation !== 'issue') return;
    delete control.before;
    assert.deepEqual(await lifecycle.issueSession(realm, key, { kind: 'rotation', previous: seedRow.context }),
      { kind: 'issued', expiresAt: seed.expiresAt });
    expected = store.sessionRows();
    assert.deepEqual([...expected.keys()], [sessionKey(previous.token), sessionKey(unrelated.token), key]);
  };
  assert.equal(await complete(attempt, { sub: 'new-identity' }), undefined);
  assert.deepEqual(store.sessionRows(), expected);
  assert.equal(store.attemptRows().get(loginKey(attempt))?.status, 'terminal');
  assert.equal(await auth.completeLogin(attempt.browserSession, attempt.state, noExchange), undefined);

  const retry = await begin(previous.token);
  const taken = await lifecycle.takeLogin(realm, loginKey(retry));
  assert.ok(taken.kind === 'taken');
  const intent = issuance(taken.context);
  assert.deepEqual(await lifecycle.issueSession(realm, sessionKey(unrelated.token), intent), { kind: 'rejected' });
  assert.deepEqual(await lifecycle.issueSession(realm, scopedKey('unused'), intent), { kind: 'rejected' });
  assert.equal(store.attemptRows().get(loginKey(retry))?.status, 'terminal');
  assert.deepEqual(store.sessionRows(), expected);
});

test('stored session evidence is exact to source, realm and row incarnation; rotation derives identity and expiry', async () => {
  const { login, store } = fixture();
  const { lifecycle } = store;
  const original = await login();
  const key = sessionKey(original.token);
  const first = await lifecycle.readSession(realm, key);
  const second = await lifecycle.readSession(realm, key);
  assert.ok(first && second);
  const foreign = mapAuthLifecycle(binding, () => now).lifecycle;
  const foreignAttempt = scopedKey('foreign-attempt');
  assert.deepEqual(await foreign.saveLogin(realm, foreignAttempt, {
    nonce: 'foreign', expiresAt: now + 60, previousSession: undefined,
  }), { kind: 'saved' });
  const foreignTake = await foreign.takeLogin(realm, foreignAttempt);
  assert.ok(foreignTake.kind === 'taken');
  assert.equal((await foreign.issueSession(realm, key, issuance(foreignTake.context))).kind, 'issued');
  const foreignRow = await foreign.readSession(realm, key);
  assert.ok(foreignRow);
  const rotated = scopedKey('rotated');
  for (const previous of [foreignRow.context, { ...first.context }]) {
    assert.deepEqual(await lifecycle.issueSession(realm, rotated, { kind: 'rotation', previous }), { kind: 'rejected' });
  }
  assert.deepEqual(await lifecycle.issueSession({ ...realm, installationId: 'foreign' }, rotated,
    { kind: 'rotation', previous: first.context }), { kind: 'rejected' });
  assert.deepEqual([...store.sessionRows().keys()], [key]);

  const changedCopy = { ...first, identity: { issuer, subject: 'changed' }, expiresAt: original.expiresAt + 60 };
  const intent = { kind: 'rotation', previous: changedCopy.context, session: changedCopy } as const;
  assert.deepEqual(await lifecycle.issueSession(realm, rotated, intent), { kind: 'issued', expiresAt: original.expiresAt });
  assert.deepEqual(store.sessionRows(), new Map([[rotated, { identity, expiresAt: original.expiresAt }]]));
  assert.deepEqual(await lifecycle.issueSession(realm, key, { kind: 'rotation', previous: second.context }),
    { kind: 'rejected' });

  const oldRow = await lifecycle.readSession(realm, rotated);
  assert.ok(oldRow);
  store.replaceSessionExpiry(rotated, original.expiresAt); // Same fields, different row incarnation.
  const replacement = await lifecycle.readSession(realm, rotated);
  assert.ok(replacement);
  assert.deepEqual(await lifecycle.issueSession(realm, key, { kind: 'rotation', previous: oldRow.context }),
    { kind: 'rejected' });
  assert.deepEqual(await lifecycle.issueSession(realm, key, { kind: 'rotation', previous: replacement.context }),
    { kind: 'issued', expiresAt: original.expiresAt });
  assert.deepEqual(store.sessionRows(), new Map([[key, { identity, expiresAt: original.expiresAt }]]));
});

test('bound attempts and sessions deny stale epoch, login fence and exact subject generation', async (t) => {
  for (const name of ['epoch', 'fence'] as const) {
    await t.test(name, async () => {
      const { auth, begin, login, store } = fixture();
      const { lifecycle } = store;
      const session = await login();
      const key = sessionKey(session.token);
      const previous = await lifecycle.readSession(realm, key);
      assert.ok(previous);
      const pending = await begin(session.token);
      const attempt = await begin(name === 'epoch' ? undefined : session.token);
      const take = await lifecycle.takeLogin(realm, loginKey(attempt));
      assert.ok(take.kind === 'taken');
      if (name === 'epoch') store.advanceEpoch();
      else store.advanceFence();
      assert.equal(await auth.completeLogin(pending.browserSession, pending.state, noExchange), undefined);
      const successorKey = scopedKey('stale');
      assert.deepEqual(await lifecycle.issueSession(realm, successorKey, issuance(take.context)), { kind: 'rejected' });
      assert.equal(store.attemptRows().get(loginKey(attempt))?.status, 'terminal');
      assert.deepEqual([...store.sessionRows().keys()], [key]);
      if (name === 'epoch') {
        assert.equal(await auth.authenticate(session.token), undefined);
        assert.deepEqual(await lifecycle.issueSession(realm, successorKey,
          { kind: 'rotation', previous: previous.context }), { kind: 'rejected' });
        const fresh = await begin();
        const freshTake = await lifecycle.takeLogin(realm, loginKey(fresh));
        assert.ok(freshTake.kind === 'taken');
        assert.deepEqual(await lifecycle.issueSession(realm, successorKey, issuance(freshTake.context)),
          { kind: 'issued', expiresAt: now + 1800 });
        assert.deepEqual([...store.sessionRows().keys()], [key, successorKey]);
      } else {
        assert.deepEqual(await auth.authenticate(session.token), { ...installation, identity });
      }
    });
  }
  await t.test('generation keys preserve NUL, case and whitespace', async () => {
    const { auth, begin, complete, login, store } = fixture();
    const sessions = new Map<string, string>();
    for (const sub of ['a', 'a\0', 'A', ' a ']) {
      const { token } = await login(undefined, { sub });
      sessions.set(sub, token);
      assert.deepEqual(await auth.authenticate(token), { ...installation, identity: { issuer, subject: sub } });
    }
    const affected = sessions.get('a')!;
    const previous = await store.lifecycle.readSession(realm, sessionKey(affected));
    assert.ok(previous);
    const pending = await begin(affected);
    store.advanceGeneration('a');
    assert.equal(await complete(pending), undefined);
    assert.deepEqual(await store.lifecycle.issueSession(realm, scopedKey('generation'),
      { kind: 'rotation', previous: previous.context }), { kind: 'rejected' });
    for (const [sub, token] of sessions) {
      assert.deepEqual(await auth.authenticate(token),
        sub === 'a' ? undefined : { ...installation, identity: { issuer, subject: sub } });
    }
    assert.deepEqual([...store.sessionRows().keys()], [...sessions.values()].map(sessionKey));
  });
});

test('store accepts exact lower bounds and a fractional instant strictly before expiry', async (t) => {
  for (const scenario of [
    { name: 'iat equality', at: now, claims: { iat: now, nbf: undefined } },
    { name: 'nbf equality', at: now, claims: { iat: now - 1, nbf: now } },
    { name: 'fractional just-live', at: now + 0.4999997615814209, claims: { exp: now + 0.5 } },
  ]) {
    await t.test(scenario.name, async () => {
      const { auth, begin, complete, control, setAuthTime, setStoreTime, store } = fixture();
      const attempt = await begin();
      setAuthTime(now + 0.25);
      control.before = (operation) => { if (operation === 'issue') setStoreTime(scenario.at); };
      const session = await complete(attempt, scenario.claims);
      assert.ok(session);
      assert.deepEqual(store.sessionRows(), new Map([[sessionKey(session.token), {
        identity, expiresAt: now + 0.25 + 8 * 3600,
      }]]));
      assert.deepEqual(await auth.authenticate(session.token), { ...installation, identity });
    });
  }
});

test('an acknowledged take still uses the fresh auth clock before exchange', async () => {
  const { auth, begin, store, control, setAuthTime } = fixture();
  const attempt = await begin();
  control.after = (operation) => { if (operation === 'take') setAuthTime(NaN); };
  assert.equal(await auth.completeLogin(attempt.browserSession, attempt.state, noExchange), undefined);
  assert.equal(store.attemptRows().get(loginKey(attempt))?.status, 'taken');
  setAuthTime(now);
  assert.equal(await auth.completeLogin(attempt.browserSession, attempt.state, noExchange), undefined);
  assert.deepEqual([...store.sessionRows().keys()], []);
});

test('a delayed successful acknowledgement reports committed expiry even after it passes', async (t) => {
  for (const transition of ['login', 'rotation'] as const) {
    await t.test(transition, async () => {
      const f = fixture();
      const { auth, begin, complete, login, store, control, setTime } = f;
      const previous = await login();
      const attempt = transition === 'login' ? await begin(previous.token) : undefined;
      const committed = Promise.withResolvers<string>();
      const acknowledge = Promise.withResolvers<void>();
      control.after = (operation, key) => {
        if (operation !== 'issue') return;
        committed.resolve(key);
        return acknowledge.promise;
      };
      const pending = attempt === undefined ? auth.rotateSession(previous.token) : complete(attempt);
      const successor = await Promise.race([committed.promise, pending.then(() => assert.fail('acknowledged before commit barrier'))]);
      try {
        assert.deepEqual(store.sessionRows(), new Map([[successor, { identity, expiresAt: previous.expiresAt }]]));
        if (attempt !== undefined) assert.equal(store.attemptRows().get(loginKey(attempt))?.status, 'terminal');
        setTime(previous.expiresAt);
      } finally {
        acknowledge.resolve();
      }
      const result = await pending;
      assert.ok(result);
      assert.equal(result.expiresAt, previous.expiresAt);
      assert.equal(sessionKey(result.token), successor);
      assert.equal(await auth.authenticate(result.token), undefined);
    });
  }
});

test('bound replacements serialize with key-only revocation in both orders', async (t) => {
  for (const transition of ['login', 'rotation'] as const) {
    await t.test(transition, async () => {
      const { auth, begin, complete, login, store, control } = fixture();
      const unrelated = await login();
      const old = await login();
      const attempt = transition === 'login' ? await begin(old.token) : undefined;
      const entered = Promise.withResolvers<string>();
      const resume = Promise.withResolvers<void>();
      control.before = (operation, key) => {
        if (operation !== 'issue') return;
        entered.resolve(key);
        return resume.promise;
      };
      const replace = (token: string, attempt?: LoginAttempt) => attempt === undefined ?
        auth.rotateSession(token) : complete(attempt, { sub: 'different-user' });
      const pending = replace(old.token, attempt);
      const rejectedKey = await Promise.race([entered.promise, pending.then(() => assert.fail('did not enter issue barrier'))]);
      try {
        await auth.revokeSession(old.token);
      } finally {
        resume.resolve();
      }
      assert.equal(await pending, undefined);
      assert.deepEqual([...store.sessionRows().keys()], [sessionKey(unrelated.token)]);
      assert.equal(store.sessionRows().has(rejectedKey), false);
      if (attempt !== undefined) {
        assert.equal(store.attemptRows().get(loginKey(attempt))?.status, 'terminal');
        assert.equal(await auth.completeLogin(attempt.browserSession, attempt.state, noExchange), undefined);
      }
      assert.deepEqual(await auth.authenticate(unrelated.token), { ...installation, identity });

      delete control.before;
      const original = await login();
      const successor = await replace(original.token, transition === 'login' ? await begin(original.token) : undefined);
      assert.ok(successor);
      await auth.revokeSession(original.token);
      const expected = transition === 'login' ? { issuer, subject: 'different-user' } : identity;
      assert.deepEqual(await auth.authenticate(successor.token), { ...installation, identity: expected });
      assert.deepEqual(store.sessionRows().get(sessionKey(successor.token)), { identity: expected, expiresAt: original.expiresAt });
      assert.equal(successor.expiresAt, original.expiresAt);
      await auth.revokeSession(successor.token);
      assert.equal(await auth.authenticate(successor.token), undefined);
      assert.equal(await auth.csrfToken(successor.token, 'reply'), undefined);
      assert.equal(await auth.rotateSession(successor.token), undefined);
      assert.deepEqual([...store.sessionRows().keys()], [sessionKey(unrelated.token)]);
    });
  }
});

test('a predecessor revoked after capture cannot turn beginLogin into an unbound save', async () => {
  const { auth, login, control, store } = fixture();
  const previous = await login();
  control.before = async (operation) => {
    if (operation === 'save') await auth.revokeSession(previous.token);
  };
  const before = store.attemptRows();
  assert.equal(await auth.beginLogin(previous.token), undefined);
  assert.deepEqual(store.attemptRows(), before);
  assert.deepEqual([...store.sessionRows().keys()], []);
});

test('configuration action scope binds exact live credential and a synchronous trusted authority observation', async () => {
  const { auth, begin, calls, login, options, control, store, setTime } = fixture();
  const { lifecycle } = store;
  const { token } = await login();
  const unrelated = await login();
  const revision = 9007199254740993n;
  const exact = { binding: lifecycle.binding, revision };
  let observation: typeof exact | undefined = exact;
  const source = { observe: () => observation };
  const config = createConfigAuthenticator(options, source);
  const action = 'member.invite';
  const other = 'member.remove';
  const csrf = await auth.csrfToken(token, action);
  assert.ok(csrf);
  const stored = await lifecycle.readSession(realm, sessionKey(token));
  assert.ok(stored);

  // The revision is observed after the awaited credential check, not before it.
  observation = { ...exact, revision: revision - 1n };
  const checked = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  control.after = (operation) => {
    if (operation !== 'read') return;
    checked.resolve();
    return resume.promise;
  };
  const pending = config.authenticateConfigMutation(token, action, csrf);
  await Promise.race([checked.promise, pending.then(() => assert.fail('did not check the session first'))]);
  observation = exact;
  resume.resolve();
  const context = await pending;
  assert.ok(context);
  delete control.after;
  assert.deepEqual(Object.keys(context), []);
  assert.equal(JSON.stringify(context), '{}');
  const evidence = config.resolve(context, action);
  assert.ok(evidence);
  assert.equal(evidence.session, stored.context);
  assert.equal(evidence.authority.binding, lifecycle.binding);
  assert.equal(evidence.authority.revision, revision);
  assert.equal(config.resolve(context, other), undefined);
  assert.equal(config.resolve({ ...context }, action), undefined);
  assert.equal(createConfigAuthenticator(options, source).resolve(context, action), undefined);
  const generic = await auth.authenticateMutation(token, action, csrf);
  assert.deepEqual(generic, { ...installation, identity });
  assert.equal(config.resolve(generic as unknown as ConfigActionContext, action), undefined);

  const otherAudience = 'another-audience';
  const otherRealm = createConfigAuthenticator({ ...options, audience: otherAudience }, source);
  assert.equal(await otherRealm.authenticateConfigMutation(token, action, csrf), undefined);

  const otherBinding = { ...binding, audience: otherAudience };
  const otherStore = mapAuthLifecycle(otherBinding, () => now);
  const otherOptions = { ...options, audience: otherAudience, lifecycle: otherStore.lifecycle };
  const otherAuth = createAuth(otherOptions);
  const otherAttempt = await otherAuth.beginLogin();
  assert.ok(otherAttempt);
  const otherSession = await otherAuth.completeLogin(otherAttempt.browserSession, otherAttempt.state,
    () => Promise.resolve(signedToken(otherAttempt.nonce, { aud: otherAudience })));
  assert.ok(otherSession);
  const otherCsrf = await otherAuth.csrfToken(otherSession.token, action);
  assert.ok(otherCsrf);
  const [otherKey] = otherStore.sessionRows().keys();
  assert.ok(otherKey);

  // Seed the exact realm B lookup key in realm A with a live row; only the expected realm differs on read.
  const seed = await begin();
  const take = await lifecycle.takeLogin(realm, loginKey(seed));
  assert.ok(take.kind === 'taken');
  assert.deepEqual(await lifecycle.issueSession(realm, otherKey, {
    ...issuance(take.context), session: { identity, expiresAt: otherSession.expiresAt },
  }), { kind: 'issued', expiresAt: otherSession.expiresAt });
  assert.ok(await lifecycle.readSession(realm, otherKey));
  const beforeWrongRealm = calls.length;
  assert.equal(await otherRealm.authenticateConfigMutation(otherSession.token, action, otherCsrf), undefined);
  assert.deepEqual(calls.slice(beforeWrongRealm), [{ operation: 'read', key: otherKey }]);
  const otherObservation = { binding: otherStore.lifecycle.binding, revision };
  const rightRealm = createConfigAuthenticator(otherOptions, { observe: () => otherObservation });
  const otherContext = await rightRealm.authenticateConfigMutation(otherSession.token, action, otherCsrf);
  assert.ok(otherContext);
  assert.deepEqual(rightRealm.resolve(otherContext, action)?.authority, otherObservation);

  assert.equal(await config.authenticateConfigMutation(unrelated.token, action, csrf), undefined);
  assert.equal(await config.authenticateConfigMutation(token, other, csrf), undefined);
  for (const unknown of ['reply', 'member.invite ', 'Member.invite', '']) {
    const candidate = await auth.csrfToken(token, unknown);
    if (unknown) assert.ok(candidate);
    assert.equal(await config.authenticateConfigMutation(token, unknown, candidate), undefined);
  }
  for (const allowed of [
    'member.set-role', 'member.remove', 'invite.accept', 'invite.revoke',
    'space.configure', 'mapping.configure', 'preferences.self',
  ]) {
    const result = await config.authenticateConfigMutation(token, allowed, await auth.csrfToken(token, allowed));
    assert.ok(result);
    assert.equal(config.resolve(result, allowed)?.action, allowed);
    assert.equal(config.resolve(result, action), undefined);
  }

  for (const unavailable of [
    undefined, { ...exact, revision: 0n }, { ...exact, revision: 2n ** 63n },
    { ...exact, binding: mapAuthLifecycle(binding, () => now).lifecycle.binding },
    { ...exact, binding: { ...lifecycle.binding, boardId: 'other-board' } },
  ]) {
    observation = unavailable;
    assert.equal(await config.authenticateConfigMutation(token, action, csrf), undefined);
  }
  assert.equal(config.resolve(context, action)?.authority.revision, revision);
  observation = exact;
  await auth.revokeSession(token);
  assert.equal(await config.authenticateConfigMutation(token, action, csrf), undefined);
  const expiringCsrf = await auth.csrfToken(unrelated.token, action);
  assert.ok(expiringCsrf);
  setTime(unrelated.expiresAt);
  assert.equal(await config.authenticateConfigMutation(unrelated.token, action, expiringCsrf), undefined);
});

test('configuration reads have separate opaque provenance and inspect only the exact current session row', async () => {
  const { auth, login, options, store } = fixture();
  const { token, expiresAt } = await login();
  const observation = { binding: store.lifecycle.binding, revision: 1n };
  const source = { observe: () => observation };
  const config = createConfigAuthenticator(options, source);
  const read = await config.authenticateConfigRead(token);
  const write = await config.authenticateConfigMutation(token, 'space.configure',
    await auth.csrfToken(token, 'space.configure'));
  assert.ok(read && write);
  assert.deepEqual(Object.keys(read), []);
  assert.equal(config.resolve(read as unknown as ConfigActionContext, 'space.configure'), undefined);
  assert.equal(config.resolveRead(write as unknown as ConfigReadContext), undefined);
  assert.equal(config.resolveRead({ ...read }), undefined);
  assert.equal(createConfigAuthenticator(options, source).resolveRead(read), undefined);
  assert.equal(await config.authenticateConfigRead(undefined), undefined);
  assert.equal(await createConfigAuthenticator({ ...options, audience: 'other' }, source)
    .authenticateConfigRead(token), undefined);
  const evidence = config.resolveRead(read);
  assert.ok(evidence);
  observation.revision = 2n;
  assert.equal(evidence.authority.revision, 1n);
  assert.deepEqual(evidence.identity, identity);
  assert.ok(Object.isFrozen(evidence.identity));
  assert.deepEqual(await auth.authenticate(token), { ...installation, identity });
  assert.deepEqual(store.inspectCurrentSession(evidence.session), { binding: observation.binding, identity, expiresAt });
  assert.equal(mapAuthLifecycle(binding, () => now).inspectCurrentSession(evidence.session), undefined);
  const rotated = await auth.rotateSession(token);
  assert.ok(rotated);
  assert.equal(store.inspectCurrentSession(evidence.session), undefined);
  assert.equal(await config.authenticateConfigRead(token), undefined);
  const next = await config.authenticateConfigRead(rotated.token);
  assert.ok(next);
  const successor = config.resolveRead(next);
  assert.ok(successor && store.inspectCurrentSession(successor.session));
  store.advanceGeneration(identity.subject);
  assert.equal(store.inspectCurrentSession(successor.session), undefined);
});

type AuthFixture = ReturnType<typeof fixture>;
type Session = Awaited<ReturnType<AuthFixture['login']>>;
const initialApprove = 'decision-initial:approve';
const confirmApprove = 'decision-confirm:approve';
const dismissApprove = 'decision-dismiss:approve';

function commandSource({ store }: AuthFixture) {
  return { lifecycle: store.lifecycle, binding: store.lifecycle.binding, inspectCurrentSession: store.inspectCurrentSession };
}

function commandFixture(f = fixture()) {
  const command = createCommandAuthenticator(f.options, commandSource(f));
  async function csrf(session: Session, action: string) {
    const value = await f.auth.csrfToken(session.token, action);
    assert.ok(value, `live session minted CSRF for ${action}`);
    return value;
  }
  async function observe(session: Session, action: string) {
    const observation = await command.authenticateCommandMutation(session.token, action, await csrf(session, action));
    assert.ok(observation, `real auth acquired ${action}`);
    return observation;
  }
  return { ...f, command, csrf, observe };
}

// Hold one live read after extraction. Subsequent reads (e.g. rotation) go through the real owner.
function holdCommandRead(f: AuthFixture, session: Session) {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  f.control.after = (operation, key) => {
    if (operation !== 'read' || key !== sessionKey(session.token)) return;
    delete f.control.after;
    entered.resolve();
    return release.promise;
  };
  return { entered: entered.promise, release: () => release.resolve() };
}

test('[I4.auth] A1 observes exact original credential, checked intent and unchanged deadline', async () => {
  const f = commandFixture();
  const session = await f.login();
  const csrf = await f.csrf(session, initialApprove);
  const first = await f.command.authenticateCommandMutation(session.token, initialApprove, csrf);
  assert.ok(first);
  assert.match(first.sessionRef, /^desk-command-session:v1:[0-9a-f]{64}$/u);
  assert.deepEqual(first, { ...installation, identity, step: 'initial', checkedAction: initialApprove,
    sessionRef: first.sessionRef, observedAt: now, validUntil: session.expiresAt });
  assert.ok(Object.isFrozen(first) && Object.isFrozen(first.identity));
  assert.deepEqual(await f.observe(session, initialApprove), first);
  f.setTime(now + 5);
  const next = await f.observe(session, confirmApprove);
  assert.deepEqual(next, { ...first, step: 'confirm', checkedAction: confirmApprove, observedAt: now + 5 });
  assert.equal(await f.auth.authenticate(first.sessionRef), undefined);
  assert.equal(await f.auth.csrfToken(first.sessionRef, initialApprove), undefined);
  assert.equal(await f.command.authenticateCommandMutation(first.sessionRef, initialApprove, csrf), undefined);
  for (const secret of [session.token, csrf, sessionKey(session.token)]) {
    assert.ok(!JSON.stringify(first).includes(secret));
  }
  // The exact shape above also excludes the opaque context, owner and supplier registration.
});

test('[I4.auth] A4 construction distinguishes realm, exact owner and valid store coordinates', async () => {
  const f = commandFixture();
  const live = await f.login();
  await f.observe(live, initialApprove);
  const other = commandFixture(fixture(undefined, { ...binding, boardId: 'board-b', resource: 'other', incarnation: 2n }));
  await other.observe(await other.login(), initialApprove);
  const source = commandSource(f);
  const invalid = { message: 'Invalid command session source' };
  for (const altered of [
    { installation: { ...installation, tenantId: 'other' } },
    { installation: { ...installation, installationId: 'other' } },
    { issuer: 'https://other.example' }, { audience: 'other' },
  ]) assert.throws(() => createCommandAuthenticator({ ...f.options, ...altered }, source), invalid);
  assert.throws(() => createCommandAuthenticator(f.options, commandSource(other)), invalid);
  assert.throws(() => createCommandAuthenticator(f.options, { ...source, lifecycle: other.store.lifecycle }), invalid);
  assert.throws(() => createCommandAuthenticator(f.options, { ...source, binding: other.store.lifecycle.binding }), invalid);
  assert.throws(() => createCommandAuthenticator(f.options, { ...source, binding: { ...source.binding } }), invalid);
  for (const coordinates of [{ boardId: '' }, { resource: '' }, { incarnation: 0n }, { incarnation: 1n << 63n }]) {
    const lifecycle = { ...source.lifecycle, binding: { ...binding, ...coordinates } };
    assert.throws(() => createCommandAuthenticator({ ...f.options, lifecycle },
      { ...source, lifecycle, binding: lifecycle.binding }), invalid);
  }
});

// A4 fault registration only forwards to the existing owner. It cannot resolve an unknown context.
function mutableOwnerRegistration(f: AuthFixture) {
  const owner = f.store;
  const registeredBinding = { ...owner.lifecycle.binding };
  let extracted: StoredSession | undefined;
  const lifecycle = { ...owner.lifecycle, binding: registeredBinding,
    async readSession(...args: Parameters<typeof owner.lifecycle.readSession>) {
      extracted = await owner.lifecycle.readSession(...args);
      return extracted;
    },
  };
  const source = { lifecycle, binding: registeredBinding,
    inspectCurrentSession(context: StoredSession['context']) {
      const current = owner.inspectCurrentSession(context);
      return current?.binding === owner.lifecycle.binding ? { ...current, binding: registeredBinding } : undefined;
    },
  };
  const command = createCommandAuthenticator({ ...f.options, lifecycle }, source);
  return { command, source, lifecycle, registeredBinding, extracted: () => extracted };
}

test('[I4.auth] A4 rejects registration-slot replacement and same-object scalar drift at both boundaries', async () => {
  type Registration = ReturnType<typeof mutableOwnerRegistration>;
  const replacements: Record<string, (r: Registration) => void> = {
    lifecycle(r) { r.source.lifecycle = { ...r.lifecycle }; },
    binding(r) { r.source.binding = { ...r.registeredBinding }; },
    inspector(r) {
      const inspect = r.source.inspectCurrentSession;
      r.source.inspectCurrentSession = (context) => inspect(context);
    },
    'lifecycle binding'(r) { r.lifecycle.binding = { ...r.registeredBinding }; },
  };
  const scalarDrifts = {
    tenantId: 'other-team', installationId: 'other-install', issuer: 'https://other.example', audience: 'other-audience',
    boardId: 'other-board', resource: 'other-resource', incarnation: 2n,
  };
  for (const [field, value] of Object.entries(scalarDrifts)) {
    replacements[field] = (r) => { Object.assign(r.registeredBinding, { [field]: value }); };
  }
  for (const [field, replace] of Object.entries(replacements)) {
    for (const boundary of ['preflight', 'post-read']) {
      const f = commandFixture();
      const session = await f.login();
      const csrf = await f.csrf(session, initialApprove);
      const r = mutableOwnerRegistration(f);
      const acquire = () => r.command.authenticateCommandMutation(session.token, initialApprove, csrf);
      assert.ok(await acquire(), `no-drift wrapper control: ${field}/${boundary}`);
      if (boundary === 'preflight') {
        const before = f.calls.length;
        replace(r);
        assert.equal(await acquire(), undefined, field);
        assert.equal(f.calls.length, before, `preflight stopped before lifecycle read: ${field}`);
      } else {
        const held = holdCommandRead(f, session);
        const pending = acquire();
        await held.entered;
        replace(r);
        held.release();
        assert.equal(await pending, undefined, field);
      }
      const row = r.extracted();
      assert.ok(row, `real owner returned original row: ${field}/${boundary}`);
      assert.deepEqual(f.store.inspectCurrentSession(row.context), {
        binding: f.store.lifecycle.binding, identity, expiresAt: session.expiresAt,
      });
      const stillCurrent = r.source.inspectCurrentSession(row.context);
      assert.equal(stillCurrent?.binding, r.registeredBinding);
      assert.deepEqual(stillCurrent?.identity, identity);
      assert.equal(stillCurrent?.expiresAt, session.expiresAt);
      assert.ok(await f.command.authenticateCommandMutation(session.token, initialApprove, csrf));
    }
  }
});

test('[I4.auth] A5 same-key live rows in two owners do not make contexts interchangeable', async () => {
  const f = commandFixture();
  const other = commandFixture();
  const session = await f.login();
  await other.observe(await other.login(), initialApprove);
  const key = sessionKey(session.token);
  const attempt = await other.begin();
  const take = await other.store.lifecycle.takeLogin(realm, loginKey(attempt));
  assert.equal(take.kind, 'taken');
  assert.deepEqual(await other.store.lifecycle.issueSession(realm, key, {
    ...issuance(take.context), session: { identity, expiresAt: session.expiresAt },
  }), { kind: 'issued', expiresAt: session.expiresAt });
  const csrf = await f.csrf(session, initialApprove);
  const a = await f.store.lifecycle.readSession(realm, key);
  const b = await other.store.lifecycle.readSession(realm, key);
  assert.ok(a && b && a.context !== b.context);
  assert.deepEqual({ ...a, context: undefined }, { ...b, context: undefined });
  for (const [local, foreign] of [[f, other], [other, f]] as const) {
    assert.ok(await local.command.authenticateCommandMutation(session.token, initialApprove, csrf));
    const wrongInspector = createCommandAuthenticator(local.options, {
      ...commandSource(local), inspectCurrentSession: foreign.store.inspectCurrentSession,
    });
    assert.equal(await wrongInspector.authenticateCommandMutation(session.token, initialApprove, csrf), undefined);
  }
});

test('[I4.auth] A5 held original context cannot become a rotated, revoked, stale or same-field replacement row', async () => {
  const changes: Record<string, (f: AuthFixture, session: Session) => unknown> = {
    async rotation(f, session) { assert.ok(await f.auth.rotateSession(session.token)); },
    revocation(f, session) { return f.auth.revokeSession(session.token); },
    epoch(f) { f.store.advanceEpoch(); },
    generation(f) { f.store.advanceGeneration(identity.subject); },
    'same-key replacement'(f, session) { f.store.replaceSessionExpiry(sessionKey(session.token), session.expiresAt); },
  };
  for (const [label, change] of Object.entries(changes)) {
    const f = commandFixture();
    const session = await f.login();
    const csrf = await f.csrf(session, initialApprove);
    await f.observe(session, initialApprove);
    const row = await f.store.lifecycle.readSession(realm, sessionKey(session.token));
    assert.ok(row && f.store.inspectCurrentSession(row.context));
    const held = holdCommandRead(f, session);
    const pending = f.command.authenticateCommandMutation(session.token, initialApprove, csrf);
    await held.entered;
    try {
      await change(f, session);
      assert.equal(f.store.inspectCurrentSession(row.context), undefined, label);
    } finally {
      held.release();
    }
    assert.equal(await pending, undefined, label);
    if (label === 'same-key replacement') await f.observe(session, initialApprove);
    else await f.observe(await f.login(), initialApprove);
  }
});

test('[I4.auth] A6 closed action table and exact action CSRF in both directions', async () => {
  const f = commandFixture();
  const session = await f.login();
  const admitted = [
    [initialApprove, 'initial'], ['decision-initial:deny', 'initial'], ['decision-initial:answer', 'initial'],
    [confirmApprove, 'confirm'], ['decision-confirm:deny', 'confirm'],
    [dismissApprove, 'dismiss'], ['decision-dismiss:deny', 'dismiss'], ['task-cancel', 'cancel'],
  ] as const;
  const tokens = new Map<string, string>();
  const check = f.command.authenticateCommandMutation;
  for (const [action, step] of admitted) {
    const csrf = await f.csrf(session, action);
    tokens.set(action, csrf);
    const observation = await check(session.token, action, csrf);
    assert.equal(observation?.step, step);
    assert.equal(observation.checkedAction, action);
  }
  for (const action of ['create', 'reply', 'space.configure', 'member.invite', 'member.remove', 'space.remove',
    'Decision-initial:approve', ' decision-initial:approve', `${initialApprove} `, 'decision-confirm:answer',
    'decision-dismiss:answer', 'decision-initial:unknown', 'toString', '__proto__']) {
    const csrf = await f.csrf(session, action);
    assert.equal(await check(session.token, action, csrf), undefined, `own-action CSRF cannot admit ${action}`);
    assert.equal(await check(session.token, initialApprove, csrf), undefined, `foreign CSRF from ${action}`);
  }
  for (const [action, csrf] of tokens) {
    for (const [other] of admitted) {
      if (other !== action) assert.equal(await check(session.token, other, csrf), undefined, `${action} → ${other}`);
    }
  }
  assert.equal(await check(session.token, '', tokens.get(initialApprove)), undefined);
  assert.equal(await check(session.token, initialApprove, undefined), undefined);
});

test('[I4.auth] A7 final clock sample follows the real live read and exact owner inspection', async () => {
  for (const final of ['live', 'equality', NaN, Infinity, -Infinity] as const) {
    const f = commandFixture();
    const session = await f.login();
    const csrf = await f.csrf(session, initialApprove);
    const deadline = session.expiresAt;
    const finalTime = final === 'live' ? deadline - 1 : final === 'equality' ? deadline : final;
    const events: string[] = [];
    f.control.after = (operation, key) => {
      assert.equal(operation, 'read');
      assert.equal(key, sessionKey(session.token));
      events.push('live read');
    };
    let samples = 0;
    const command = createCommandAuthenticator({ ...f.options, now() {
      switch (samples++) {
        case 0: events.push('first auth sample'); return now;
        case 1: events.push('final sample'); return finalTime;
        default: return assert.fail('unexpected auth clock sample');
      }
    } }, { ...commandSource(f), inspectCurrentSession(context) {
      const current = f.store.inspectCurrentSession(context);
      assert.equal(current?.binding, f.store.lifecycle.binding);
      assert.deepEqual(current?.identity, identity);
      assert.equal(current?.expiresAt, deadline);
      events.push('owner resolved exact context');
      return current;
    } });
    const observed = await command.authenticateCommandMutation(session.token, initialApprove, csrf);
    assert.deepEqual(events, ['live read', 'first auth sample', 'owner resolved exact context', 'final sample']);
    if (final === 'live') {
      assert.equal(observed?.observedAt, deadline - 1);
      assert.equal(observed.validUntil, deadline);
    } else assert.equal(observed, undefined, `final sample: ${final}`);
  }
});

test('[I4.auth] A7 end-to-end expiry and owner faults refuse or propagate without writes or retries', async () => {
  for (const [label, invalid] of [
    ['clock', NaN], ['clock', Infinity], ['clock', -Infinity],
    ['deadline', NaN], ['deadline', Infinity], ['deadline', -Infinity], ['equal expiry', 0], ['held expiry', 0],
  ] as const) {
    const f = commandFixture();
    const session = await f.login();
    const csrf = await f.csrf(session, initialApprove);
    const check = () => f.command.authenticateCommandMutation(session.token, initialApprove, csrf);
    f.setTime(session.expiresAt - 1);
    assert.ok(await check(), `${label}: strictly before expiry`);
    if (label === 'clock') f.setAuthTime(invalid);
    else if (label === 'deadline') f.store.replaceSessionExpiry(sessionKey(session.token), invalid);
    else if (label === 'held expiry') {
      const held = holdCommandRead(f, session);
      const pending = check();
      await held.entered;
      f.setTime(session.expiresAt);
      held.release();
      assert.equal(await pending, undefined, label);
      continue;
    } else f.setTime(session.expiresAt);
    assert.equal(await check(), undefined, `${label}: ${invalid}`);
  }
  const f = commandFixture();
  const session = await f.login();
  const independent = await f.login();
  const csrf = await f.csrf(session, initialApprove);
  await f.observe(session, initialApprove);
  const originalRows = f.store.sessionRows();
  for (const kind of ['unavailable', 'unknown'] as const) {
    const failure = new AuthStorageError(kind);
    f.control[kind === 'unavailable' ? 'before' : 'after'] = () => { throw failure; };
    const start = f.calls.length;
    await assert.rejects(f.command.authenticateCommandMutation(session.token, initialApprove, csrf), (e) => e === failure);
    assert.deepEqual(f.calls.slice(start), [{ operation: 'read', key: sessionKey(session.token) }]);
    assert.deepEqual(f.store.sessionRows(), originalRows);
    delete f.control.before;
    delete f.control.after;
    await f.observe(independent, initialApprove);
  }
  const failure = new Error('fixture owner inspection failed');
  const command = createCommandAuthenticator(f.options, { ...commandSource(f), inspectCurrentSession(context) {
    assert.ok(f.store.inspectCurrentSession(context));
    throw failure;
  } });
  await assert.rejects(command.authenticateCommandMutation(session.token, initialApprove, csrf), (e) => e === failure);
});

type Mutation = NonNullable<CommandPolicyEvidence['mutation']>;
type DecisionEvidence = NonNullable<CommandPolicyEvidence['decision']>;
type CancellationEvidence = NonNullable<CommandPolicyEvidence['cancellation']>;
type DecisionCandidate = Extract<CommandCandidate, { readonly link: unknown }>;
type CancelCandidate = Exclude<CommandCandidate, DecisionCandidate>;
type ConditionalTeamObservation = AuthenticatedIdentity & {
  readonly teamMember: boolean;
  readonly observedAt: number;
  readonly validUntil: number;
};
const adminIdentity = { ...identity, subject: 'fixture-admin' };
const policyScope = { ...installation, boardId: binding.boardId, spaceId: 'work/review' };
const deployment = { sourceId: 'conditional-source', environment: 'local', writer: { namespace: 'board', id: 'writer' } };
const target = { ...policyScope, deployment, taskId: 'task', rootId: 'root', ownerId: 'owner' };
const evaluationAt = now + 10;
const policyWindow = { observedAt: now, validUntil: now + 100 };
const teamSnapshot = { ...installation, identity, teamMember: true, observedAt: now - 1, validUntil: now + 90 };
const coordinates = { policyRevision: '12', recoveryEpoch: '3', classifierVersion: 'classifier-1', cutoffRevision: '7' };
const clearCutoff = { revision: coordinates.cutoffRevision, disposition: 'clear' } as const;
const directLink = { kind: 'not-applicable' } as const;
const absentFact = { state: 'absent' } as const;
const initialStep = { kind: 'initial', challengeId: null } as const;
const impact = { resources: ['inert-artifact'], environment: { kind: 'named', id: 'fixture' },
  audience: ['reviewers'], text: 'Review only; no runtime operation.' } as const;
const ordinaryAction = { kind: 'plan-review', impact, nonExecuting: true, plan: 'Review this plan without executing it.' } as const;
const protectedAction = { kind: 'deploy', impact, project: 'fixture', target: 'inert-app', environment: 'fixture',
  artifact: 'artifact', artifactDigest: 'a'.repeat(64), configDigest: 'b'.repeat(64), expectedVersion: 'v1' } as const;

// All policy, Board, link, request, confirmation and cancellation facts below are conditional
// snapshots from separate authorities. Only session authentication is acquired from a real owner.
const conditionalPolicy = {
  channel: 'desk',
  policy: { ...policyWindow, revision: coordinates.policyRevision, classifierVersion: coordinates.classifierVersion,
    config: { ...policyScope, roster: [{ identity, role: 'member' }, { identity: adminIdentity, role: 'admin' }],
      spaces: [{ id: policyScope.spaceId, audience: [identity, adminIdentity], approvers: [identity] }] } },
  rights: { ...policyWindow, deployment, grant: { ...policyScope, actions: ['read', 'approve'] } },
  link: { ...policyWindow, value: { state: 'current', binding: directLink } },
} as const satisfies CommandPolicyEvidence;

function policyFixture(f = commandFixture()) {
  const scope = f.store.lifecycle.binding;
  const { tenantId, installationId, issuer: expectedIssuer, boardId } = scope;
  const trustedClock = { now: () => evaluationAt };
  const team = { observe: (): ConditionalTeamObservation | undefined => teamSnapshot };
  function inScope(value: Pick<typeof scope, 'tenantId' | 'installationId' | 'boardId'>) {
    return value.tenantId === tenantId && value.installationId === installationId && value.boardId === boardId;
  }
  function liveWindow(input: Pick<Mutation, 'observedAt' | 'validUntil'>, time: number) {
    return Number.isFinite(input.observedAt) && Number.isFinite(input.validUntil)
      && input.observedAt <= time && time < input.validUntil;
  }
  async function conditionalMutation(
    token: string | undefined, action: string, csrf: string | undefined,
  ): Promise<{ mutation: Mutation; evaluationTime: number } | undefined> {
    const observed = await f.command.authenticateCommandMutation(token, action, csrf);
    if (!observed) return undefined;
    const member = team.observe();
    const evaluationTime = trustedClock.now();
    if (!member || !Number.isFinite(evaluationTime)
      || observed.tenantId !== tenantId || observed.installationId !== installationId
      || observed.identity.issuer !== expectedIssuer || member.tenantId !== observed.tenantId
      || member.installationId !== observed.installationId || member.identity.issuer !== observed.identity.issuer
      || member.identity.subject !== observed.identity.subject || !liveWindow(observed, evaluationTime)
      || !liveWindow(member, evaluationTime)) return undefined;
    return {
      mutation: { subject: { tenantId, installationId, identity: observed.identity, teamMember: member.teamMember },
        state: 'live', sessionRef: observed.sessionRef, step: observed.step, checkedAction: observed.checkedAction,
        observedAt: Math.max(observed.observedAt, member.observedAt),
        validUntil: Math.min(observed.validUntil, member.validUntil) },
      evaluationTime,
    };
  }
  async function compose(session: Session, action: string, csrf: string, evidence: CommandPolicyEvidence, candidate: CommandCandidate) {
    if (!inScope(evidence.policy.config) || !inScope(candidate.expected.target)) return undefined;
    return conditionalMutation(session.token, action, csrf);
  }
  async function composed(session: Session, action: string, evidence: CommandPolicyEvidence, candidate: CommandCandidate) {
    const result = await compose(session, action, await f.csrf(session, action), evidence, candidate);
    assert.ok(result, `live auth and independent team observation compose for ${action}`);
    return result;
  }
  return { ...f, compose, composed, team, trustedClock };
}

function presentFact<T>(value: T) {
  return { state: 'present', value } as const;
}

function bindingDigest(value: RequestBinding | DecisionBinding) {
  const result = commandBindingDigest(value);
  assert.ok(result, 'conditional binding has an exact canonical digest');
  return result;
}

function reviewSource(messageId: string) {
  return { messageId, version: '9007199254740993', revision: '9007199254740995',
    contentDigest: 'a'.repeat(64), content: `Full source ${messageId} — cafe\u0301 🚀\r\n`, decoding: 'lossless',
    proposer: { namespace: 'conditional-proposer', id: 'proposer' } } as const;
}

const reviewContext = {
  root: reviewSource(target.rootId),
  context: [
    { role: 'prerequisite', source: reviewSource('prerequisite'), text: 'Full prerequisite: cafe\u0301 🚀\r\n' },
    { role: 'constraint', source: reviewSource('constraint'), text: 'Full constraint: retain the wording.' },
  ],
} as const;

function decisionSubmission(
  kind: DecisionCandidate['command']['kind'], action: ReviewedAction = ordinaryAction, actor = identity,
) {
  const question = kind === 'answer';
  const primary = reviewSource(question ? 'question' : 'proposal');
  const review: RequestBinding['review'] = question
    ? { ...reviewContext, kind: 'question', questionSource: primary, question: 'Is “cafe\u0301 🚀” the exact title?\r\n' }
    : { ...reviewContext, kind: 'action', proposalSource: primary, action };
  const holdClaim = { hold: { id: 'hold', evidenceId: 'hold-evidence' },
    claimant: { id: 'claim', evidenceId: 'claim-evidence', principal: { namespace: 'claimant', id: 'worker' } } };
  const association = { ...holdClaim, evidenceId: 'association-evidence', source: primary };
  const issued: RequestBinding = { ...coordinates, kind: 'request', schema: '1', target, requestId: 'request',
    generation: '4', issuanceRevision: '6', review,
    association: question ? { ...association, role: 'question' } : { ...association, role: 'proposal' },
    issuedAt: now + 1, expiresAt: now + 80 };
  const requestDigest = bindingDigest(issued);
  const expected = { target, requestId: issued.requestId, generation: issued.generation, requestDigest };
  const active = { requestId: issued.requestId, generation: issued.generation, issuanceRevision: issued.issuanceRevision,
    requestDigest, status: 'active' } as const;
  const decision: DecisionEvidence = { issued, current: { ...policyWindow, value: structuredClone({
    ...coordinates, target, review: presentFact(review), association: presentFact(issued.association),
    holdClaim: presentFact(holdClaim), issuance: presentFact(active), cutoff: clearCutoff,
    winner: absentFact, status: 'held', invalidation: 'none',
  } as const) } };
  const candidate: DecisionCandidate = { actor, submissionId: 'submission', expected, step: initialStep, link: directLink,
    command: { kind, text: question ? 'Approved as wording only: the exact title is cafe\u0301 🚀.\r\n' : 'Review this exact proposal.\r\n' } };
  return { evidence: { ...conditionalPolicy, decision }, candidate, active };
}

function policyResult(
  evidence: CommandPolicyEvidence, candidate: CommandCandidate, observation: { mutation: Mutation; evaluationTime: number },
) {
  return evaluateCommandPolicy({ ...evidence, mutation: observation.mutation }, candidate, observation.evaluationTime);
}

async function protectedSubmission(f: ReturnType<typeof policyFixture>, session: Session, kind: 'approve' | 'deny' = 'approve') {
  const { evidence, candidate } = decisionSubmission(kind, protectedAction);
  const initial = await f.composed(session, `decision-initial:${kind}`, evidence, candidate);
  const binding = { ...coordinates, kind: 'decision', submissionId: candidate.submissionId,
    subject: initial.mutation.subject.identity, sessionRef: initial.mutation.sessionRef, channel: 'desk', request: candidate.expected,
    command: candidate.command, link: candidate.link, purpose: 'protected-decision-confirm' } as const satisfies DecisionBinding;
  const frozenDigest = bindingDigest(binding);
  const initialEvidence = { ...evidence, decision: { ...evidence.decision, frozenDigest } };
  assert.equal(policyResult(initialEvidence, candidate, initial), 'requires-desk-confirmation');
  // Hypothetical fixed snapshot, not produced or consumed by the evaluator.
  const confirmation = { ...coordinates, id: 'challenge', channel: 'desk', subject: binding.subject,
    sessionRef: binding.sessionRef, submissionId: binding.submissionId, purpose: binding.purpose,
    link: binding.link, requestId: candidate.expected.requestId, generation: candidate.expected.generation,
    requestDigest: candidate.expected.requestDigest, decisionDigest: frozenDigest, expectedAction: `decision-confirm:${kind}`,
    issuedAt: now + 2, expiresAt: now + 50, availability: 'available' } as const;
  const confirmEvidence = { ...initialEvidence, decision: { ...initialEvidence.decision, confirmation } };
  const confirmCandidate = { ...candidate, step: { kind: 'confirm', challengeId: confirmation.id } } as const;
  return { binding, initialEvidence, initialCandidate: candidate, confirmEvidence, confirmCandidate };
}

test('[I4.auth] A2 two live same-subject credentials cannot share CSRF or a frozen confirmation', async () => {
  const f = policyFixture();
  const a = await f.login();
  const b = await f.login();
  const first = await protectedSubmission(f, a);
  const second = await protectedSubmission(f, b);
  assert.notEqual(first.binding.sessionRef, second.binding.sessionRef);
  for (const [own, foreign] of [[a, b], [b, a]] as const) {
    const csrf = await f.csrf(own, confirmApprove);
    assert.ok(await f.command.authenticateCommandMutation(own.token, confirmApprove, csrf));
    assert.equal(await f.command.authenticateCommandMutation(foreign.token, confirmApprove, csrf), undefined);
  }
  const aConfirm = await f.composed(a, confirmApprove, first.confirmEvidence, first.confirmCandidate);
  const bConfirm = await f.composed(b, confirmApprove, second.confirmEvidence, second.confirmCandidate);
  assert.equal(policyResult(first.confirmEvidence, first.confirmCandidate, aConfirm), 'eligible');
  assert.equal(policyResult(second.confirmEvidence, second.confirmCandidate, bConfirm), 'eligible');
  assert.equal(policyResult(first.confirmEvidence, first.confirmCandidate, bConfirm), 'ineligible', 'unchanged A record');
});

test('[I4.auth] A3 real rotation and revocation lose the original authorization observation', async () => {
  const f = policyFixture();
  const former = await f.login();
  const unrelated = await f.login();
  const formerCsrf = await f.csrf(former, confirmApprove);
  const old = await protectedSubmission(f, former);
  const original = await f.composed(former, confirmApprove, old.confirmEvidence, old.confirmCandidate);
  assert.equal(policyResult(old.confirmEvidence, old.confirmCandidate, original), 'eligible');
  const successor = await f.auth.rotateSession(former.token);
  assert.ok(successor);
  assert.equal(await f.command.authenticateCommandMutation(former.token, confirmApprove, formerCsrf), undefined);
  const next = await protectedSubmission(f, successor);
  assert.notEqual(next.binding.sessionRef, old.binding.sessionRef);
  const observed = await f.composed(successor, confirmApprove, next.confirmEvidence, next.confirmCandidate);
  assert.equal(policyResult(next.confirmEvidence, next.confirmCandidate, observed), 'eligible');
  assert.equal(policyResult(old.confirmEvidence, old.confirmCandidate, observed), 'ineligible', 'cannot adopt the successor');
  const successorCsrf = await f.csrf(successor, confirmApprove);
  await f.observe(unrelated, confirmApprove);
  await f.auth.revokeSession(successor.token);
  assert.equal(await f.command.authenticateCommandMutation(successor.token, confirmApprove, successorCsrf), undefined);
  await f.observe(unrelated, confirmApprove);
});

test('[I4.auth] A8 distinct supplier incarnations cannot match the old frozen decision', async () => {
  const first = policyFixture();
  const second = policyFixture(commandFixture(first));
  const session = await first.login();
  const old = await protectedSubmission(first, session);
  const alternate = await protectedSubmission(second, session);
  assert.notEqual(old.binding.sessionRef, alternate.binding.sessionRef);
  for (const [f, submission] of [[first, old], [second, alternate]] as const) {
    const acquired = await f.composed(session, confirmApprove, submission.confirmEvidence, submission.confirmCandidate);
    assert.equal(acquired.mutation.sessionRef, submission.binding.sessionRef);
    assert.equal(policyResult(submission.confirmEvidence, submission.confirmCandidate, acquired), 'eligible');
    assert.equal(policyResult(old.confirmEvidence, old.confirmCandidate, acquired), f === first ? 'eligible' : 'ineligible');
  }
  const source = commandSource(first);
  assert.throws(() => createCommandAuthenticator(first.options, { ...source, binding: { ...source.binding } }),
    { message: 'Invalid command session source' });
});

test('[I4.auth] A9 protected approve and deny keep one digest; genuine matching dismiss remains ineligible', async () => {
  const f = policyFixture();
  const session = await f.login();
  for (const kind of ['approve', 'deny'] as const) {
    const { binding, confirmEvidence, confirmCandidate } = await protectedSubmission(f, session, kind);
    const confirm = await f.composed(session, `decision-confirm:${kind}`, confirmEvidence, confirmCandidate);
    assert.equal(confirm.mutation.checkedAction, `decision-confirm:${kind}`);
    assert.equal(confirm.mutation.sessionRef, binding.sessionRef);
    assert.equal(bindingDigest({ ...binding, subject: confirm.mutation.subject.identity,
      sessionRef: confirm.mutation.sessionRef, command: confirmCandidate.command, submissionId: confirmCandidate.submissionId }),
    confirmEvidence.decision.frozenDigest);
    assert.equal(policyResult(confirmEvidence, confirmCandidate, confirm), 'eligible');
    assert.equal(policyResult(confirmEvidence, confirmCandidate, confirm), 'eligible', 'available snapshot was not consumed');
    const dismiss = { ...confirmCandidate, step: { ...confirmCandidate.step, kind: 'dismiss' } } as const;
    const dismissed = await f.composed(session, `decision-dismiss:${kind}`, confirmEvidence, dismiss);
    assert.deepEqual(dismissed.mutation, { ...confirm.mutation, step: 'dismiss', checkedAction: `decision-dismiss:${kind}` });
    assert.equal(policyResult(confirmEvidence, dismiss, dismissed), 'ineligible', 'matched dismiss, same available record');
  }
});

test('[I4.auth] A10 ordinary approve/deny and a full informational answer need independent approve entitlement', async () => {
  const f = policyFixture();
  const member = await f.login();
  const admin = await f.login(undefined, { sub: adminIdentity.subject });
  for (const kind of ['approve', 'deny', 'answer'] as const) {
    const { evidence, candidate } = decisionSubmission(kind);
    const mutation = await f.composed(member, `decision-initial:${kind}`, evidence, candidate);
    assert.equal(policyResult(evidence, candidate, mutation), 'eligible', kind);
    const replyOnly = { ...evidence, rights: { ...evidence.rights, grant: { ...evidence.rights.grant, actions: ['reply'] } } } as const;
    assert.equal(policyResult(replyOnly, candidate, mutation), 'ineligible', `reply-only ${kind}`);
    const asAdmin = { ...candidate, actor: adminIdentity };
    f.team.observe = () => ({ ...teamSnapshot, identity: adminIdentity });
    const adminMutation = await f.composed(admin, `decision-initial:${kind}`, evidence, asAdmin);
    const { policy } = evidence;
    const adminListed = { ...evidence, policy: { ...policy, config: { ...policy.config,
      spaces: [{ ...policy.config.spaces[0], approvers: [adminIdentity] }],
    } } };
    assert.equal(policyResult(adminListed, asAdmin, adminMutation), 'eligible', `explicitly listed admin ${kind}`);
    assert.equal(policyResult(evidence, asAdmin, adminMutation), 'ineligible', `admin is not implicit approver for ${kind}`);
    f.team.observe = () => teamSnapshot;
  }
});

test('[I4.auth] A11 exact independent team scope, live windows and post-acquisition evaluation time', async () => {
  const { candidate, evidence } = decisionSubmission('approve');
  const f = policyFixture();
  const session = await f.login(undefined, { teamMember: true, role: 'admin' });
  const csrf = await f.csrf(session, initialApprove);
  const acquire = () => f.compose(session, initialApprove, csrf, evidence, candidate);
  for (const [label, snapshot] of Object.entries<ConditionalTeamObservation | undefined>({
    missing: undefined,
    stale: { ...teamSnapshot, validUntil: evaluationAt - 1 },
    future: { ...teamSnapshot, observedAt: evaluationAt + 1 },
    tenant: { ...teamSnapshot, tenantId: 'other' },
    installation: { ...teamSnapshot, installationId: 'other' },
    issuer: { ...teamSnapshot, identity: { ...identity, issuer: 'other' } },
    subject: { ...teamSnapshot, identity: { ...identity, subject: 'other' } },
    'team expiry equality': { ...teamSnapshot, validUntil: evaluationAt },
    'nonfinite observation': { ...teamSnapshot, observedAt: -Infinity },
    'nonfinite expiry': { ...teamSnapshot, validUntil: Infinity },
  })) {
    f.team.observe = () => teamSnapshot;
    const live = await acquire();
    assert.ok(live);
    assert.equal(policyResult(evidence, candidate, live), 'eligible');
    await f.observe(session, initialApprove);
    f.team.observe = () => snapshot;
    assert.equal(await acquire(), undefined, label);
  }
  f.team.observe = () => ({ ...teamSnapshot, teamMember: false });
  const withdrawn = await acquire();
  assert.equal(withdrawn?.mutation.subject.teamMember, false);
  assert.equal(policyResult(evidence, candidate, withdrawn), 'ineligible');

  const events: string[] = [];
  f.control.after = (operation) => { if (operation === 'read') events.push('auth read'); };
  for (const scenario of [
    { team: teamSnapshot, at: evaluationAt, observedAt: now, validUntil: teamSnapshot.validUntil },
    { team: { ...teamSnapshot, observedAt: now + 1, validUntil: session.expiresAt + 1 }, at: evaluationAt,
      observedAt: now + 1, validUntil: session.expiresAt },
    { team: { ...teamSnapshot, validUntil: session.expiresAt + 1 }, at: session.expiresAt },
    { team: teamSnapshot, at: NaN },
  ]) {
    let at = NaN;
    f.team.observe = () => { events.push('team observed'); at = scenario.at; return scenario.team; };
    f.trustedClock.now = () => { events.push('evaluation sampled'); return at; };
    events.length = 0;
    assert.ok(await f.command.authenticateCommandMutation(session.token, initialApprove, csrf));
    events.length = 0;
    const composed = await acquire();
    if (scenario.validUntil === undefined) assert.equal(composed, undefined);
    else {
      assert.equal(composed?.evaluationTime, scenario.at);
      assert.equal(composed.mutation.observedAt, scenario.observedAt);
      assert.equal(composed.mutation.validUntil, scenario.validUntil);
      assert.equal(policyResult(evidence, candidate, composed), 'eligible');
      if (scenario.observedAt === now) {
        assert.equal(policyResult(evidence, candidate, { ...composed, evaluationTime: now }),
          'ineligible', 'using auth time instead would precede the independent request issuance');
      }
    }
    assert.deepEqual(events, ['auth read', 'team observed', 'evaluation sampled']);
  }
});

test('[I4.auth] A11 current roster, audience, approver and exact Board rights can veto live auth and team', async () => {
  const f = policyFixture();
  const session = await f.login();
  const { evidence, candidate } = decisionSubmission('approve');
  const { policy, rights } = evidence;
  const { config } = policy;
  const space = config.spaces[0];
  for (const [label, changed] of Object.entries<Partial<CommandPolicyEvidence>>({
    roster: { policy: { ...policy, config: { ...config, roster: config.roster.filter((row) => row.role === 'admin') } } },
    audience: { policy: { ...policy, config: { ...config, spaces: [{ ...space, audience: [adminIdentity] }] } } },
    approver: { policy: { ...policy, config: { ...config, spaces: [{ ...space, approvers: [] }] } } },
    'Board approve': { rights: { ...rights, grant: { ...rights.grant, actions: ['read'] } } },
  })) {
    const control = await f.composed(session, initialApprove, evidence, candidate);
    assert.equal(policyResult(evidence, candidate, control), 'eligible');
    const current = { ...evidence, ...changed };
    const observed = await f.composed(session, initialApprove, current, candidate);
    assert.deepEqual(observed, control);
    assert.equal(policyResult(current, candidate, observed), 'ineligible', label);
  }
});

test('[I4.auth] A12 immutable binding mutations and combined wrong step/intent refuse after genuine confirm auth', async () => {
  const f = policyFixture();
  const session = await f.login();
  const submission = await protectedSubmission(f, session);
  const { confirmEvidence, confirmCandidate } = submission;
  const observed = await f.composed(session, confirmApprove, confirmEvidence, confirmCandidate);
  assert.equal(policyResult(confirmEvidence, confirmCandidate, observed), 'eligible');
  for (const [label, change] of Object.entries<Partial<DecisionCandidate>>({
    text: { command: { ...confirmCandidate.command, text: 'Different frozen decision text.' } },
    submission: { submissionId: 'other-submission' },
    'submitted challenge': { step: { ...confirmCandidate.step, challengeId: 'other-challenge' } },
    actor: { actor: adminIdentity },
    // Only the candidate kind changes. This does not isolate the step-equality guard:
    // the unchanged confirm action also mismatches, and dismiss is not eligible.
    // Its independent oracle is [EV08.policy] “auth owner attested initial step”.
    'combined wrong step/intent': { step: { ...confirmCandidate.step, kind: 'dismiss' } },
  })) assert.equal(policyResult(confirmEvidence, { ...confirmCandidate, ...change }, observed), 'ineligible', label);
  const freshInitial = await f.composed(session, initialApprove, submission.initialEvidence, submission.initialCandidate);
  assert.equal(policyResult(submission.initialEvidence, submission.initialCandidate, freshInitial), 'requires-desk-confirmation');
  assert.equal(policyResult(confirmEvidence, submission.initialCandidate, freshInitial), 'ineligible', 'matching initial auth with record');
});

test('[I4.auth] A13 distinct cancel intent needs current read and exact task authority, not approval', async () => {
  const f = policyFixture();
  const member = await f.login();
  const admin = await f.login(undefined, { sub: adminIdentity.subject });
  const active = decisionSubmission('approve').active;
  const creator = { ...policyWindow, value: { target, subject: identity, origin: 'authenticated-desk',
    evidenceId: 'conditional-creation' } } as const;
  const rights = { ...conditionalPolicy.rights, grant: { ...conditionalPolicy.rights.grant, actions: ['read'] } } as const;
  for (const actor of [identity, adminIdentity]) {
    const isAdmin = actor === adminIdentity;
    const session = isAdmin ? admin : member;
    f.team.observe = () => ({ ...teamSnapshot, identity: actor });
    for (const winner of [absentFact, presentFact({ requestId: active.requestId, generation: active.generation,
      winnerId: 'winner', revision: '9', decisionDigest: 'b'.repeat(64) })]) {
      const snapshot: CancellationSnapshot = { ...coordinates, target, taskVersion: '21', taskRevision: '24',
        status: 'active', proposal: absentFact, question: absentFact, holdClaim: absentFact,
        issuance: winner.state === 'absent' ? absentFact : presentFact(active), winner, cutoff: clearCutoff, link: directLink };
      const authority = { ...policyWindow, value: { target, taskVersion: snapshot.taskVersion, taskRevision: snapshot.taskRevision,
        via: isAdmin ? 'channel-manage' : 'owner', evidenceId: 'conditional-task-authority' } } as const;
      const current = { ...policyWindow, value: structuredClone(snapshot) };
      const cancellation: CancellationEvidence = isAdmin ? { current, authority } : { current, authority, creator };
      const evidence = { ...conditionalPolicy, rights, cancellation };
      const candidate: CancelCandidate = { actor, submissionId: 'cancel-submission', command: { kind: 'cancel', reason: ' Stop this task.\r\n' },
        step: { kind: 'cancel', challengeId: null }, expected: snapshot };
      const observed = await f.composed(session, 'task-cancel', evidence, candidate);
      assert.equal(policyResult(evidence, candidate, observed), 'eligible', `${actor.subject}: ${winner.state}`);
      const dismiss = await f.composed(session, dismissApprove, evidence, candidate);
      assert.deepEqual(dismiss, { ...observed,
        mutation: { ...observed.mutation, step: 'dismiss', checkedAction: dismissApprove } });
      assert.equal(policyResult(evidence, candidate, dismiss), 'ineligible', 'only the real mutation changes');
      assert.equal(await f.compose(session, 'task-cancel', await f.csrf(session, dismissApprove), evidence, candidate), undefined);
      assert.equal(policyResult(evidence, { ...candidate, command: { kind: 'cancel', reason: ' \r\n ' } }, observed), 'ineligible');
      assert.equal(policyResult({ ...evidence, cancellation: isAdmin ? { current } : { current, creator } }, candidate, observed),
        'ineligible', 'no actual task authority');
      assert.equal(policyResult({ ...evidence, rights: { ...rights, grant: { ...rights.grant, actions: ['approve'] } } },
        candidate, observed), 'ineligible', 'lost current Board read');
      if (!isAdmin) {
        assert.equal(policyResult({ ...evidence, cancellation: { current, authority } }, candidate, observed),
          'ineligible', 'no Desk creator proof');
        assert.equal(policyResult({ ...evidence, cancellation: { current, authority,
          creator: { ...creator, value: { ...creator.value, subject: adminIdentity } } } }, candidate, observed),
        'ineligible', 'mismatched Desk creator proof');
      }
    }
  }
});

function assistantAuthPolicy(authenticated: AuthenticatedIdentity | undefined) {
  const a = { spaceId: 'work/a', repository: { namespace: 'repository', id: 'repo/a' } };
  const b = { spaceId: 'work/b', repository: { namespace: 'repository', id: 'repo/b' } };
  const pairs = [a, b];
  // The fixture supplies independent records; authentication supplies only the lookup key.
  const location = { ...installation, boardId: binding.boardId, realm: 'local/auth-policy', source: {} };
  const authoritySubject = { ...installation, identity };
  const assistant = { ...location, id: 'assistant', incarnation: 'original',
    owner: { realm: location.realm, namespace: 'assistant-owner', id: 'owner' },
    runtime: { realm: location.realm, namespace: 'runtime-principal', id: 'worker' } };
  const expected = { id: assistant.id, incarnation: assistant.incarnation, policyRevision: 'desired/1' };
  const fact = { ...policyWindow, assistant, policyRevision: expected.policyRevision };
  const viewerFact = { ...fact, subject: authoritySubject.identity };
  const ownerNamespace = 'board-owner';
  const boardPublication = { mode: 'local', source: location.source, revision: {}, generation: 5 };
  const batch: BoardReadBatch = {
    source: location.source, space: { id: a.spaceId, title: 'Work A' }, selectedRootIds: new Set(['10']),
    records: new Map([['10', { id: '10', rootId: '10', thread: 'ready-thread', channel: a.spaceId, version: 3,
      replyTo: null, deleted: false, text: 'Selected request', instant: now, attachments: [],
      task: { state: 'ready', owner: 'task-owner', actor: 'task-actor', claimant: null,
        blockedKind: null, result: null, reason: null, needs: [] } }]]),
  };
  function runtimeEvidence(effectivePairs: typeof pairs) {
    const effective = { ...fact, authority: {}, pairs: effectivePairs };
    const target = { ...boardPublication, actor: 'board-runtime-actor', fullScope: {} };
    return {
      effective,
      credential: { ...effective, boundary: 'externally-enforced', manage: false, rawDesk: false } as const,
      publication: { ...fact, target, requested: pairs, effective },
      presence: { target, disclosure: { target, current: [{ ...target, state: 'online' as const,
        observedAt: now + 5, validUntil: now + 50 }] } },
    };
  }
  const resolved = authenticated?.tenantId === authoritySubject.tenantId
    && authenticated.installationId === authoritySubject.installationId && authenticated.identity.issuer === identity.issuer
    && authenticated.identity.subject === identity.subject;
  const team = { ...authoritySubject, ...policyWindow, teamMember: true };
  const mapping = { ...location, ...policyWindow, publication: boardPublication, taskOwnerNamespace: ownerNamespace };
  const humanControl = { ...viewerFact, relation: 'owner' } as const;
  const scopeGrant = { ...viewerFact, operation: 'set-scope', allowed: true, ceiling: pairs } as const;
  const runtime = runtimeEvidence(pairs);
  const evidence: AssistantEvidence = {
    subject: authenticated, team: resolved ? team : undefined,
    config: { ...installation, boardId: location.boardId, roster: resolved ? [{ identity, role: 'member' }] : [],
      spaces: pairs.map(({ spaceId: id }) => ({ id, audience: [identity], approvers: [] })) },
    mapping: resolved ? mapping : undefined, association: resolved ? { ...policyWindow, assistant } : undefined,
    rights: pairs.map(({ spaceId }) => ({ ...installation, ...policyWindow, boardId: location.boardId, spaceId, actions: ['read'] })),
    policies: [{ ...fact, name: 'Local fixture', lifecycle: 'active', pairs }], controlCondition: 'available',
    humanControl: resolved ? humanControl : undefined,
    control: resolved ? [scopeGrant, { ...scopeGrant, operation: 'pause' }, { ...scopeGrant, operation: 'remove' }] : [],
    repositoryTargets: resolved ? pairs.map((pair) => ({ ...viewerFact, pair })) : [], ...runtime,
    workAdmission: resolved ? { ...viewerFact, spaceId: a.spaceId, publication: boardPublication, batch,
      expectedRoot: { rootId: '10', thread: 'ready-thread' } } : undefined,
    intake: resolved ? { ...fact, pair: a, taskOwner: { realm: location.realm, namespace: ownerNamespace, id: 'task-owner' } } : undefined,
    presenceCondition: 'available', claims: [], history: [],
  };
  const change: AssistantChange = { ...expected, operation: 'set-scope', pairs: [a] };
  const work: AssistantWork = { ...expected, pair: a, realm: location.realm, source: location.source, rootId: '10', version: 3 };
  return { evidence, change, work, expected, team, mapping, humanControl, scopeGrant, credential: runtime.credential, a, b, runtimeEvidence };
}

test('[I7a.policy] [EV18.runtime-policy] [K.auth] KA01 - authenticated identity composes with independent control and work authority', async () => {
  const { auth, login } = fixture();
  const session = await login(undefined, { teamMember: true, role: 'admin', email: 'assistant-owner@example.test', profile: 'owner' });
  const authenticated = await auth.authenticate(session.token);
  assert.deepEqual(authenticated, { ...installation, identity });
  const f = assistantAuthPolicy(authenticated);
  const { evidence, change, work, scopeGrant, credential } = f;
  assert.equal(evaluateAssistantChange(evidence, change, evaluationAt), 'eligible');
  assert.equal(evaluateAssistantWork(evidence, work, evaluationAt), 'eligible');

  const rows: readonly [string, Partial<AssistantEvidence>, 'eligible' | 'ineligible', 'eligible' | 'ineligible'][] = [
    ['team absent', { team: undefined }, 'ineligible', 'ineligible'],
    ['team false', { team: { ...f.team, teamMember: false } }, 'ineligible', 'ineligible'],
    ['Board binding absent', { mapping: undefined }, 'ineligible', 'ineligible'],
    ['foreign Board', { mapping: { ...f.mapping, boardId: 'another-board' } }, 'ineligible', 'ineligible'],
    ['foreign environment', { mapping: { ...f.mapping, realm: 'foreign' } }, 'ineligible', 'ineligible'],
    ['foreign source', { mapping: { ...f.mapping, source: {} } }, 'ineligible', 'ineligible'],
    ['control absent', { control: [] }, 'ineligible', 'eligible'],
    ['control revoked', { control: [{ ...scopeGrant, allowed: false }] }, 'ineligible', 'eligible'],
    ['wrong control subject', { control: [{ ...scopeGrant, subject: adminIdentity }] }, 'ineligible', 'eligible'],
    ['wrong control operation', { control: [{ ...scopeGrant, operation: 'pause' }] }, 'ineligible', 'eligible'],
    ['human owner join absent', { humanControl: undefined }, 'ineligible', 'eligible'],
    ['wrong owner namespace', { humanControl: { ...f.humanControl, assistant: { ...scopeGrant.assistant,
      owner: { ...scopeGrant.assistant.owner, namespace: 'board-owner' } } } }, 'ineligible', 'eligible'],
    ['effective authority absent', { effective: undefined }, 'eligible', 'ineligible'],
    ['effective set excludes A', f.runtimeEvidence([f.b]), 'eligible', 'ineligible'],
    ['credential assessment absent', { credential: undefined }, 'eligible', 'ineligible'],
    ['raw user authority', { credential: { ...credential, boundary: 'raw-user' } }, 'eligible', 'ineligible'],
    ['raw project authority', { credential: { ...credential, boundary: 'raw-project' } }, 'eligible', 'ineligible'],
    ['manage authority', { credential: { ...credential, manage: true } }, 'eligible', 'ineligible'],
    ['wrong assessed principal', { credential: { ...credential, assistant: { ...credential.assistant,
      runtime: { ...credential.assistant.runtime, id: 'other-worker' } } } }, 'eligible', 'ineligible'],
    ['assessment covers only B', { credential: { ...credential, pairs: [f.b] } }, 'eligible', 'ineligible'],
  ];
  for (const [reason, patch, control, intake] of rows) {
    assert.equal(evaluateAssistantChange({ ...evidence, ...patch }, change, evaluationAt), control, reason);
    assert.equal(evaluateAssistantWork({ ...evidence, ...patch }, work, evaluationAt), intake, reason);
  }
});

test('[I7a.policy] [EV18.runtime-policy] [K.auth] KA02 - fresh successor passes before independent authority loss', async () => {
  const { auth, login } = fixture();
  const original = await login(undefined, { teamMember: true, role: 'admin', email: 'assistant-owner@example.test' });
  const authenticated = await auth.authenticate(original.token);
  assert.deepEqual(authenticated, { ...installation, identity });
  const f = assistantAuthPolicy(authenticated);
  const { evidence, change, work } = f;
  function decisions(variant: AssistantEvidence, control: string, intake: string, reason: string) {
    assert.equal(evaluateAssistantChange(variant, change, evaluationAt), control, reason);
    assert.equal(evaluateAssistantWork(variant, work, evaluationAt), intake, reason);
  }
  decisions(evidence, 'eligible', 'eligible', 'predecessor initially live');
  const successor = await auth.rotateSession(original.token);
  assert.ok(successor);
  const predecessor = await auth.authenticate(original.token);
  assert.equal(predecessor, undefined);
  decisions({ ...evidence, subject: predecessor }, 'ineligible', 'ineligible', 'rotated predecessor');
  const current = await auth.authenticate(successor.token);
  assert.deepEqual(current, authenticated);
  decisions({ ...evidence, subject: current }, 'eligible', 'eligible', 'fresh successor before loss');

  const audience = { ...evidence.config, spaces: evidence.config.spaces.map((space) =>
    space.id === f.a.spaceId ? { ...space, audience: [] } : space) };
  const rows: readonly [string, Partial<AssistantEvidence>, string, string][] = [
    ['team loss', { team: undefined }, 'ineligible', 'ineligible'],
    ['roster loss', { config: { ...evidence.config, roster: [] } }, 'ineligible', 'ineligible'],
    ['audience loss', { config: audience }, 'ineligible', 'ineligible'],
    ['Desk read loss', { rights: evidence.rights.filter((right) => right.spaceId !== f.a.spaceId) }, 'ineligible', 'ineligible'],
    ['repository target loss', { repositoryTargets: evidence.repositoryTargets.filter((grant) => grant.pair.spaceId !== f.a.spaceId) },
      'ineligible', 'ineligible'],
    ['scope control loss', { control: evidence.control.filter((grant) => grant.operation !== 'set-scope') }, 'ineligible', 'eligible'],
    ['task-owner intake loss', { intake: undefined }, 'eligible', 'ineligible'],
  ];
  for (const [reason, patch, control, intake] of rows) {
    const subject = await auth.authenticate(successor.token);
    assert.deepEqual(subject, current);
    decisions({ ...evidence, ...patch, subject }, control, intake, reason);
    if (reason === 'audience loss') for (const operation of ['pause', 'remove'] as const) {
      assert.equal(evaluateAssistantChange({ ...evidence, ...patch, subject }, { ...f.expected, operation }, evaluationAt), 'eligible');
    }
  }
  await auth.revokeSession(successor.token);
  const revoked = await auth.authenticate(successor.token);
  assert.equal(revoked, undefined);
  decisions({ ...evidence, subject: revoked }, 'ineligible', 'ineligible', 'revoked successor');
});
