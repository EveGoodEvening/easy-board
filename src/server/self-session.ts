import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AuthenticatedIdentity } from './auth.js';
import { deskSessionCookie, namedCookie } from './browser-sign-in.js';
import { deskHtmlHeaders, document, statusPage, type DeskPage } from './desk-html.js';

const sessionPath = '/account/session';
const signOutPath = '/account/session/sign-out';
const rotatePath = '/account/session/rotate';
const cookieAttributes = 'Secure; HttpOnly; SameSite=Lax; Path=/';
const opaque = /^[A-Za-z0-9_-]{43}(?![^])/u;
const formLimit = 128;

export function isSelfSessionPath(url: string) {
  return url === sessionPath || url.startsWith(`${sessionPath}/`) || url.startsWith(`${sessionPath}?`);
}

function send(res: ServerResponse, status: number, page: DeskPage, allow?: 'GET' | 'POST', forms = false) {
  const { html, csp } = document(page);
  res.writeHead(status, {
    ...deskHtmlHeaders,
    'Content-Security-Policy': forms ? csp.replace("form-action 'none'", "form-action 'self'") : csp,
    ...(forms && { 'referrer-policy': 'same-origin' }),
    ...(allow && { Allow: allow }),
  });
  res.end(html);
}

function redirect(res: ServerResponse, location: string, cookie: string) {
  res.writeHead(303, { ...deskHtmlHeaders, Location: location, 'Set-Cookie': cookie });
  res.end();
}

function sessionPage(signOutCsrf: string, rotateCsrf: string): DeskPage {
  return { title: '会话管理', protected: true, body: `<section class="panel stack">
<h1 tabindex="-1">会话管理</h1><p>这些操作只影响此浏览器当前的 Desk 会话，不影响其他会话，也不会退出 Vercel。</p>
<form method="post" action="${signOutPath}" class="stack">
<p>退出后，此会话的旧凭据将失效，需要重新登录 Desk。</p>
<input type="hidden" name="csrf" value="${signOutCsrf}">
<label><input type="checkbox" name="confirm" value="yes" required> 确认退出当前 Desk 会话</label>
<button type="submit">退出当前会话</button></form>
<form method="post" action="${rotatePath}" class="stack">
<p>轮换后，此浏览器会收到新的会话凭据，旧凭据将失效。</p>
<input type="hidden" name="csrf" value="${rotateCsrf}">
<label><input type="checkbox" name="confirm" value="yes" required> 确认轮换当前 Desk 会话</label>
<button type="submit">轮换当前会话</button></form>
<a class="back" href="/entry">返回 Desk 入口</a></section>` };
}

function uncertain(res: ServerResponse) {
  const title = '无法确认会话操作';
  return send(res, 503, { title, body: `<section class="panel status stack" role="alert">
<h1 tabindex="-1">${title}</h1><p>未能确认操作结果。请先从 Desk 入口检查当前会话状态。</p>
<a class="back" href="/entry">返回 Desk 入口</a></section>` });
}

function formCsrf(req: IncomingMessage): Promise<string | undefined> | undefined {
  const length = req.headersDistinct['content-length'];
  const contentType = req.headersDistinct['content-type'];
  if (contentType?.length !== 1 || contentType[0] !== 'application/x-www-form-urlencoded' ||
      req.headersDistinct['transfer-encoding'] || req.headersDistinct['content-encoding'] ||
      length?.length !== 1 || !/^[1-9][0-9]{0,2}(?![^])/u.test(length[0]!) || Number(length[0]) > formLimit) return;
  const bytes = Buffer.alloc(Number(length[0]));
  let size = 0;
  const { promise, resolve } = Promise.withResolvers<string | undefined>();
  const deadline = performance.now() + 10_000;
  const timer = setTimeout(stop, 10_000);
  function finish(value?: string) {
    clearTimeout(timer);
    req.off('data', data).off('end', end).off('close', stop).off('error', stop);
    resolve(value);
  }
  function stop() { finish(); }
  function data(chunk: Buffer) {
    if (chunk.length > bytes.length - size) return stop();
    size += chunk.copy(bytes, size);
  }
  function end() {
    if (!req.complete || size !== bytes.length || performance.now() >= deadline) return stop();
    const body = bytes.toString('latin1');
    const params = new URLSearchParams(body);
    const csrf = params.get('csrf');
    finish(params.size === 2 && params.get('confirm') === 'yes' && csrf && opaque.test(csrf) &&
      params.toString() === body ? csrf : undefined);
  }
  req.on('data', data).once('end', end).once('close', stop).once('error', stop);
  return promise;
}

