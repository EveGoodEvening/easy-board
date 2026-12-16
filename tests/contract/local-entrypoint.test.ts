import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { channel as diagnosticsChannel } from 'node:diagnostics_channel';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { request, type Server } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setImmediate } from 'node:timers/promises';
import { promisify } from 'node:util';
import test from 'node:test';
import { board } from '@vercel/board';
import { local } from '@vercel/board/backend-local';
import { AuthStorageError, createAuth, type AuthenticatedIdentity, type AuthLifecycle, type LoginAttempt } from '../../src/server/auth.js';
import { DeskLocalBoard } from '../../src/server/desk-routes.js';
import { createLocalAuthLifecycle } from '../../src/server/local-auth.js';
import { startLocalDesk, type LocalDeskOptions } from '../../src/server/local-entrypoint.js';
import { createSelfSession } from '../../src/server/self-session.js';
import { sanitized, signInTls, startSignInIssuer, verify } from '../support/sign-in-issuer.js';

const installation = { tenantId: 'local-contract-team', installationId: 'local-contract-installation' };
const issuer = 'https://local-test.example';
const audience = 'local-contract-client';
const realm = { ...installation, issuer, audience };
const binding = { ...realm, boardId: 'local-contract-board', resource: 'local-contract-auth', incarnation: 1n };
const identity = { issuer, subject: 'member' };
const epoch = 1_800_000_000;
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwks = { keys: [{ ...rsa.publicKey.export({ format: 'jwk' }), kid: 'local-contract-key', alg: 'RS256', use: 'sig' }] };
const digest = (purpose: string, ...parts: string[]) => createHash('sha256')
  .update(JSON.stringify([purpose, installation.tenantId, installation.installationId, issuer, audience, ...parts])).digest('base64url');

function fixture() {
  let authTime = epoch, storeTime = epoch;
  let beforeIssue: (() => Promise<void>) | undefined;
  let longAttempt = false;
  const store = createLocalAuthLifecycle(binding, () => storeTime);
  const lifecycle: AuthLifecycle = {
    ...store.lifecycle,
    saveLogin(realm, key, record) {
      return store.lifecycle.saveLogin(realm, key, longAttempt ? { ...record, expiresAt: epoch + 28_801 } : record);
    },
    async issueSession(...args) {
      await beforeIssue?.();
      return store.lifecycle.issueSession(...args);
    },
  };
  const auth = createAuth({ installation, issuer, audience, jwks, now: () => authTime, lifecycle });
  async function begin(previous?: string) {
    const attempt = await auth.beginLogin(previous);
    assert.ok(attempt);
    return attempt;
  }
  function complete(attempt: LoginAttempt, claims: Record<string, unknown> = {}) {
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'local-contract-key' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ iss: issuer, sub: identity.subject, aud: audience,
      iat: authTime, exp: authTime + 3600, nonce: attempt.nonce, ...claims })).toString('base64url');
    const unsigned = `${header}.${payload}`;
    const jwt = `${unsigned}.${sign('RSA-SHA256', Buffer.from(unsigned), rsa.privateKey).toString('base64url')}`;
    return auth.completeLogin(attempt.browserSession, attempt.state, async () => jwt);
  }
  return {
    store, auth, begin, complete,
    setTime(value: number) { authTime = storeTime = value; },
    setStoreTime(value: number) { storeTime = value; },
    longAttempt() { longAttempt = true; },
    holdIssue() {
      const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
      beforeIssue = async () => { entered.resolve(); await release.promise; };
      return { entered: entered.promise, release() { beforeIssue = undefined; release.resolve(); } };
    },
    async login(previous?: string) {
      const result = await complete(await begin(previous));
      assert.ok(result);
      return result;
    },
  };
}

