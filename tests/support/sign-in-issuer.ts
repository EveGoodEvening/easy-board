import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer, request } from 'node:https';
import type { AddressInfo, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Duplex } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import type { AuthLifecycle, AuthStoreBinding } from '../../src/server/auth.js';
import { composeBrowserSignIn, createVercelBrowserSignIn } from '../../src/server/browser-sign-in.js';
import { createFixedSigningKeySource, type SigningKeySnapshot } from '../../src/server/signing-keys.js';

export const accessSentinel = 'fixture-access-token-private';
export const refreshSentinel = 'fixture-refresh-token-private';
export const errorSentinel = 'fixture-provider-error-private';
const jwksPath = '/.well-known/jwks';
const keySink = '/fixture/key-redirect-sink';
const keySentinel = 'fixture-jwks-private-material';
const headerSentinel = 'fixture-token-selected-material';
const proof = /^[A-Za-z0-9_-]{43}$/u;
const pkce = (verifier: string) => createHash('sha256').update(verifier, 'ascii').digest('base64url');
const encode = (json: object) => Buffer.from(JSON.stringify(json)).toString('base64url');

type Fault = 'nonce' | 'audience' | 'signature' | 'status' | 'malformed' | 'missing' | 'redirect' | 'overflow' |
  'timeout' | 'disconnect' | 'fixture-failure';
type KeyFault = 'status' | 'redirect' | 'not-modified' | 'partial' | 'utf8' | 'json' | 'shape' | 'selector' | 'private' |
  'modulus' | 'duplicate' | 'entries' | 'headers' | 'chunked' | 'compressed' | 'disconnect' | 'timeout' | 'upgrade';
export type SignInTrust = 'exact' | 'untrusted' | 'wrong-host';
type Binding = {
  deskOrigin: string; installation: Omit<AuthStoreBinding, 'issuer' | 'audience'>; now: () => number; lifecycle: AuthLifecycle;
};
export type SignInKeyOptions = { mode: 'fixed'; trust?: SignInTrust };
type RegisterClose = (close: () => void | Promise<void>) => void;
type Code = { nonce: string; challenge: string; subject: string; expiresAt: number };
type Consent = { state: string; nonce: string; challenge: string; subject: string; expiresAt: number };
const issuerCookie = '__Host-fixture-consent';
const decisionPath = '/oauth/decision';
const redirectSinkPath = '/fixture/token-redirect-sink';

// These can emit request data before promise rejection or hook sanitization can run.
const debugEnvironment = /^(?:DEBUG(?:_.*)?|PWDEBUG.*|PW_TEST_.*|PLAYWRIGHT_(?:DEBUG|TRACE).*|NODE_DEBUG(?:_NATIVE)?|NODE_OPTIONS|SSLKEYLOGFILE|CHROME_LOG_FILE|CHROMIUM_LOG_FILE)$/iu;

export function requireQuietSignIn() {
  verify(!Object.entries(process.env).some(([name, value]) => value && debugEnvironment.test(name)),
    'Sign-in fixture requires a clean debug environment');
}

class SignInCheckError extends Error {}

export function verify(condition: unknown, label: string): asserts condition {
  if (!condition) throw new SignInCheckError(label);
}
export async function sanitized(run: () => Promise<void>, label = 'Unexpected sign-in test failure') {
  try { await run(); }
  catch (error) {
    // Only explicit fixture checks may report a failure label. Transport/browser/library errors can contain credentials.
    if (error instanceof SignInCheckError) throw error;
    throw new Error(label);
  }
}

function issueCertificate(directory: string, name: string, san: string, caPath: string, caKey: string) {
  const keyPath = join(directory, `${name}.key`);
  const certPath = join(directory, `${name}.crt`);
  // x509 reads only extensions we put on the CSR; each leaf is constrained to its loopback site.
  const csr = execFileSync('openssl', ['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-subj', `/CN=${name}`,
    '-addext', `subjectAltName=${san}`, '-addext', 'basicConstraints=critical,CA:FALSE',
    '-addext', 'extendedKeyUsage=serverAuth', '-keyout', keyPath], { stdio: ['ignore', 'pipe', 'ignore'] });
  execFileSync('openssl', ['x509', '-req', '-days', '2', '-CA', caPath, '-CAkey', caKey, '-CAcreateserial',
    '-copy_extensions', 'copy', '-out', certPath], { input: csr, stdio: ['pipe', 'ignore', 'ignore'] });
  return { key: readFileSync(keyPath), cert: readFileSync(certPath, 'utf8') };
}