interface SelfSessionAuth {
  authenticate(token: string): Promise<AuthenticatedIdentity | undefined>;
  csrfToken(token: string, action: string): Promise<string | undefined>;
  authenticateMutation(token: string, action: string, csrf: string): Promise<AuthenticatedIdentity | undefined>;
  revokeSession(token: string): Promise<void>;
  rotateSession(token: string, isCurrent?: () => boolean): Promise<{ token: string; expiresAt: number } | undefined>;
}
type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;
declare const brand: unique symbol;
export type SelfSession = { readonly [brand]: true };
type ActiveSlot = { registration: SelfSession; pending: Set<string> };
const active = new WeakMap<SelfSessionAuth, Map<string, ActiveSlot>>();
const registrations = new WeakMap<SelfSession, {
  auth: SelfSessionAuth; origin: string;
  handle(req: IncomingMessage, res: ServerResponse, pending: Set<string>, current: () => boolean): Promise<void>;
}>();

export function assertSelfSessionOrigin(registration: SelfSession, auth: object, origin: string) {
  const bound = registrations.get(registration);
  if (!bound || bound.auth !== auth || bound.origin !== origin) {
    throw new Error('Local Desk self-session does not match listener origin and auth');
  }
}

export function bindSelfSession(registration: SelfSession | undefined, auth: object, isCurrent?: () => boolean): Handler | undefined {
  if (registration === undefined) return;
  const bound = registrations.get(registration);
  if (!bound || bound.auth !== auth) throw new Error('Unbound Desk self-session lifecycle');
  let origins = active.get(bound.auth);
  if (!origins) active.set(bound.auth, origins = new Map());
  let slot = origins.get(bound.origin);
  if (!slot) {
    slot = { registration, pending: new Set() };
    origins.set(bound.origin, slot);
  }
  slot.registration = registration;
  const scope = slot;
  function current() {
    if (scope.registration !== registration) return false;
    try { return isCurrent === undefined || isCurrent() === true; }
    catch { return false; }
  }
  return (req, res) => bound.handle(req, res, scope.pending, current);
}

/** Explicitly opt in using the same lifecycle authenticator that protects the Desk. */
export function createSelfSession({ auth, origin, now }: { auth: SelfSessionAuth; origin: string; now: () => number }): SelfSession {
  const url = new URL(origin);
  if (url.origin !== origin || (url.protocol !== 'https:' && origin !== `http://127.0.0.1${url.port ? `:${url.port}` : ''}`) ||
      typeof now !== 'function' || !(['authenticate', 'authenticateMutation', 'csrfToken', 'revokeSession', 'rotateSession'] as const)
        .every((name) => typeof auth?.[name] === 'function')) throw new Error('Invalid Desk self-session registration');

  const registration = Object.freeze({}) as SelfSession;
  const binding = randomUUID();
  const signOut = `self-session.sign-out:${binding}`;
  const rotate = `self-session.rotate:${binding}`;
  registrations.set(registration, { auth, origin, async handle(req, res, pending, current) {
    const missing = () => send(res, 404, statusPage('missing'));
    const action = req.url === signOutPath ? signOut : req.url === rotatePath ? rotate : undefined;
    const page = req.url === sessionPath;
    if ((!page && !action) || !current()) return missing();
    const host = req.headersDistinct.host;
    if (host?.length !== 1 || host[0] !== url.host) return missing();
    const allow = page ? 'GET' : 'POST';
    if (req.method !== allow) return send(res, 405, statusPage('method'), allow);
    const cookies = req.headersDistinct.cookie;
    if (cookies?.length !== 1) return missing();
    const token = namedCookie(cookies[0], deskSessionCookie).value;
    if (!token || !opaque.test(token)) return missing();
    if (!action) {
      try {
        const signOutCsrf = await auth.csrfToken(token, signOut);
        if (!signOutCsrf || !opaque.test(signOutCsrf)) return missing();
        const rotateCsrf = await auth.csrfToken(token, rotate);
        if (!rotateCsrf || !opaque.test(rotateCsrf) || !current()) return missing();
        return send(res, 200, sessionPage(signOutCsrf, rotateCsrf), undefined, true);
      } catch { return uncertain(res); }
    }
    const origins = req.headersDistinct.origin;
    if (origins?.length !== 1 || origins[0] !== origin) return missing();
    const csrf = await formCsrf(req);
    // Do not issue competing Set-Cookie headers for the same original credential.
    if (!csrf || !current() || res.destroyed || pending.has(token)) return missing();
    pending.add(token);
    try {
      if (!await auth.authenticateMutation(token, action, csrf) || !current() || res.destroyed) return missing();
      if (action === signOut) {
        await auth.revokeSession(token);
        if (!current()) return uncertain(res);
        return redirect(res, '/entry', `${deskSessionCookie}=; ${cookieAttributes}; Max-Age=0`);
      }
      const next = await auth.rotateSession(token, () => !res.destroyed && current());
      if (!next) return missing();
      const maxAge = Math.floor(next.expiresAt - now());
      if (!Number.isSafeInteger(maxAge) || maxAge < 1 || next.token === token || !opaque.test(next.token) || !current()) return uncertain(res);
      return redirect(res, sessionPath, `${deskSessionCookie}=${next.token}; ${cookieAttributes}; Max-Age=${maxAge}`);
    } catch { return uncertain(res); }
    finally { pending.delete(token); }
  } });
  return registration;
}