test('LE1 K.local: one-use issuance and rotation preserve exact owner and row identity', async () => {
  const f = fixture();
  const attempt = await f.begin();
  const loginKey = digest('login', attempt.browserSession, attempt.state);
  assert.equal((await f.store.lifecycle.saveLogin(realm, loginKey, {
    nonce: attempt.nonce, expiresAt: attempt.expiresAt + 60, previousSession: undefined,
  })).kind, 'rejected');
  const outcomes = await Promise.all([f.complete(attempt), f.complete(attempt)]);
  assert.equal(outcomes.filter(Boolean).length, 1);
  const issued = outcomes.find(result => result !== undefined)!;
  const key = digest('session', issued.token);
  const row = await f.store.lifecycle.readSession(realm, key);
  assert.ok(row);
  assert.equal((await f.store.lifecycle.readSession(realm, key))?.context, row.context);
  assert.equal(await f.store.lifecycle.readSession({ ...realm, audience: 'other' }, key), undefined);
  await f.store.lifecycle.revokeSession({ ...realm, tenantId: 'other' }, key);
  assert.ok(await f.auth.authenticate(issued.token));
  const other = createLocalAuthLifecycle(binding, () => epoch);
  assert.equal(other.inspectCurrentSession(row.context), undefined);
  for (const previous of [row.context, { ...row.context }]) {
    assert.equal((await other.lifecycle.issueSession(realm, 'foreign', { kind: 'rotation', previous })).kind, 'rejected');
  }
  assert.equal((await f.store.lifecycle.issueSession(realm, 'copied', { kind: 'rotation', previous: { ...row.context } })).kind, 'rejected');
  Object.assign(row.identity, { subject: 'substituted' });
  const rotations = await Promise.all([f.auth.rotateSession(issued.token), f.auth.rotateSession(issued.token)]);
  assert.equal(rotations.filter(Boolean).length, 1);
  const successor = rotations.find(result => result !== undefined)!;
  assert.equal(successor.expiresAt, issued.expiresAt);
  assert.deepEqual(await f.auth.authenticate(successor.token), { ...installation, identity });
  assert.equal(f.store.inspectCurrentSession(row.context), undefined);
  await f.auth.revokeSession(issued.token);
  assert.ok(await f.auth.authenticate(successor.token));
  await f.auth.revokeSession(successor.token);
  assert.equal(await f.auth.authenticate(successor.token), undefined);
});

test('LE2 K.local: a delayed atomic write checks trusted commit time against every applicable issuance deadline', async t => {
  const cases: { name: string; at: number; claims?: Record<string, unknown>; previous?: boolean; longAttempt?: boolean }[] = [
    { name: 'login attempt expiry', at: epoch + 600 },
    { name: 'ID token expiry', at: epoch + 1, claims: { exp: epoch + 1 } },
    { name: 'ID token issuance', at: epoch - 1, claims: { iat: epoch } },
    { name: 'ID token not-before', at: epoch - 1, claims: { iat: epoch - 1, nbf: epoch } },
    { name: 'predecessor expiry', at: epoch + 28_800, previous: true },
    { name: 'invalid commit clock NaN', at: NaN },
    { name: 'invalid commit clock Infinity', at: Infinity },
    { name: 'invalid commit clock -Infinity', at: -Infinity },
    { name: 'successor expiry', at: epoch + 28_800, longAttempt: true, claims: { exp: epoch + 28_801 } },
  ];
  for (const scenario of cases) await t.test(scenario.name, async () => {
    const f = fixture();
    const previous = scenario.previous ? await f.login() : undefined;
    if (previous) f.setTime(previous.expiresAt - 1);
    if (scenario.longAttempt) f.longAttempt();
    const attempt = await f.begin(previous?.token);
    const held = f.holdIssue();
    const pending = f.complete(attempt, scenario.claims);
    try {
      await Promise.race([held.entered, pending.then(() => assert.fail('Issuance did not reach its store boundary'))]);
      f.setStoreTime(scenario.at);
    } finally { held.release(); }
    assert.equal(await pending, undefined);
    f.setTime(epoch);
    assert.equal(await f.complete(attempt), undefined);
    if (previous) assert.equal(await f.auth.authenticate(previous.token), undefined, 'rewind cannot revive the expired predecessor');
  });
  for (const at of [epoch, epoch + 0.4999997615814209]) {
    const f = fixture();
    const held = f.holdIssue();
    const pending = f.complete(await f.begin(), { iat: epoch, nbf: epoch, exp: epoch + 0.5 });
    try { await held.entered; f.setStoreTime(at); } finally { held.release(); }
    assert.ok(await pending, 'Inclusive lower bound and strictly live fractional deadline must remain accepted');
  }
});

