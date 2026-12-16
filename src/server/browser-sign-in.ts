import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { request } from 'node:https';
import { createAuth, type AuthStoreBinding } from './auth.js';
import { deskHtmlHeaders, document, signInStatusPage, statusPage } from './desk-html.js';
import { createFixedSigningKeySource, type SigningKeyInput } from './signing-keys.js';

export const deskSessionCookie = '__Host-desk-session';
const pendingCookie = '__Host-desk-login';
const cookieAttributes = 'Secure; HttpOnly; SameSite=Lax; Path=/';
const callbackPath = '/login/callback';
const secret = /^[A-Za-z0-9_-]{43}$/u;
const utf8 = new TextDecoder('utf-8', { fatal: true });

export function namedCookie(field: string | undefined, name: string) {
  const prefix = `${name}=`;
  let value: string | undefined;
  for (const pair of field?.split(';') ?? []) {
    const candidate = pair.trim();
    if (!candidate.startsWith(prefix)) continue;
    if (value !== undefined) return { ambiguous: true } as const;
    value = candidate.slice(prefix.length);
  }
  return { ambiguous: false, value } as const;
}

function requestCookies(req: IncomingMessage) {
  const fields = req.headersDistinct.cookie;
  if (fields && fields.length !== 1) return undefined;
  const pending = namedCookie(fields?.[0], pendingCookie);
  if (pending.ambiguous) return undefined;
  return { pending: pending.value, session: namedCookie(fields?.[0], deskSessionCookie) };
}

type Pending = { browserSession: string; state: string; verifier: string; expiresAt: number };

function base64(part: string) {
  const bytes = Buffer.from(part, 'base64url');
  if (bytes.toString('base64url') !== part) throw new Error('Invalid login envelope');
  return bytes;
}

function sealer(key: Buffer, aad: Buffer) {
  return {
    seal({ browserSession, state, verifier, expiresAt }: Pending) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(aad);
      const body = Buffer.concat([cipher.update(JSON.stringify([browserSession, state, verifier, expiresAt]), 'utf8'), cipher.final()]);
      return [iv, body, cipher.getAuthTag()].map((part) => part.toString('base64url')).join('.');
    },
    open(value: string | undefined): Pending | undefined {
      if (!value || value.length > 512) return undefined;
      const parts = value.split('.');
      if (parts.length !== 3) return undefined;
      const [iv, body, tag] = parts;
      if (iv?.length !== 16 || tag?.length !== 22 || !body) return undefined;
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, base64(iv), { authTagLength: 16 })
          .setAAD(aad).setAuthTag(base64(tag));
        const payload: unknown = JSON.parse(utf8.decode(Buffer.concat([decipher.update(base64(body)), decipher.final()])));
        if (!Array.isArray(payload) || payload.length !== 4) return undefined;
        const [browserSession, state, verifier, expiresAt] = payload as unknown[];
        if (typeof browserSession === 'string' && secret.test(browserSession) && typeof state === 'string' && secret.test(state) &&
            typeof verifier === 'string' && secret.test(verifier) && typeof expiresAt === 'number' && Number.isFinite(expiresAt)) {
          return { browserSession, state, verifier, expiresAt };
        }
      } catch { /* Invalid envelopes carry no authority. */ }
      return undefined;
    },
  };
}

const recognized = { state: true, iss: true, code: true, error: true, error_description: true, error_uri: true };
type CallbackAction = { code: string } | { error: string };
function callbackQuery(query: string, issuer: string) {
  if (Buffer.byteLength(query) > 8192) return undefined;
  const seen = new Set<string>();
  let state: string | undefined;
  let code: string | undefined;
  let error: string | undefined;
  let iss: string | undefined;
  let malformed = false;
  for (const pair of query.split('&')) {
    const eq = pair.indexOf('=');
    let name: string | undefined;
    try {
      name = decodeURIComponent((eq < 0 ? pair : pair.slice(0, eq)).replaceAll('+', ' '));
      const value = decodeURIComponent((eq < 0 ? '' : pair.slice(eq + 1)).replaceAll('+', ' '));
      if (!Object.hasOwn(recognized, name)) continue;
      if (seen.has(name)) {
        if (name === 'state') return undefined;
        malformed = true;
      }
      seen.add(name);
      if (name === 'state') state = value;
      else if (name === 'iss') iss = value;
      else if (name === 'code') code = value;
      else if (name === 'error') error = value;
    } catch {
      if (name === 'state') return undefined;
      // No exchange on malformed input. Continue only to identify a unique cookie to clear.
      malformed = true;
    }
  }
  if (!state) return undefined;
  let action: CallbackAction | undefined;
  if (!malformed && iss === issuer) {
    if (code && error === undefined && Buffer.byteLength(code) <= 4096) action = { code };
    if (error && code === undefined) action = { error };
  }
  return { state, action };
}