function consentPage() {
  return `<!doctype html><title>Local sign-in fixture</title><h1>Local sign-in fixture</h1>` +
    `<form method="post" action="${decisionPath}"><button name="decision" value="approve">Approve</button> ` +
    `<button name="decision" value="decline">Decline</button></form>`;
}

function send(res: ServerResponse, status: number, type: string, body: string | Buffer = '') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  res.end(body);
}

async function formBody(req: IncomingMessage) {
  let form = '';
  req.setEncoding('utf8');
  for await (const part of req) {
    form += String(part);
    if (form.length > 16_384) {
      req.destroy();
      return;
    }
  }
  return form;
}

async function activeResponse(res: ServerResponse, activity: { chunks: number; closed: boolean }, body = '{}', duration = 8500) {
  const done = once(res, 'close');
  res.writeHead(200, { 'Content-Type': 'application/json' });
  const write = () => {
    res.write(' ');
    activity.chunks++;
  };
  write();
  // Frequent bytes keep an idle timer alive. Finish after the allowed total
  // deadline window so a late deadline or idle-only timer cannot pass.
  const interval = setInterval(write, 250);
  const finish = setTimeout(() => res.end(body), duration);
  try {
    await done;
    activity.closed = !res.writableFinished;
  } finally {
    clearInterval(interval);
    clearTimeout(finish);
  }
}

export function signInTls(onClose: (close: () => void) => void) {
  requireQuietSignIn();
  const directory = mkdtempSync(join(tmpdir(), 'desk-si-tls-'));
  onClose(() => {
    try { rmSync(directory, { force: true, recursive: true }); }
    catch { throw new SignInCheckError('Fixture TLS teardown failed'); }
  });
  const caPath = join(directory, 'fixture-ca.crt');
  const caKey = join(directory, 'fixture-ca.key');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=Desk SI fixture CA',
    '-addext', 'basicConstraints=critical,CA:TRUE,pathlen:0', '-addext', 'keyUsage=critical,keyCertSign,cRLSign',
    '-keyout', caKey, '-out', caPath], { stdio: 'ignore' });
  const ca = readFileSync(caPath, 'utf8');
  const desk = issueCertificate(directory, 'desk', 'IP:127.0.0.1', caPath, caKey);
  const issuer = issueCertificate(directory, 'issuer', 'DNS:localhost', caPath, caKey);
  let installed = false;
  return {
    desk, issuer, ca,
    browserEnv() {
      if (!installed) {
        const db = join(directory, '.pki', 'nssdb');
        mkdirSync(db, { recursive: true });
        execFileSync('certutil', ['-N', '--empty-password', '-d', `sql:${db}`], { stdio: 'ignore' });
        execFileSync('certutil', ['-A', '-d', `sql:${db}`, '-n', 'Desk SI fixture CA', '-t', 'C,,', '-i', caPath], { stdio: 'ignore' });
        installed = true;
      }
      return { ...process.env, HOME: directory, XDG_CONFIG_HOME: directory, XDG_DATA_HOME: join(directory, '.local', 'share') };
    },
  };
}