test('LE3 K.local: bound replacements serialize with key-only revocation in both orders', async t => {
  for (const transition of ['login', 'rotation'] as const) await t.test(transition, async () => {
    const f = fixture();
    const unrelated = await f.login(), previous = await f.login();
    const attempt = transition === 'login' ? await f.begin(previous.token) : undefined;
    const held = f.holdIssue();
    const pending = attempt ? f.complete(attempt) : f.auth.rotateSession(previous.token);
    try {
      await held.entered;
      await f.auth.revokeSession(previous.token);
    } finally { held.release(); }
    assert.equal(await pending, undefined);
    assert.ok(await f.auth.authenticate(unrelated.token));
    if (attempt) assert.equal(await f.complete(attempt), undefined);
    const original = await f.login();
    const successor = transition === 'login' ? await f.complete(await f.begin(original.token)) : await f.auth.rotateSession(original.token);
    assert.ok(successor);
    await f.auth.revokeSession(original.token);
    assert.ok(await f.auth.authenticate(successor.token));
    assert.equal(successor.expiresAt, original.expiresAt);
  });
});

test('LE4 K.local: restart invalidates old sessions attempts and owner handles while fresh login remains available', async () => {
  const original = fixture();
  const session = await original.login(), pending = await original.begin();
  const row = await original.store.lifecycle.readSession(realm, digest('session', session.token));
  assert.ok(row);
  original.store.close();
  await assert.rejects(original.auth.authenticate(session.token), (error: unknown) =>
    error instanceof AuthStorageError && error.kind === 'unavailable');
  const restarted = fixture();
  assert.equal(await restarted.auth.authenticate(session.token), undefined);
  assert.equal(await restarted.complete(pending), undefined);
  assert.equal((await restarted.store.lifecycle.issueSession(realm, 'old-context', { kind: 'rotation', previous: row.context })).kind, 'rejected');
  const fresh = await restarted.login();
  assert.ok(await restarted.auth.authenticate(fresh.token));
  const invalid = await restarted.begin();
  restarted.setStoreTime(NaN);
  assert.equal(await restarted.complete(invalid), undefined);
  restarted.setStoreTime(epoch);
  assert.equal(await restarted.complete(invalid), undefined);
});