function exchangeToken(url: URL, ca: string | undefined, data: URLSearchParams): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const failure = () => reject(new Error('Login exchange unavailable'));
  const body = data.toString();
  const req = request(url, {
    method: 'POST', agent: false, ca, rejectUnauthorized: true, signal: AbortSignal.timeout(5000),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) },
  }, (res) => {
    res.on('error', failure);
    if (res.statusCode === undefined || res.statusCode < 200 || res.statusCode >= 300) {
      res.destroy();
      failure();
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    res.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 32 * 1024) {
        res.destroy();
        failure();
      } else chunks.push(chunk);
    });
    res.on('end', () => {
      try {
        const value: unknown = JSON.parse(utf8.decode(Buffer.concat(chunks, size)));
        if (value && typeof value === 'object' && !Array.isArray(value) && 'id_token' in value && typeof value.id_token === 'string') {
          resolve(value.id_token);
          return;
        }
      } catch { /* Never expose the response body or parsing details. */ }
      failure();
    });
  });
  req.on('error', failure);
  req.end(body);
  return promise;
}

function redirect(res: ServerResponse, location: string, ...cookies: string[]) {
  res.writeHead(303, { ...deskHtmlHeaders, Location: location, 'Set-Cookie': cookies });
  res.end();
}

const clearPending = `${pendingCookie}=; ${cookieAttributes}; Max-Age=0`;
function terminal(res: ServerResponse, status: 200 | 400 | 503, clear = false) {
  const { csp, html } = document(signInStatusPage(status));
  res.writeHead(status, { ...deskHtmlHeaders, 'Content-Security-Policy': csp, ...(clear && { 'Set-Cookie': clearPending }) });
  res.end(html);
}

function method(res: ServerResponse, allow: 'GET' | 'POST') {
  const { csp, html } = document(statusPage('method'));
  res.writeHead(405, { ...deskHtmlHeaders, 'Content-Security-Policy': csp, Allow: allow });
  res.end(html);
}

function httpsUrl(value: string): URL {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.href !== value || url.username || url.password || url.search || url.hash) {
    throw new Error('Invalid trusted sign-in URL');
  }
  return url;
}

type Auth = ReturnType<typeof createAuth>;
type BoardScope = Pick<AuthStoreBinding, 'tenantId' | 'installationId' | 'boardId'>;
const lifecycleMethods = ['saveLogin', 'takeLogin', 'readSession', 'issueSession', 'revokeSession'] as const;
type Registration = Pick<Parameters<typeof createAuth>[0], 'now' | 'lifecycle'> & Readonly<{
  installation: Pick<AuthStoreBinding, 'tenantId' | 'installationId' | 'boardId' | 'resource' | 'incarnation'>;
  deskOrigin: string;
  clientId: string;
  clientSecret: string;
  sealingKey: Uint8Array;
}>;
type Provider = Readonly<{ issuer: string; authorize: string; token: string; ca?: string }>;

declare const brand: unique symbol;
export type BrowserSignIn = { readonly [brand]: true };
const registrations = new WeakMap<BrowserSignIn, Readonly<{
  auth: Auth; scope: BoardScope; deskOrigin: string; authorizeOrigin: string;
  start(req: IncomingMessage, res: ServerResponse): Promise<void> | void;
  callback(req: IncomingMessage, res: ServerResponse, query: string): Promise<void> | void;
}>>();

export function assertBrowserSignInOrigin(signIn: BrowserSignIn, auth: object, origin: string) {
  const registration = registrations.get(signIn);
  if (!registration || registration.auth !== auth || registration.deskOrigin !== origin) {
    throw new Error('Local Desk browser sign-in does not match listener origin and auth');
  }
}

export function bindBrowserSignIn(signIn: BrowserSignIn, auth: object, board: BoardScope) {
  const registration = registrations.get(signIn);
  if (!registration || registration.auth !== auth || registration.scope.tenantId !== board.tenantId ||
      registration.scope.installationId !== board.installationId || registration.scope.boardId !== board.boardId) {
    throw new Error('Unbound Desk browser sign-in');
  }
  return registration;
}

export function createVercelBrowserSignIn(registration: Registration & { readonly jwks?: never; readonly keySource?: never }) {
  const fields = ['installation', 'deskOrigin', 'clientId', 'clientSecret', 'sealingKey', 'now', 'lifecycle'];
  if (Object.keys(registration).some(name => !fields.includes(name))) throw new Error('Invalid Vercel sign-in configuration');
  const issuer = 'https://vercel.com';
  const keySource = createFixedSigningKeySource({ issuer, url: 'https://vercel.com/.well-known/jwks' });
  const app = composeBrowserSignIn({ ...registration, keySource }, {
    issuer, authorize: 'https://vercel.com/oauth/authorize', token: 'https://api.vercel.com/login/oauth/token',
  });
  return Object.freeze({ ...app, close: keySource.close });
}