export async function startSignInIssuer(onClose: RegisterClose, tls = signInTls(onClose)) {
  requireQuietSignIn();
  const { desk, issuer: issuerCert, ca } = tls;
  const makeKey = (kid: string) => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    return { privateKey, jwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' } };
  };
  const signing = { old: makeKey('fixture-sign-in-old'), new: makeKey('fixture-sign-in-new') };
  const jwks = { keys: [signing.old.jwk] };
  let signer: keyof typeof signing = 'old';
  let published: readonly (keyof typeof signing | 'encryption')[] = ['old'];
  let keyFault: KeyFault | undefined;
  let header: Record<string, unknown> | undefined;
  let malformedEncoding = false;
  let tokenLifetime = 3600;
  let sourceOffset = 0;
  const keys = { requests: 0, pending: 0, clean: 0, redirectSink: 0, closed: 0 };
  const keyActivity = { chunks: 0, closed: false };
  const keyActivityEnd = Promise.withResolvers<void>();
  let keyDelay: { entered: () => void; wait: Promise<void>; closed: (early: boolean) => void } | undefined;
  let observeJoin: ((read: Promise<SigningKeySnapshot>) => void) | undefined;
  const clientId = 'desk-browser-fixture';
  const clientSecret = randomBytes(32).toString('base64url');
  const sealingKey = randomBytes(32);
  const codes = new Map<string, Code>();
  const consent = new Map<string, Consent>();
  const challenges = new Set<string>();
  let mostRecentChallenge: string | undefined;
  let sentIdToken: string | undefined;
  let receivedVerifier: string | undefined;
  const approvals = { requests: 0, nativeGet: 0, noReferer: 0, noCookie: 0, noDeskCookie: 0 };
  const decisions = { approve: 0, decline: 0, native: 0, redirects: 0 };
  const tokens = { requests: 0, accepted: 0, rejected: 0, redirectSink: 0 };
  const activity = { chunks: 0, closed: false };
  const activityEnd = Promise.withResolvers<void>();
  let callback: string | undefined;
  let now = () => Math.floor(Date.now() / 1000);
  let subject = 'reader';
  let fault: Fault | undefined;
  let delay: { entered: () => void; wait: Promise<void> } | undefined;
  let badPKCE = false;
  const jobs = new Set<Promise<void>>();
  const holds = new Set<() => void>();
  const connections = new Set<Duplex>();
  const clients = new Map<Socket, Promise<void>>();
  let failed = false;
  let readStreamDestroyed = false;
  let closing = false;
  const server = createServer(issuerCert, (req, res) => {
    const job = serve(req, res).catch(() => {
      failed = true;
      res.destroy();
    });
    jobs.add(job);
    void job.then(() => jobs.delete(job));
  });
  server.on('connection', (socket) => {
    connections.add(socket);
    socket.once('close', () => connections.delete(socket));
  });
  onClose(() => sanitized(async () => {
    closing = true;
    try {
      if (server.listening) {
        const { promise, resolve, reject } = Promise.withResolvers<void>();
        server.close((error) => error ? reject(error) : resolve());
        for (const socket of connections) socket.destroy();
        await promise;
      }
    } finally {
      for (const release of holds) release();
      for (const socket of clients.keys()) socket.destroy();
      await Promise.all(clients.values());
      await Promise.all(jobs);
    }
    verify(!failed, 'Unexpected fixture issuer failure');
  }, 'Fixture issuer teardown failed'));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `https://localhost:${(server.address() as AddressInfo).port}`;
  const authorize = origin + '/oauth/authorize';
  const token = origin + '/login/oauth/token';
  const keyURL = origin + jwksPath;

  async function serveKeys(req: IncomingMessage, res: ServerResponse) {
    keys.requests++;
    keys.pending++;
    const closed = once(res, 'close').then(() => {
      keys.pending--;
      if (!res.writableFinished) keys.closed++;
    });
    const held = keyDelay;
    keyDelay = undefined;
    const fault = keyFault;
    const selected = published.map((name) => name === 'encryption' ? { ...signing.old.jwk, use: 'enc' } : signing[name].jwk);
    void closed.then(() => held?.closed(!res.writableFinished));
    const body = await formBody(req);
    if (body === '' && req.headers.host === new URL(origin).host && req.headers['cache-control'] === 'no-cache' &&
        !!req.headers.accept && Object.keys(req.headers).every((name) => ['host', 'connection', 'cache-control', 'accept'].includes(name))) {
      keys.clean++;
    }
    if (held) {
      held.entered();
      await Promise.race([closed, held.wait]);
    }
    if (closing || res.destroyed) return;
    const matching = signing.old.jwk;
    const badCandidate = { ...signing.new.jwk };
    const json = (value: unknown) => send(res, 200, 'application/json', JSON.stringify(value));
    switch (fault) {
      case 'status': return send(res, 429, 'text/plain', keySentinel);
      case 'redirect': res.writeHead(302, { Location: origin + keySink }); res.end(); return;
      case 'not-modified': return send(res, 304, 'application/json');
      case 'partial': return send(res, 206, 'application/json', JSON.stringify({ keys: selected }));
      case 'upgrade':
        res.writeHead(101, { Connection: 'Upgrade', Upgrade: 'fixture-jwks' });
        res.flushHeaders();
        await closed;
        return;
      case 'utf8': return send(res, 200, 'application/json', Buffer.concat([
        Buffer.from(`{"keys":${JSON.stringify(selected)},"note":"`), Buffer.from([0xff]), Buffer.from('"}'),
      ]));
      case 'json': return send(res, 200, 'application/json', `{${keySentinel}`);
      case 'shape': return json({ keys: { ...matching } });
      case 'selector': return json({ keys: [matching, { ...badCandidate, use: 7 }] });
      case 'private': return json({ keys: [matching, { ...badCandidate, d: keySentinel }] });
      case 'modulus': return json({ keys: [matching, { ...badCandidate, n: Buffer.alloc(1025, 255).toString('base64url') }] });
      case 'duplicate': return json({ keys: [matching, { ...badCandidate, kid: matching.kid }] });
      case 'entries': return json({ keys: [matching, ...Array.from({ length: 32 }, () => ({ kty: 'EC' }))] });
      case 'headers':
        res.setHeader('X-Fixture-Fault', 'x'.repeat(16 * 1024));
        return json({ keys: selected });
      case 'chunked':
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.write(' '.repeat(32 * 1024));
        res.write(' '.repeat(32 * 1024));
        res.end(JSON.stringify({ keys: selected }));
        return;
      case 'compressed':
        res.setHeader('Content-Encoding', 'gzip');
        return json({ keys: selected });
      case 'disconnect':
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.write('{"keys":');
        res.destroy();
        return;
      case 'timeout':
        try { await activeResponse(res, keyActivity, JSON.stringify({ keys: selected }), 6500); }
        finally { keyActivityEnd.resolve(); }
        return;
      default: return json({ keys: selected });
    }
  }

  function hold() {
    const wait = Promise.withResolvers<void>();
    const entered = Promise.withResolvers<void>();
    const release = () => { holds.delete(release); wait.resolve(); };
    holds.add(release);
    return { entered: entered.promise, release, control: { wait: wait.promise, entered: entered.resolve } };
  }

  function trackedWire(url: URL, options?: WireOptions) {
    return wire(url, ca, options, (socket) => {
      const { promise, resolve } = Promise.withResolvers<void>();
      socket.once('close', () => { clients.delete(socket); resolve(); });
      clients.set(socket, promise);
      if (closing) socket.destroy();
    });
  }

  async function serve(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', origin);
    if (req.method === 'GET' && req.url === jwksPath) return serveKeys(req, res);
    if (url.pathname === keySink) {
      keys.redirectSink++;
      return send(res, 404, 'text/plain');
    }
    if (url.pathname === '/oauth/authorize') {
      approvals.requests++;
      if (req.method === 'GET') approvals.nativeGet++;
      if (req.headers.referer === undefined) approvals.noReferer++;
      if (req.headers.cookie === undefined) approvals.noCookie++;
      if (!req.headers.cookie?.includes('__Host-desk-')) approvals.noDeskCookie++;
      const q = url.searchParams;
      const state = q.get('state');
      const nonce = q.get('nonce');
      const challenge = q.get('code_challenge');
      if (!callback || req.method !== 'GET' || !state || !nonce || !challenge ||
          ![state, nonce, challenge].every((v) => proof.test(v)) || new Set([state, nonce, challenge]).size !== 3 ||
          q.size !== 8 || q.get('client_id') !== clientId || q.get('redirect_uri') !== callback ||
          q.get('response_type') !== 'code' || q.get('scope') !== 'openid' || q.get('code_challenge_method') !== 'S256') {
        return send(res, 400, 'text/plain');
      }
      const ticket = randomBytes(32).toString('base64url');
      consent.set(ticket, { state, nonce, challenge, subject, expiresAt: Date.now() + 600_000 });
      challenges.add(challenge);
      mostRecentChallenge = challenge;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        'Referrer-Policy': 'same-origin',
        'Content-Security-Policy': `default-src 'none'; form-action 'self' ${new URL(callback).origin}`,
        'Set-Cookie': `${issuerCookie}=${ticket}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=600` });
      res.end(consentPage());
      return;
    }
    if (url.pathname === redirectSinkPath) {
      tokens.redirectSink++;
      return send(res, 404, 'text/plain');
    }
    if (url.pathname === decisionPath && !url.search && req.method === 'POST') {
      const ticket = new RegExp(`^${issuerCookie}=([A-Za-z0-9_-]{43})$`, 'u').exec(req.headers.cookie ?? '')?.[1];
      const row = ticket && consent.get(ticket);
      if (!callback || !row || Date.now() >= row.expiresAt || req.headersDistinct.origin?.length !== 1 ||
          req.headersDistinct.origin[0] !== origin || req.headers['content-type'] !== 'application/x-www-form-urlencoded') {
        return send(res, 400, 'text/plain');
      }
      const form = await formBody(req);
      if (!form) return send(res, 400, 'text/plain');
      const decision = new URLSearchParams(form);
      const selected = decision.get('decision');
      if (decision.size !== 1 || (selected !== 'approve' && selected !== 'decline') || !consent.delete(ticket!)) {
        return send(res, 400, 'text/plain');
      }
      decisions[selected]++;
      if (req.headers['sec-fetch-user'] === '?1' && req.headers['sec-fetch-mode'] === 'navigate' &&
          req.headers['sec-fetch-site'] === 'same-origin') decisions.native++;
      const query = new URLSearchParams({ state: row.state, iss: origin });
      if (selected === 'approve') {
        const code = randomBytes(32).toString('base64url') + ':+opaque/fixture';
        codes.set(code, { nonce: row.nonce, challenge: badPKCE ? pkce(randomBytes(32).toString('base64url')) : row.challenge,
          subject: row.subject, expiresAt: Date.now() + 600_000 });
        query.set('code', code);
      } else {
        query.set('error', 'access_denied');
        query.set('error_description', errorSentinel);
      }
      res.writeHead(303, { Location: `${callback}?${query}`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
        'Set-Cookie': `${issuerCookie}=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0` });
      res.end();
      decisions.redirects++;
      return;
    }
    if (url.href !== token || req.method !== 'POST') return send(res, 404, 'text/plain');
    tokens.requests++;
    const form = await formBody(req);
    if (form === undefined) return;
    const q = new URLSearchParams(form);
    const code = q.get('code');
    const row = code && codes.get(code);
    const verifier = q.get('code_verifier');
    receivedVerifier = verifier ?? undefined;
    sentIdToken = undefined;
    if (req.headers['content-type'] !== 'application/x-www-form-urlencoded' || req.headers.cookie || req.headers.referer || q.size !== 6 ||
        q.get('grant_type') !== 'authorization_code' || q.get('client_id') !== clientId || q.get('client_secret') !== clientSecret ||
        q.get('redirect_uri') !== callback || !code || !row || Date.now() >= row.expiresAt || !verifier || !proof.test(verifier) ||
        verifier === row.nonce || pkce(verifier) !== row.challenge) {
      tokens.rejected++;
      return send(res, 400, 'text/plain');
    }
    codes.delete(code);
    tokens.accepted++;
    const at = now();
    const selected = fault;
    const key = signing[signer];
    const tokenHeader = { alg: 'RS256', kid: key.jwk.kid, ...header };
    const encodeFault = malformedEncoding;
    const expiresAt = at + tokenLifetime;
    const held = delay;
    if (held) {
      delay = undefined;
      held.entered();
      await held.wait;
    }
    if (closing) return;
    verify(!res.destroyed, 'Unexpected issuer response interruption');
    switch (selected) {
      case 'status': return send(res, 401, 'text/plain', errorSentinel);
      case 'malformed': return send(res, 200, 'application/json', `{${errorSentinel}`);
      case 'missing': return send(res, 200, 'application/json', JSON.stringify({ access_token: accessSentinel }));
      case 'redirect': res.writeHead(302, { Location: origin + redirectSinkPath }); res.end(); return;
      case 'overflow': return send(res, 200, 'application/json', JSON.stringify({ id_token: 'x'.repeat(32 * 1024) }));
      case 'timeout':
        try { await activeResponse(res, activity); }
        finally { activityEnd.resolve(); }
        return;
      case 'disconnect': res.destroy(); return;
      case 'fixture-failure':
        await setImmediate();
        readStreamDestroyed = req.destroyed;
        throw new Error(errorSentinel);
    }
    const payload = `${encode(tokenHeader)}${encodeFault ? '=' : ''}.${encode({ iss: origin, sub: row.subject, iat: at, exp: expiresAt,
      nonce: selected === 'nonce' ? randomBytes(32).toString('base64url') : row.nonce,
      aud: selected === 'audience' ? 'unregistered-client' : clientId })}`;
    const signature = selected === 'signature' ? randomBytes(256) : sign('RSA-SHA256', Buffer.from(payload), key.privateKey);
    sentIdToken = `${payload}.${signature.toString('base64url')}`;
    return send(res, 200, 'application/json', JSON.stringify({ id_token: sentIdToken,
      access_token: accessSentinel, refresh_token: refreshSentinel }));
  }

  return {
    approvals, decisions, tokens, activity, desk, origin, authorize, clientId, decisionPath,
    activityEnd: activityEnd.promise,
    keys, keyActivity, keyActivityEnd: keyActivityEnd.promise,
    selectSigner(next: keyof typeof signing) { signer = next; },
    publishKeys(...next: (typeof published)[number][]) { published = next; },
    selectKeyFault(next?: KeyFault) { keyFault = next; },
    selectTokenHeader(name?: string) {
      header = name === 'alg' ? { alg: 'HS256' } : name === 'kid' ? { kid: 'fixture-unknown' } :
        name === 'jku' || name === 'x5u' ? { [name]: origin + keySink } :
        name === 'jwk' ? { jwk: signing.new.jwk } : name === 'x5c' || name === 'crit' ? { [name]: [headerSentinel] } :
        name === 'b64' ? { b64: false } : undefined;
    },
    useMalformedEncoding(next: boolean) { malformedEncoding = next; },
    setTokenLifetime(seconds: number) { tokenLifetime = seconds; },
    advanceKeyTime(milliseconds: number) { sourceOffset += milliseconds; },
    holdKeys() {
      const { control, entered, release } = hold();
      const closed = Promise.withResolvers<boolean>();
      keyDelay = { ...control, closed: closed.resolve };
      return { entered, release, closed: closed.promise };
    },
    waitForKeyJoin() {
      const joined = Promise.withResolvers<boolean>();
      let first: Promise<SigningKeySnapshot> | undefined;
      observeJoin = (read) => {
        if (!first) { first = read; return; }
        observeJoin = undefined;
        joined.resolve(first === read);
        first = undefined;
      };
      return { joined: joined.promise, cancel() { observeJoin = undefined; first = undefined; } };
    },
    authorizationEvidence: () => ({
      codes: codes.size, challenges: challenges.size, s256: mostRecentChallenge !== undefined && proof.test(mostRecentChallenge),
    }),
    selectSubject(next: string) { subject = next; },
    selectFault(next?: Fault) { fault = next; },
    rejectPKCE(next: boolean) { badPKCE = next; },
    holdExchange() {
      const { control, entered, release } = hold();
      delay = control;
      return { entered, release };
    },
    register(deskOrigin: string, clock: () => number) {
      verify(callback === undefined, 'Fixture client already registered');
      callback = deskOrigin + '/login/callback';
      now = clock;
    },
    compose(binding: Binding, trust: SignInTrust = 'exact', keys?: SignInKeyOptions,
      own?: (close: () => Promise<void>) => void) {
      const endpoint = trust === 'wrong-host' ? token.replace('localhost', '127.0.0.1') : token;
      const provider = { issuer: origin, authorize, token: endpoint, ...(trust !== 'untrusted' && { ca }) };
      const registration = { ...binding, clientId, clientSecret, sealingKey };
      if (!keys) return { ...composeBrowserSignIn({ ...registration, jwks }, provider), closeKeys: undefined };
      verify(own, 'Fixed fixture source has no owner');
      const url = keys.trust === 'wrong-host' ? keyURL.replace('localhost', '127.0.0.1') : keyURL;
      const source = createFixedSigningKeySource({ issuer: origin, url, ...(keys.trust !== 'untrusted' && { ca }),
        monotonicNow: () => performance.now() + sourceOffset });
      const closeKeys = () => source.close();
      own(closeKeys);
      const keySource = { issuer: source.issuer, read() {
        const pending = source.read();
        observeJoin?.(pending);
        return pending;
      } };
      return { ...composeBrowserSignIn({ ...registration, keySource }, provider), closeKeys };
    },
    async assertKeyRegistration(binding: Binding, productionBinding: Binding) {
      const registration = { ...binding, clientId, clientSecret, sealingKey };
      const provider = { issuer: origin, authorize, token, ca };
      let reads = 0;
      const read = (): never => { reads++; throw new Error('Unexpected construction read'); };
      for (const input of [
        { ...registration, jwks, keySource: { issuer: origin, read } },
        { ...registration, keySource: { issuer: keyURL, read } },
      ]) {
        let rejected = false;
        try { composeBrowserSignIn(input as Parameters<typeof composeBrowserSignIn>[0], provider); }
        catch { rejected = true; }
        verify(rejected && reads === 0, 'Inconsistent key registration was accepted or read during construction');
      }
      const production = createVercelBrowserSignIn({ ...productionBinding, clientId, clientSecret, sealingKey });
      try {
        verify(typeof production.close === 'function' && !('close' in production.auth) && !('close' in production.signIn),
          'Production key-source ownership escaped its composition');
      } finally { await Promise.all([production.close(), production.close()]); }
    },
    wire(url: URL, options?: WireOptions) {
      verify(url.origin === origin || (callback && url.origin === new URL(callback).origin), 'Fixture request escaped loopback');
      return trackedWire(url, options);
    },
    deskTarget(path: string, options?: Omit<WireOptions, 'path'>) {
      verify(callback, 'Fixture Desk has not been registered');
      return trackedWire(new URL(callback), { ...options, path });
    },
    safe(values: readonly string[], transient: readonly string[] = []) {
      return ![clientSecret, accessSentinel, refreshSentinel, errorSentinel, keySentinel, headerSentinel, sentIdToken, receivedVerifier, ...transient]
        .some((sentinel) => sentinel && values.some((value) => value.includes(sentinel) || value.includes(encodeURIComponent(sentinel))));
    },
    exchangeEvidence: () => ({
      verifier: !!receivedVerifier && proof.test(receivedVerifier), idToken: !!sentIdToken,
      readStreamDestroyed,
    }),
  };
}

