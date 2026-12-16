import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import type { IncomingHttpHeaders, RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import { createAuth } from '../../src/server/auth.js';
import { deskSessionCookie } from '../../src/server/browser-sign-in.js';
import { bindSelfSession, createSelfSession } from '../../src/server/self-session.js';
import { mapAuthLifecycle, type LifecycleHooks } from '../support/auth-lifecycle.js';

const account = '/account/session';
const rotate = `${account}/rotate`;
const signOut = `${account}/sign-out`;
const installation = { tenantId: 'team', installationId: 'installation' };
const issuer = 'https://desk-fixture.invalid';
const audience = 'desk-fixture';
const binding = { ...installation, issuer, audience, boardId: 'board', resource: 'self-session', incarnation: 1n };
const now = () => 1_800_000_000;
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwks = { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'fixture', alg: 'RS256', use: 'sig' }] };
const attrs = '; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=';
const cookie = (token: string) => `${deskSessionCookie}=${token}`;
const bodyFor = (csrf: string) => `csrf=${csrf}&confirm=yes`;

async function fixture(t: TestContext, hooks: LifecycleHooks = {}) {
  const store = mapAuthLifecycle(binding, now, hooks);
  const options = { installation, issuer, audience, now, jwks, lifecycle: store.lifecycle };
  const auth = createAuth(options);
  async function login() {
    const attempt = await auth.beginLogin();
    assert(attempt);
    const head = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'fixture' })).toString('base64url');
    const claims = Buffer.from(JSON.stringify({ iss: issuer, aud: audience, sub: 'fixture-subject', nonce: attempt.nonce,
      iat: now(), exp: now() + 3600 })).toString('base64url');
    const payload = `${head}.${claims}`;
    const jwt = `${payload}.${sign('RSA-SHA256', Buffer.from(payload), privateKey).toString('base64url')}`;
    const session = await auth.completeLogin(attempt.browserSession, attempt.state, async () => jwt);
    assert(session);
    return session.token;
  }
  const original = await login();
  const sibling = await login();
  let handler: RequestListener | undefined;
  const server = createServer((req, res) => {
    if (handler) void handler(req, res);
    else res.writeHead(404).end();
  });
  t.after(() => {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    server.close((err) => err ? reject(err) : resolve());
    return promise;
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const target = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  const mount = () => {
    const registration = createSelfSession({ auth, origin: target.origin, now });
    handler = bindSelfSession(registration, auth);
    return registration;
  };
  const registration = mount();
  function wire(path: string, token?: string, body?: string, init: {
    method?: string; host?: string; origins?: string[]; cookies?: string[]; type?: string;
  } = {}) {
    const headers = ['Host', init.host ?? target.host];
    for (const value of init.cookies ?? (token ? [cookie(token)] : [])) headers.push('Cookie', value);
    if (body !== undefined) {
      for (const origin of init.origins ?? [target.origin]) headers.push('Origin', origin);
      headers.push('Content-Type', init.type ?? 'application/x-www-form-urlencoded', 'Content-Length', String(Buffer.byteLength(body)));
    }
    const { promise, resolve, reject } = Promise.withResolvers<{ status: number | undefined; headers: IncomingHttpHeaders; body: string }>();
    const req = request(target, { path, method: init.method ?? (body === undefined ? 'GET' : 'POST'), headers }, (res) => {
      let text = '';
      res.setEncoding('utf8').on('data', (chunk: string) => { text += chunk; }).once('error', reject).once('end', () => {
        resolve({ status: res.statusCode, headers: res.headers, body: text });
      });
    });
    req.once('error', reject).end(body);
    return promise;
  }
  async function forms(token = original) {
    const res = await wire(account, token);
    assert.equal(res.status, 200);
    assert.equal(res.headers['cache-control'], 'private, no-store');
    const csp = res.headers['content-security-policy'];
    assert(typeof csp === 'string');
    assert.match(csp, /form-action 'self'$/u);
    assert(res.body.includes('href="/entry"'));
    assert(!res.body.includes(token) && !res.body.includes('fixture-subject') && !res.headers['set-cookie']);
    const values = [...res.body.matchAll(/<form method="post" action="([^"]+)"[^>]*>[\s\S]*?name="csrf" value="([\w-]{43})"/gu)];
    const signOutCsrf = values.find((value) => value[1] === signOut)?.[2];
    const rotateCsrf = values.find((value) => value[1] === rotate)?.[2];
    assert(signOutCsrf && rotateCsrf && signOutCsrf !== rotateCsrf);
    return { signOutCsrf, rotateCsrf };
  }
  return { original, sibling, registration, options, origin: target.origin, mount, wire, forms };
}

test('rotate invalidates only the original credential; sign-out revokes the successor before clearing it', async (t) => {
  const f = await fixture(t);
  const first = await f.forms();
  const changed = await f.wire(rotate, f.original, bodyFor(first.rotateCsrf));
  assert.equal(changed.status, 303);
  assert.equal(changed.headers.location, account);
  const set = changed.headers['set-cookie'];
  assert.equal(set?.length, 1);
  const next = /^__Host-desk-session=([\w-]{43});/u.exec(set?.[0] ?? '')?.[1];
  assert(next && next !== f.original && next !== f.sibling);
  assert(set![0]!.startsWith(cookie(next) + attrs));
  assert(Number(set![0]!.slice((cookie(next) + attrs).length)) > 0);
  assert.equal(changed.body, '');
  assert.equal((await f.wire(account, f.original)).status, 404);
  assert.equal((await f.wire(signOut, f.original, bodyFor(first.signOutCsrf))).status, 404);
  const nextForms = await f.forms(next);
  const done = await f.wire(signOut, next, bodyFor(nextForms.signOutCsrf));
  assert.equal(done.status, 303);
  assert.equal(done.headers.location, '/entry');
  assert.deepEqual(done.headers['set-cookie'], [cookie('') + attrs + '0']);
  assert.equal(done.body, '');
  assert.equal((await f.wire(account, next)).status, 404);
  await f.forms(f.sibling);
});

test('only a literal, same-origin, fully confirmed action for the original registration can write', async (t) => {
  let writes = 0;
  const f = await fixture(t, { before(operation) { if (operation === 'issue' || operation === 'revoke') writes++; } });
  const before = writes;
  const { signOutCsrf, rotateCsrf } = await f.forms();
  assert.throws(() => bindSelfSession(f.registration, createAuth(f.options)), /Unbound Desk self-session/u);
  const confirmed = bodyFor(rotateCsrf);
  const denied = await Promise.all([
    f.wire(account), f.wire(account, f.original, undefined, { host: 'other.invalid' }),
    f.wire(rotate, f.sibling, confirmed), f.wire(rotate, f.original, bodyFor(signOutCsrf)),
    f.wire(rotate, f.original, confirmed, { host: 'other.invalid' }),
    f.wire(rotate, f.original, confirmed, { origins: [] }),
    f.wire(rotate, f.original, confirmed, { origins: ['https://other.invalid'] }),
    f.wire(rotate, f.original, confirmed, { origins: [f.origin, f.origin] }),
    f.wire(rotate, f.original, confirmed, { cookies: [cookie(f.original), cookie(f.sibling)] }),
    f.wire(rotate, f.original, confirmed, { cookies: [`${cookie(f.original)}; ${cookie(f.original)}`] }),
    f.wire(rotate, f.original, `csrf=${rotateCsrf}`), f.wire(rotate, f.original, `csrf=${rotateCsrf}&confirm=no`),
    f.wire(rotate, f.original, `${confirmed}&confirm=yes`), f.wire(rotate, f.original, `${confirmed}&session=other`),
    f.wire(rotate, f.original, `${confirmed}${'x'.repeat(128)}`),
    f.wire(rotate, f.original, confirmed, { type: 'text/plain' }),
    f.wire(`${rotate}?`, f.original, confirmed), f.wire(`${rotate}/`, f.original, confirmed),
  ]);
  const method = await f.wire(signOut, f.original);
  assert.equal(method.status, 405);
  assert.equal(method.headers.allow, 'POST');
  f.mount();
  denied.push(await f.wire(rotate, f.original, confirmed));
  for (const res of denied) {
    assert.equal(res.status, 404);
    assert(!res.headers['set-cookie'] && !res.headers.location && !res.body.includes('<form'));
  }
  assert.equal(writes, before);
  await f.forms();
  await f.forms(f.sibling);
});

test('indeterminate lifecycle results neither set nor clear a cookie and never retry', async (t) => {
  for (const { path, operation } of [{ path: rotate, operation: 'issue' }, { path: signOut, operation: 'revoke' }]) {
    let fault = false;
    let attempts = 0;
    const f = await fixture(t, { after(name) {
      if (fault && name === operation) {
        attempts++;
        throw new Error('private lifecycle failure');
      }
    } });
    const { signOutCsrf, rotateCsrf } = await f.forms();
    fault = true;
    const result = await f.wire(path, f.original, bodyFor(path === rotate ? rotateCsrf : signOutCsrf));
    assert.equal(result.status, 503);
    assert(!result.headers['set-cookie'] && !result.headers.location && !result.headers['retry-after']);
    assert(!result.body.includes('<form') && !result.body.includes('private lifecycle failure'));
    assert(result.body.includes('href="/entry"'));
    assert.equal(attempts, 1);
    assert.equal((await f.wire(account, f.original)).status, 404);
    await f.forms(f.sibling);
  }
});

test('an unavailable session lookup issues neither an action nor a cookie', async t => {
  let unavailable = false, writes = 0;
  const f = await fixture(t, { before(name) {
    if (name === 'read' && unavailable) throw new Error('private lookup details');
    if (name === 'issue' || name === 'revoke') writes++;
  } });
  const { signOutCsrf, rotateCsrf } = await f.forms();
  const before = writes;
  unavailable = true;
  for (const [path, body] of [[account, undefined], [rotate, bodyFor(rotateCsrf)], [signOut, bodyFor(signOutCsrf)]] as const) {
    const res = await f.wire(path, f.original, body);
    assert.equal(res.status, 503);
    assert(!res.headers['set-cookie'] && !res.headers.location && !res.body.includes('private lookup details'));
  }
  assert.equal(writes, before);
  unavailable = false;
  await f.forms();
  await f.forms(f.sibling);
});

test('superseding the active registration fences both reads and withholds an in-flight successor', async (t) => {
  for (const phase of ['mutation-read', 'rotation-read', 'issue'] as const) {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let hold = false;
    let reads = 0;
    let issues = 0;
    const f = await fixture(t, {
      before(operation) { if (operation === 'issue') issues++; },
      async after(operation) {
        if (!hold) return;
        const shouldPause = phase === 'issue' ? operation === 'issue' :
          operation === 'read' && ++reads === (phase === 'mutation-read' ? 1 : 2);
        if (!shouldPause) return;
        hold = false;
        entered.resolve();
        await release.promise;
      },
    });
    const { rotateCsrf } = await f.forms();
    const before = issues;
    hold = true;
    const pending = f.wire(rotate, f.original, bodyFor(rotateCsrf));
    try {
      const paused = await Promise.race([entered.promise.then(() => true), pending.then(() => false)]);
      assert(paused, `rotation did not reach ${phase}`);
      f.mount();
    } finally { release.resolve(); }
    const res = await pending;
    const committed = phase === 'issue';
    assert.equal(issues, before + Number(committed));
    assert.equal(res.status, committed ? 503 : 404);
    assert(!res.headers['set-cookie'] && !res.headers.location);
    assert.equal((await f.wire(account, f.original)).status, committed ? 404 : 200);
    await f.forms(f.sibling);
  }
});