/** Server-only protocol composition. Test-only provider selection is owned by tests/support. */
export function composeBrowserSignIn({ installation, deskOrigin, clientId, clientSecret, sealingKey, now, lifecycle, ...keys }: Registration & SigningKeyInput,
  { issuer, authorize, token, ca }: Provider) {
  const { tenantId, installationId, boardId, resource, incarnation } = installation;
  const actual = lifecycle?.binding;
  if (!actual || !lifecycleMethods.every((method) => typeof lifecycle[method] === 'function') ||
      ![tenantId, installationId, boardId, resource, clientId, clientSecret].every((part) => typeof part === 'string' && part.trim()) ||
      typeof incarnation !== 'bigint' || incarnation < 1n || !(sealingKey instanceof Uint8Array) || sealingKey.length !== 32 ||
      actual.tenantId !== tenantId || actual.installationId !== installationId || actual.boardId !== boardId ||
      actual.resource !== resource || actual.incarnation !== incarnation || actual.issuer !== issuer || actual.audience !== clientId ||
      typeof now !== 'function') throw new Error('Invalid trusted sign-in binding');
  if (httpsUrl(`${deskOrigin}/`).origin !== deskOrigin || httpsUrl(`${issuer}/`).origin !== issuer) {
    throw new Error('Invalid trusted sign-in origin');
  }
  const authorization = httpsUrl(authorize);
  const endpoint = httpsUrl(token);
  if (authorization.origin !== issuer) throw new Error('Invalid trusted authorization origin');
  const callback = deskOrigin + callbackPath;
  const pending = sealer(Buffer.from(sealingKey), Buffer.from(JSON.stringify([
    'desk-browser-sign-in:v1', tenantId, installationId, boardId, resource, incarnation.toString(), issuer, clientId, deskOrigin, callback,
  ])));
  const auth = Object.freeze(createAuth({ ...keys, installation: { tenantId, installationId }, issuer, audience: clientId, now, lifecycle }));
  const signIn = Object.freeze({}) as BrowserSignIn;
  async function spend({ browserSession, state }: Pending) {
    let taken = false;
    await auth.completeLogin(browserSession, state, async () => { taken = true; return undefined; });
    return taken;
  }
  const live = (deadline: number) => {
    const time = now();
    return Number.isFinite(time) && deadline > time;
  };
  function cookie(name: string, value: string, deadline: number) {
    const time = now();
    const maxAge = Math.floor(deadline - time);
    if (!Number.isFinite(time) || !Number.isFinite(deadline) || maxAge < 1) throw new Error('Expired login credential');
    return `${name}=${value}; ${cookieAttributes}; Max-Age=${maxAge}`;
  }
  registrations.set(signIn, Object.freeze({
    auth, scope: Object.freeze({ tenantId, installationId, boardId }), deskOrigin, authorizeOrigin: authorization.origin,
    async start(req: IncomingMessage, res: ServerResponse) {
      if (req.method !== 'POST') return method(res, 'POST');
      const origin = req.headersDistinct.origin;
      const cookies = requestCookies(req);
      if (origin?.length !== 1 || origin[0] !== deskOrigin || !cookies || cookies.session.ambiguous ||
          req.headers['transfer-encoding'] !== undefined ||
          (req.headers['content-length'] !== undefined && req.headers['content-length'] !== '0')) return terminal(res, 400);
      try {
        const predecessor = pending.open(cookies.pending);
        if (predecessor) await spend(predecessor);
        const attempt = await auth.beginLogin(cookies.session.value);
        if (!attempt) return terminal(res, 503);
        const { browserSession, state, nonce, expiresAt } = attempt;
        const verifier = randomBytes(32).toString('base64url');
        const target = new URL(authorization);
        target.search = new URLSearchParams({ client_id: clientId, redirect_uri: callback, response_type: 'code', scope: 'openid', state, nonce,
          code_challenge: createHash('sha256').update(verifier, 'ascii').digest('base64url'), code_challenge_method: 'S256' }).toString();
        redirect(res, target.href, cookie(pendingCookie, pending.seal({ browserSession, state, verifier, expiresAt }), expiresAt));
      } catch { terminal(res, 503); }
    },
    async callback(req: IncomingMessage, res: ServerResponse, query: string) {
      if (req.method !== 'GET') return method(res, 'GET');
      const params = callbackQuery(query, issuer);
      const cookies = requestCookies(req);
      const attempt = pending.open(cookies?.pending);
      if (!cookies || !params || !attempt || params.state !== attempt.state) return terminal(res, 400);
      const { action } = params;
      if (cookies.session.ambiguous || !action) return terminal(res, 400, true);
      try {
        const active = live(attempt.expiresAt);
        if ('error' in action || !active) {
          const taken = await spend(attempt);
          return terminal(res, taken && active && 'error' in action && action.error === 'access_denied' ? 200 : 400, true);
        }
        const result = await auth.completeLogin(attempt.browserSession, attempt.state, async () => {
          if (!live(attempt.expiresAt)) return undefined;
          return exchangeToken(endpoint, ca, new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId,
            code: action.code, code_verifier: attempt.verifier, redirect_uri: callback, client_secret: clientSecret }));
        });
        if (!result || !live(result.expiresAt)) return terminal(res, 400, true);
        redirect(res, '/entry', cookie(deskSessionCookie, result.token, result.expiresAt), clearPending);
      } catch { terminal(res, 503, true); }
    },
  }));
  return Object.freeze({ auth, signIn });
}