export type SignInIssuer = Awaited<ReturnType<typeof startSignInIssuer>>;
type WireOptions = { method?: string; headers?: string[]; body?: string; path?: string };
export interface Wire {
  status: number; location: string | undefined; cookies: string[]; body: string;
  rawHeaders: string[];
  rawTrailers: string[];
  cache: string | undefined; referrer: string | undefined; csp: string | undefined; allow: string | undefined; nosniff: string | undefined;
}

export function wire(url: URL, ca: string | undefined, { method = 'GET', headers = [], body, path }: WireOptions = {},
  observeSocket?: (socket: Socket) => void) {
  const { promise, resolve, reject } = Promise.withResolvers<Wire>();
  const fail = () => reject(new SignInCheckError('Fixture HTTPS request failed'));
  const req = request(url, { ca, rejectUnauthorized: true, method, headers: ['Host', url.host, ...headers], agent: false,
    ...(path !== undefined && { path }),
    signal: AbortSignal.timeout(10_000) }, (res) => {
    const chunks: Buffer[] = [];
    res.on('data', (chunk: Buffer) => chunks.push(chunk));
    res.on('error', fail);
    function header(key: string) {
      const value = res.headers[key];
      return typeof value === 'string' ? value : undefined;
    }
    res.on('end', () => resolve({ status: res.statusCode ?? 0, location: header('location'),
      rawHeaders: res.rawHeaders, cookies: res.headers['set-cookie'] ?? [], body: Buffer.concat(chunks).toString('utf8'), cache: header('cache-control'),
      rawTrailers: res.rawTrailers,
      referrer: header('referrer-policy'), csp: header('content-security-policy'), allow: header('allow'),
      nosniff: header('x-content-type-options') }));
  });
  req.on('error', fail);
  if (observeSocket) req.once('socket', observeSocket);
  void promise.catch(() => { /* A held test can fail before it awaits its request. */ });
  req.end(body);
  return promise;
}