test('LE7 K.local: saturation preserves live admission and reclaiming expired rows does not revive old sessions', async () => {
  const f = fixture();
  const signedIn = await f.login();
  f.setStoreTime(NaN);
  await assert.rejects(f.auth.beginLogin(signedIn.token),
    (err: unknown) => err instanceof AuthStorageError && err.kind === 'unavailable');
  f.setStoreTime(epoch);
  const pending = await f.begin();
  for (let i = 2; i < 1024; ++i) await f.begin();
  assert.equal(await f.auth.beginLogin(), undefined);
  assert.ok(await f.complete(pending));
  assert.ok(await f.auth.authenticate(signedIn.token));
  f.setTime(pending.expiresAt);
  const fresh = await f.begin();
  assert.equal(await f.complete(pending), undefined);
  assert.ok(await f.complete(fresh));
  f.setTime(signedIn.expiresAt);
  assert.equal(await f.auth.authenticate(signedIn.token), undefined);
  f.setTime(epoch);
  assert.equal(await f.auth.authenticate(signedIn.token), undefined);
  f.setTime(signedIn.expiresAt + 1);
  assert.ok(await f.login());
  f.store.close();
  // Fill the independent session pool while short-lived login records expire.
  let at = epoch;
  const owner = createLocalAuthLifecycle(binding, () => at);
  const db = owner.lifecycle;
  async function issue(key: string) {
    at++;
    const saved = await db.saveLogin(realm, key, { nonce: key, expiresAt: at + 1, previousSession: undefined });
    assert.equal(saved.kind, 'saved');
    const taken = await db.takeLogin(realm, key);
    assert(taken.kind === 'taken');
    return db.issueSession(realm, key, { kind: 'login', take: taken.context,
      session: { identity, expiresAt: epoch + 4000 }, tokenValidFrom: at, tokenExpiresAt: at + 1 });
  }
  for (let i = 0; i < 1024; i++) assert.equal((await issue(`row-${i}`)).kind, 'issued');
  assert.equal((await issue('full')).kind, 'rejected');
  const original = await db.readSession(realm, 'row-0');
  assert(original);
  assert.equal((await db.issueSession(realm, 'rotated', { kind: 'rotation', previous: original.context })).kind, 'issued');
  assert.equal(await db.readSession(realm, 'row-0'), undefined);
  assert(await db.readSession(realm, 'rotated'));
  await db.revokeSession(realm, 'row-1');
  assert.equal((await issue('released-slot')).kind, 'issued');
  assert(await db.readSession(realm, 'row-2'));
  owner.close();
});

test('LE5 K.local: consent, independent admission, self-session actions and drained disconnected reads', async t => sanitized(async () => {
  const cleanups: (() => void | Promise<void>)[] = [];
  t.after(async () => {
    for (const close of cleanups.reverse()) await close();
  });
  const tls = signInTls(close => cleanups.push(close));
  const provider = await startSignInIssuer(close => cleanups.push(close), tls);
  const dir = await mkdtemp(join(tmpdir(), 'desk-local-contract-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  const channel = 'local-entry';
  const text = 'Actual Board local entry request';
  let taskId = '';
  let observer: ReturnType<typeof board> | undefined;
  let project: string | undefined;
  const who = { issuer: provider.origin, subject: 'reader' };
  let eligible = true;
  let authenticate: ((token: string) => Promise<AuthenticatedIdentity | undefined>) | undefined;
  const now = () => Date.now() / 1000;
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let holdRead = false, readSettled = false, closeCalls = 0;
  const app = await startLocalDesk({ tls: tls.desk, async compose(origin) {
    const backend = local({ dir });
    const store = createLocalAuthLifecycle({ ...binding, issuer: provider.origin, audience: provider.clientId }, now);
    const keys: (() => Promise<void>)[] = [];
    async function close() {
      closeCalls++;
      const closedBeforeRead = holdRead && !readSettled;
      try { await Promise.all(keys.map(close => close())); }
      finally {
        try { store.close(); }
        finally { await backend.close(); }
      }
      verify(!closedBeforeRead, 'Application cleanup crossed the held read');
    }
    try {
      provider.register(origin, now);
      const lifecycle: AuthLifecycle = {
        ...store.lifecycle,
        async readSession(...args) {
          if (!holdRead) return store.lifecycle.readSession(...args);
          entered.resolve();
          await release.promise;
          try { return await store.lifecycle.readSession(...args); }
          finally { readSettled = true; }
        },
      };
      const login = provider.compose({ installation: store.binding, deskOrigin: origin, lifecycle, now },
        'exact', { mode: 'fixed' }, close => keys.push(close));
      authenticate = login.auth.authenticate;
      const sdk = board({ backend });
      observer = sdk.as('desk-readback');
      project = (await sdk.me()).actor;
      taskId = (await sdk.tasks.create(channel, { text, noSync: true })).task.id;
      const owner = new DeskLocalBoard(binding, sdk);
      const revision = owner.revise(new Map([[channel, {
        title: 'Local contract space', rights: { ...binding, spaceId: channel, actions: ['read', 'create', 'reply'] },
      }]]));
      owner.publish(owner.registerPolicy({ ...binding, roster: [{ identity: who, role: 'member' }],
        spaces: [{ id: channel, audience: [who], approvers: [] }] }, revision));
      return {
        routes: { auth: login.auth, signIn: login.signIn, selfSession: createSelfSession({ auth: login.auth, origin, now }),
          commands: { origin, source: sdk, auth: login.auth },
          board: owner, currentAuthority: () => owner.activePublication(),
          isCurrentTeamMember: person => eligible && person.issuer === who.issuer && person.subject === who.subject },
        close,
      };
    } catch (error) {
      await close();
      throw error;
    }
  } });
  cleanups.push(() => app.close());
  const publicEntry = await provider.wire(new URL('/entry', app.origin));
  verify(publicEntry.status === 200 && publicEntry.body.includes('/login/start'), 'Local entry did not expose genuine sign-in');
  const invalidHost = await provider.wire(new URL('/entry', app.origin), { headers: ['Host', 'foreign.invalid'] });
  verify(invalidHost.status === 400 && !invalidHost.body.includes('/login/start'), 'Ambiguous Host reached the Desk handler');
  async function consent(decision: 'approve' | 'decline') {
    const start = await provider.wire(new URL('/login/start', app.origin), { method: 'POST',
      headers: ['Origin', app.origin, 'Content-Length', '0'] });
    verify(start.status === 303 && start.location && start.cookies.length === 1, 'Local sign-in start failed');
    const pending = start.cookies[0]!.split(';')[0]!;
    const page = await provider.wire(new URL(start.location));
    verify(page.status === 200 && !page.location && page.body.includes('decision') && page.cookies.length === 1,
      'Independent issuer did not require consent');
    const body = `decision=${decision}`;
    const choice = await provider.wire(new URL(provider.decisionPath, provider.origin), { method: 'POST', body,
      headers: ['Origin', provider.origin, 'Cookie', page.cookies[0]!.split(';')[0]!,
        'Content-Type', 'application/x-www-form-urlencoded', 'Content-Length', String(body.length)] });
    verify(choice.status === 303 && choice.location, 'Issuer did not return its registered callback');
    return provider.wire(new URL(choice.location), { headers: ['Cookie', pending] });
  }
  const callback = await consent('approve');
  verify(callback.status === 303 && callback.location === '/entry' && callback.cookies.length === 2,
    'Ordinary local callback did not issue a session and redirect to entry');
  const cookie = callback.cookies[0]!.split(';')[0]!;
  const token = cookie.slice(cookie.indexOf('=') + 1);
  const spacePath = `/spaces/${channel}`;
  const detailPath = `${spacePath}/requests/${taskId}`;
  const read = (path: string, credential: string) => provider.wire(new URL(path, app.origin), { headers: ['Cookie', credential] });
  async function checkRoutes(credential: string, admitted: boolean) {
    const entry = await read('/entry', credential);
    const space = await read(spacePath, credential);
    verify(admitted ? entry.status === 303 && entry.location === spacePath :
      entry.status === 200 && !entry.location && entry.body.includes('/login/start') && !entry.body.includes(channel),
    'Entry returned the wrong result for a session credential');
    verify(admitted ? space.status === 200 && space.body.includes(text) : space.status === 404 && !space.body.includes(text),
      'Space returned the wrong result for a session credential');
  }
  await checkRoutes(cookie, true);
  const detail = await read(detailPath, cookie);
  verify(detail.status === 200 && detail.body.includes(text), 'Registered local Board content was not readable');

  const path = `${spacePath}/requests`;
  const home = await read('/', cookie);
  const createForm = /<form id="desk-create"[^>]*data-csrf="([A-Za-z0-9_-]+)"[^>]*>([\s\S]*?)<\/form>/u.exec(home.body);
  const createContext = /^([a-f0-9]{64})"/u.exec(createForm?.[2]?.split(`data-path="${path}" data-context="`)[1] ?? '')?.[1];
  verify(home.status === 200 && createForm?.[1] && createContext, 'Local Home did not grant create for the approved space');
  async function post(target: string, csrf: string, context: string, intent: { text: string; noSync: boolean; needs?: string[] },
    submissionId?: string) {
    const body = JSON.stringify({ version: 1, phase: submissionId ? 'send' : 'prepare', flight: randomUUID().replaceAll('-', ''),
      context, ...(submissionId && { submissionId }), ...intent });
    return provider.wire(new URL(target, app.origin), { method: 'POST', body, headers: ['Cookie', cookie, 'Origin', app.origin,
      'X-Desk-CSRF', csrf, 'Content-Type', 'application/json', 'Content-Length', String(Buffer.byteLength(body))] });
  }
  async function send(target: string, csrf: string, context: string, intent: Parameters<typeof post>[3]) {
    const prepared = await post(target, csrf, context, intent);
    verify(prepared.status === 200, 'Local command could not prepare');
    const first = JSON.parse(prepared.body) as { submissionId?: string; result?: { kind: string } };
    verify(first.result?.kind === 'prepared' && typeof first.submissionId === 'string' && first.submissionId,
      'Local command did not receive an original attempt');
    const receipt = await post(target, csrf, context, intent, first.submissionId);
    verify(receipt.status === 200, 'Local send did not return a receipt');
    const end = JSON.parse(receipt.body) as { submissionId?: string; result?: { kind: string; id: string } };
    verify(end.submissionId === first.submissionId && end.result?.kind === 'confirmed' && /^[1-9]\d*$/u.test(end.result.id),
      'Local command did not confirm its original attempt');
    return end.result.id;
  }
  const rootText = 'Created through the configured HTTPS Desk', noteText = 'Replied through the same signed-in Desk';
  const rootId = await send(path, createForm[1], createContext, { text: rootText, noSync: true, needs: [] });
  const created = await read(`${path}/${rootId}`, cookie);
  const replyForm = /<form id="desk-reply"[^>]+data-path="([^"]+)" data-context="([a-f0-9]{64})" data-csrf="([A-Za-z0-9_-]+)"/u.exec(created.body);
  verify(created.status === 200 && created.body.includes(rootText) && replyForm?.[1] === `${path}/${rootId}/replies` &&
    replyForm[2] && replyForm[3], 'New request did not grant its own reply form');
  const replyId = await send(replyForm[1], replyForm[3], replyForm[2], { text: noteText, noSync: true });
  verify(observer, 'Independent local Board reader unavailable');
  const { message, replies } = await observer.thread(rootId);
  verify(project && (await observer.me()).actor !== project, 'Readback must use a handle other than the Desk writer');
  verify(message.id === rootId && message.channel === channel && message.text === rootText && message.by.actor === project &&
    replies.length === 1 && replies[0]?.id === replyId && replies[0].re === rootId && replies[0].text === noteText &&
    replies[0].by.actor === project, 'Independent Board read did not confirm exactly the project-authored request and reply');
  const fresh = await read(`${path}/${rootId}`, cookie);
  verify(fresh.status === 200 && fresh.body.includes(noteText), 'Fresh signed-in detail omitted the saved reply');
  eligible = false;
  verify(authenticate && await authenticate(token), 'Eligibility denial incorrectly revoked or replaced the login');
  const denied = await provider.wire(new URL('/entry', app.origin), { headers: ['Cookie', cookie] });
  verify(denied.status === 403 && !denied.body.includes(text) && !denied.body.includes(channel), 'Independent eligibility did not deny entry');
  const hidden = await provider.wire(new URL(detailPath, app.origin), { headers: ['Cookie', cookie] });
  verify(hidden.status === 404 && !hidden.body.includes(text), 'Deep link bypassed independent eligibility');
  const refused = await post(replyForm[1], replyForm[3], replyForm[2], { text: 'Not admitted', noSync: true });
  verify(refused.status === 404 && (await observer.thread(rootId)).replies.length === 1, 'Withdrawn eligibility did not block the original session');
  eligible = true;

  async function sessionAction(action: 'rotate' | 'sign-out', credential: string) {
    const path = `/account/session/${action}`;
    const page = await read('/account/session', credential);
    const form = page.body.split(`action="${path}"`)[1]?.split('</form>')[0];
    const csrf = form?.match(/name="csrf" value="([A-Za-z0-9_-]{43})"/u)?.[1];
    verify(page.status === 200 && csrf, 'Self-session form unavailable');
    const body = `csrf=${csrf}&confirm=yes`;
    return provider.wire(new URL(path, app.origin), { method: 'POST', body,
      headers: ['Origin', app.origin, 'Cookie', credential, 'Content-Type', 'application/x-www-form-urlencoded',
        'Content-Length', String(body.length)] });
  }
  const rotation = await sessionAction('rotate', cookie);
  verify(rotation.status === 303 && rotation.location === '/account/session' && rotation.cookies.length === 1,
    'Self-session rotation did not issue a successor');
  const next = rotation.cookies[0]!.split(';')[0]!;
  verify(next.startsWith('__Host-desk-session=') && next !== cookie, 'Self-session rotation reused the original credential');
  await checkRoutes(cookie, false);
  await checkRoutes(next, true);
  const signOut = await sessionAction('sign-out', next);
  verify(signOut.status === 303 && signOut.location === '/entry' &&
    signOut.cookies.some(value => value.startsWith('__Host-desk-session=;') && value.includes('Max-Age=0')),
  'Self-session sign-out did not clear the successor cookie');
  await checkRoutes(next, false);
  const declined = await consent('decline');
  verify(declined.status === 200 && !declined.cookies.some(value => value.startsWith('__Host-desk-session=')),
    'Provider refusal issued a Desk session');
  verify(provider.tokens.accepted === 1 && provider.decisions.approve === 1 && provider.decisions.decline === 1,
    'Real consent and one-use exchange were not exercised');

  // Client-side close does not prove that the listener no longer owns the socket.
  // Observe the real server's close event before releasing the auth operation.
  const diagnostic = diagnosticsChannel('http.server.request.start');
  let listener: Server | undefined;
  const observe = (message: unknown) => {
    const { request, server } = message as { request: IncomingMessage; server: Server };
    if (request.url === spacePath) listener = server;
  };
  diagnostic.subscribe(observe);
  holdRead = true;
  const client = request(new URL(spacePath, app.origin), {
    ca: tls.ca, headers: { Cookie: next }, agent: false, signal: AbortSignal.timeout(10_000),
  });
  const failed = Promise.withResolvers<never>();
  client.once('error', () => failed.reject(new Error('Held request disconnected before reaching auth')));
  client.end();
  try {
    await Promise.race([entered.promise, failed.promise]);
    verify(listener, 'Did not observe the held request on the real HTTPS listener');
    const listenerClosed = once(listener, 'close', { signal: AbortSignal.timeout(5000) });
    const closing = app.close();
    verify(app.close() === closing, 'Repeated shutdown did not join the same close');
    client.destroy();
    await listenerClosed;
    await setImmediate(); // Flush shutdown continuations triggered by the server close event.
    verify(closeCalls === 0 && !readSettled, 'Application closed when only the socket, not the owned read, had settled');
    release.resolve();
    await closing;
    verify(Number(closeCalls) === 1 && readSettled, 'Close did not join the held read and dispose the application once');
  } finally {
    release.resolve();
    client.destroy();
    diagnostic.unsubscribe(observe);
  }
}));

test('LE6 K.local: incomplete or public-bind configuration fails closed and the CLI requires an explicit module', async () => {
  for (const input of [undefined, {}, { host: '0.0.0.0' }, { port: -1 }, { port: 65536 }]) {
    await assert.rejects(startLocalDesk(input as LocalDeskOptions), /Invalid local Desk configuration/u);
  }
  const run = promisify(execFile);
  const entry = fileURLToPath(new URL('../../src/server/local-start.js', import.meta.url));
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, LANG: 'C.UTF-8' };
  const help = await run(process.execPath, [entry, '--help'], { env, timeout: 5000 });
  assert.match(help.stdout, /--config/u);
  await assert.rejects(run(process.execPath, [entry], { env, timeout: 5000 }), (error: unknown) =>
    !!error && typeof error === 'object' && 'code' in error && error.code === 2);
  await assert.rejects(run(process.execPath, [entry, '--config', '/nonexistent/desk-local-config.mjs'], { env, timeout: 5000 }),
    (error: unknown) => !!error && typeof error === 'object' && 'code' in error && error.code === 1);
});

test('LE8 K.local: wrong browser origins fail startup and an early stop joins composition and cleanup', async t => sanitized(async () => {
  const cleanups: (() => void | Promise<void>)[] = [];
  t.after(async () => { for (const close of cleanups.reverse()) await close(); });
  const provider = await startSignInIssuer(close => cleanups.push(close));
  const now = () => Date.now() / 1000;
  const wrongOrigin = 'https://127.0.0.1:1';
  for (const fault of ['sign-in', 'self-session', 'interrupted'] as const) {
    const stop = new AbortController();
    const composing = Promise.withResolvers<void>(), returnApp = Promise.withResolvers<void>();
    const disposing = Promise.withResolvers<void>(), finishDispose = Promise.withResolvers<void>();
    let disposals = 0, startupSettled = false;
    const starting = startLocalDesk({ tls: provider.desk, async compose(origin) {
      const backend = local({ memory: true });
      const store = createLocalAuthLifecycle({ ...binding, issuer: provider.origin, audience: provider.clientId }, now);
      async function close() {
        disposals++;
        disposing.resolve();
        if (fault === 'interrupted') await finishDispose.promise;
        try { store.close(); }
        finally { await backend.close(); }
      }
      try {
        const login = provider.compose({ installation: store.binding, lifecycle: store.lifecycle, now,
          deskOrigin: fault === 'sign-in' ? wrongOrigin : origin });
        const owner = new DeskLocalBoard(binding, board({ backend }));
        owner.publish(owner.registerPolicy({ ...binding, roster: [], spaces: [] }, owner.revise(new Map())));
        composing.resolve();
        if (fault === 'interrupted') await returnApp.promise;
        return {
          routes: {
            auth: login.auth, signIn: login.signIn,
            selfSession: createSelfSession({ auth: login.auth, origin: fault === 'self-session' ? wrongOrigin : origin, now }),
            board: owner, currentAuthority: () => owner.activePublication(), isCurrentTeamMember: () => false,
          },
          close,
        };
      } catch (error) {
        await close();
        throw error;
      }
    } }, stop.signal).finally(() => { startupSettled = true; });
    const outcome = starting.then(app => ({ app }), (error: unknown) => ({ error }));
    try {
      if (fault === 'interrupted') {
        await Promise.race([composing.promise, disposing.promise.then(() => verify(false, 'Construction failed before its barrier')),
          outcome.then(() => verify(false, 'Startup settled before its composition barrier'))]);
        stop.abort();
        returnApp.resolve();
        await Promise.race([disposing.promise, outcome.then(() => verify(false, 'Startup settled before cleanup'))]);
        stop.abort();
        verify(disposals === 1 && !startupSettled, 'Repeated stop restarted or bypassed cleanup');
      }
    } finally {
      returnApp.resolve();
      finishDispose.resolve();
      const result = await outcome;
      if ('app' in result) {
        await result.app.close();
        verify(false, 'Refused local Desk startup reported success');
      }
      verify('error' in result && (fault === 'interrupted' ? result.error === stop.signal.reason :
        result.error instanceof Error && result.error.message.includes(
          `${fault === 'sign-in' ? 'browser sign-in' : fault} does not match listener origin`)), 'Unexpected startup failure');
    }
    verify(disposals === 1, 'Refused startup did not dispose the returned application once');
  }
}));
