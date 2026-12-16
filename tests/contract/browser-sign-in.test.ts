import { test, type TestContext } from 'node:test';
import { AuthStorageError } from '../../src/server/auth.js';
import type { LifecycleHooks, LifecycleOperation } from '../support/auth-lifecycle.js';
import { deskLoopback } from '../support/desk-loopback.js';
import { errorSentinel, sanitized, startSignInIssuer, verify, wire,
  type SignInIssuer, type SignInKeyOptions, type SignInTrust, type Wire } from '../support/sign-in-issuer.js';

const pending = '__Host-desk-login';
const session = '__Host-desk-session';
const startPath = '/login/start';
const callbackPath = '/login/callback';
const cookieAttrs = '; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=';
const cleared = `${pending}=${cookieAttrs}0`;
const invalid = '登录未完成或已过期';
const unavailable = '登录暂时不可用';
const entryCopy = '<p>登录只确认身份，不会授予访问权限。Desk 会分别核实你的团队资格、你是否在管理员批准的 Desk 名单上，以及所选空间是否对你开放。能否写入，还取决于 Desk 在所选空间是否有执行该操作所需的 Board 写入权限。</p>' +
  '<p>本地运行时，Board 将写入记在配置的写入身份名下；这不代表已验证部署版的项目身份。部署后，只有在所选空间允许 Desk 项目执行该操作时，才由该项目将你明确请求且 Desk 支持的操作写入 Board。两种署名都不是你的个人签名。</p>';

type ConsentStart = { credential: string; ticket: string; values: string[]; state: string };

function noDisclosure(issuer: SignInIssuer, result: Wire, values: readonly string[],
  allowed: readonly (readonly [string, string])[] = []) {
  const unmatched = [...allowed];
  const inspected = [result.body, ...result.rawTrailers];
  for (let index = 0; index < result.rawHeaders.length; index += 2) {
    const name = result.rawHeaders[index]!;
    const value = result.rawHeaders[index + 1]!;
    const exception = unmatched.findIndex(([key, exact]) => key === name.toLowerCase() && exact === value);
    inspected.push(name);
    if (exception === -1) inspected.push(value);
    else unmatched.splice(exception, 1);
  }
  verify(unmatched.length === 0 && issuer.safe(inspected, values), 'Protocol credentials escaped the response boundary');
}

function baseline(result: Wire, policy = 'no-referrer') {
  verify(result.cache === 'private, no-store' && result.nosniff === 'nosniff' && result.referrer === policy, 'Unexpected Desk security headers');
}

function terminal(result: Wire, status: number, heading: string, matched: boolean) {
  baseline(result);
  verify(result.status === status && result.body.includes(`<h1 tabindex="-1">${heading}</h1>`) &&
    result.body.includes('href="/entry"') && !result.body.includes('<form') && !result.location &&
    result.csp?.endsWith("form-action 'none'"), 'Unexpected terminal callback page');
  verify(matched ? result.cookies.length === 1 && result.cookies[0] === cleared : result.cookies.length === 0,
    'Terminal callback wrote an unexpected cookie');
}

function rejectConstruction(call: () => void, reason: string) {
  let rejected = false;
  try { call(); } catch (error) { rejected = error instanceof Error && error.message === reason; }
  verify(rejected, 'Inconsistent sign-in construction was accepted');
}

const fixedKeys = { mode: 'fixed' } as const;

async function setup(t: TestContext, { entry = true, hooks, trust, keys, expectIssuerFailure = false }: {
  entry?: true | 'empty-roster'; hooks?: LifecycleHooks; trust?: SignInTrust; keys?: SignInKeyOptions;
  expectIssuerFailure?: boolean;
} = {}) {
  const cleanups: (() => void | Promise<void>)[] = [];
  t.after(() => sanitized(async () => {
    const results = await Promise.allSettled(cleanups.map(async (close) => close()));
    const errors = results.filter((result) => result.status === 'rejected');
    if (expectIssuerFailure) {
      verify(errors.length === 1 && errors[0]?.reason instanceof Error &&
        errors[0].reason.message === 'Unexpected fixture issuer failure' && !errors[0].reason.cause &&
        !errors[0].reason.stack?.includes(errorSentinel), 'Post-read issuer failure was hidden or exposed credentials during teardown');
    } else if (errors.length) {
      throw errors[0]?.reason;
    }
  }, 'Sign-in contract teardown failed'));
  const issuer = await startSignInIssuer((close) => cleanups.push(close));
  const desk = await deskLoopback(t, { entry, environment: 'exact-override', browserSignIn: {
    issuer, ...(hooks && { hooks }), ...(trust && { trust }), ...(keys && { keys }),
  } });
  verify(desk.signIn && desk.entry, 'No fixture sign-in composition');
  const si = desk.signIn;
  const controls = desk.entry;
  function direct(path: string, cookies: string[] = [], method = 'GET') {
    return issuer.wire(new URL(path, desk.origin), { method, headers: cookies.flatMap((c) => ['Cookie', c]) });
  }
  function raw(path: string, method: string) {
    return issuer.deskTarget(path, { method, headers: ['Origin', desk.origin] });
  }
  function start(cookies = '', headers = ['Origin', desk.origin]) {
    return issuer.wire(new URL(startPath, desk.origin), { method: 'POST', headers: [
      'Content-Length', '0', ...headers, ...(cookies ? ['Cookie', cookies] : []),
    ] });
  }
  async function authorizeStart(cookies = '') {
    const response = await start(cookies);
    baseline(response);
    verify(response.status === 303 && response.body === '' && response.location && response.cookies.length === 1,
      'Start did not acknowledge a bodyless redirect with one cookie');
    const [credential, maxAge] = response.cookies[0]!.split(cookieAttrs);
    verify(credential !== undefined && credential.startsWith(`${pending}=`) && /^[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/u.test(credential.slice(pending.length + 1)) &&
      maxAge === '600', 'Wrong pending cookie envelope or deadline');
    const authorize = new URL(response.location);
    const q = authorize.searchParams;
    verify(authorize.origin + authorize.pathname === issuer.authorize && q.size === 8 &&
      q.get('redirect_uri') === desk.origin + callbackPath && q.get('client_id') === issuer.clientId &&
      q.get('response_type') === 'code' && q.getAll('scope').length === 1 && q.get('scope') === 'openid' && q.get('code_challenge_method') === 'S256' &&
      !q.has('response_mode'), 'Authorization contract differs from registration');
    const queryValues = [q.get('state')!, q.get('nonce')!, q.get('code_challenge')!, credential.slice(pending.length + 1)];
    verify(queryValues.every(Boolean) && issuer.safe(queryValues), 'Invalid authorization proof or pending value');
    noDisclosure(issuer, response, queryValues, [['location', authorize.href], ['set-cookie', response.cookies[0]!]]);
    const codes = issuer.authorizationEvidence().codes;
    const consent = await issuer.wire(authorize);
    const ticket = consent.cookies[0]?.split(';')[0];
    verify(consent.status === 200 && !consent.location && consent.cookies.length === 1 &&
      ticket && /^__Host-fixture-consent=[A-Za-z0-9_-]{43}$/u.test(ticket) &&
      consent.body.includes(`<form method="post" action="${issuer.decisionPath}">`) && !consent.body.includes(callbackPath) &&
      issuer.authorizationEvidence().codes === codes, 'Issuer issued a callback or code before consent');
    const values = [...queryValues, ticket.split('=')[1]!];
    noDisclosure(issuer, consent, values, [['set-cookie', consent.cookies[0]!]]);
    return { credential, ticket, values, state: q.get('state')! };
  }
  async function decide(flow: ConsentStart, decision: 'approve' | 'decline') {
    const before = issuer.authorizationEvidence().codes;
    const body = `decision=${decision}`;
    const result = await issuer.wire(new URL(issuer.decisionPath, issuer.origin), { method: 'POST', body, headers: [
      'Origin', issuer.origin, 'Cookie', flow.ticket, 'Content-Type', 'application/x-www-form-urlencoded',
      'Content-Length', String(body.length),
    ] });
    verify(result.status === 303 && result.location && result.body === '' && result.cookies.length === 1 &&
      result.cookies[0] === `__Host-fixture-consent=${cookieAttrs}0`, 'Issuer decision did not send its own bodyless redirect');
    const target = new URL(result.location);
    const q = target.searchParams;
    const code = q.get('code');
    verify(target.origin === desk.origin && target.pathname === callbackPath && !target.hash &&
      q.get('iss') === issuer.origin && q.get('state') === flow.state && (decision === 'approve'
        ? !!code && q.size === 3 && issuer.authorizationEvidence().codes === before + 1
        : !q.has('code') && q.get('error') === 'access_denied' && issuer.authorizationEvidence().codes === before),
    'Issuer callback did not reflect the registered decision');
    // Permit only callback protocol parameters in Location; do not allow the
    // Location exception to hide an appended secret or an arbitrary parameter.
    const allowedKeys = decision === 'approve' ? ['state', 'iss', 'code'] : ['state', 'iss', 'error', 'error_description'];
    verify(q.size === allowedKeys.length && [...q.keys()].every((key) => allowedKeys.includes(key)), 'Unexpected issuer callback parameters');
    const reportedError = q.get('error_description');
    verify(decision !== 'decline' || reportedError === errorSentinel, 'Missing controlled denial diagnostic');
    const values = [...flow.values, ...(code ? [code] : [])];
    const locationWithoutProtocol = new URL(target);
    for (const key of allowedKeys) locationWithoutProtocol.searchParams.delete(key);
    verify(issuer.safe([locationWithoutProtocol.href], values), 'Issuer callback destination contained credentials');
    noDisclosure(issuer, result, values, [['location', result.location]]);
    return { credential: flow.credential, target, values };
  }
  async function begin(cookies = '') {
    const { credential, target: approval, values } = await decide(await authorizeStart(cookies), 'approve');
    return { credential, approval, values };
  }
  function beginDenial(cookies = '') {
    return authorizeStart(cookies).then((flow) => decide(flow, 'decline'));
  }
  function complete(target: URL, credential: string, original?: string, headers: string[] = []) {
    return issuer.wire(target, { headers: ['Cookie', credential + (original ? `; ${original}` : ''), ...headers] });
  }
  function issued(result: Wire) {
    baseline(result);
    verify(result.status === 303 && result.body === '' && result.location === '/entry' && result.cookies.length === 2 &&
      result.cookies[1] === cleared, 'Callback did not redirect literally to entry with separate cookies');
    const [credential, age] = result.cookies[0]!.split(cookieAttrs);
    verify(credential !== undefined && credential.startsWith(`${session}=`) && /^[A-Za-z0-9_-]{43}$/u.test(credential.slice(session.length + 1)) &&
      Number(age) > 0 && Number(age) <= 28_800, 'Wrong issued opaque session cookie or lifetime');
    return credential;
  }
  const token = (cookie: string) => cookie.slice(session.length + 1);
  async function login(original?: string) {
    const flow = await begin(original);
    return issued(await complete(flow.approval, flow.credential, original));
  }
  return {
    desk, si, controls, issuer, direct, raw, start, begin, beginDenial, complete, issued, token, login,
    authorizeStart, decide,
  };
}

function promiseControl() {
  const entered = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  return { entered: entered.promise, release: released.resolve, async hold() { entered.resolve(); await released.promise; } };
}

function rejectsHttps(promise: Promise<unknown>) {
  return promise.then(() => false, () => true);
}

test('SI1 K.sign-in: public start is explicit and provider-bound', { timeout: 25_000 }, async (t) => sanitized(async () => {
  const operations: LifecycleOperation[] = [];
  const f = await setup(t, { hooks: { before(op) { operations.push(op); } } });
  const uncomposed = await deskLoopback(t, { entry: true });
  const previous = await uncomposed.get('/entry');
  verify(previous.status === 200 && !(await previous.text()).includes('<form') && previous.headers.get('referrer-policy') === 'no-referrer',
    'Uncomposed Desk exposed sign-in');
  verify((await uncomposed.get(startPath, undefined, { method: 'POST' })).status === 404 &&
    (await uncomposed.get(callbackPath)).status === 404, 'Uncomposed sign-in routes are not missing');
  const help = await f.direct('/entry?next=/private');
  verify(help.status === 404, 'Entry alias was accepted');
  const response = await f.direct('/entry');
  baseline(response, 'same-origin');
  verify(response.status === 200 && response.body.includes('<form method="post" action="/login/start">') &&
    response.body.includes('只请求 openid 权限，仅用于确认你的身份。</p>') &&
    response.body.indexOf('只请求 openid 权限') < response.body.indexOf('<form method="post" action="/login/start">') &&
    response.body.includes('使用 Vercel 登录') && response.body.includes(entryCopy) &&
    response.body.includes('href="/entry"') && !response.body.includes('<input') && !response.cookies.length,
  'Public form changed the entry help or acquired an attempt');
  verify(response.csp?.split(';').filter((directive) => directive.includes('form-action')).length === 1 &&
    response.csp.endsWith(`form-action 'self' ${f.issuer.origin}`), 'Wrong native form policy');
  verify(f.si.store.attemptRows().size === 0 && f.issuer.approvals.requests === 0, 'GET created a login attempt');
  rejectConstruction(() => f.si.assertMismatchedStore(), 'Invalid trusted sign-in binding');
  rejectConstruction(() => f.si.assertMismatchedAuth(), 'Unbound Desk browser sign-in');
  f.si.assertBoardScope();
  for (const coordinate of ['tenantId', 'installationId', 'boardId'] as const) {
    rejectConstruction(() => f.si.assertBoardScope(coordinate), 'Unbound Desk browser sign-in');
  }
  for (const operation of ['saveLogin', 'takeLogin', 'readSession', 'issueSession', 'revokeSession'] as const) {
    rejectConstruction(() => f.si.assertIncompleteLifecycle(operation), 'Invalid trusted sign-in binding');
  }
  for (const [path, method, status, allow] of [
    [startPath, 'GET', 405, 'POST'], [callbackPath, 'POST', 405, 'GET'],
    [`${startPath}?next=/private`, 'POST', 404, undefined], ['/login/%73tart', 'POST', 404, undefined],
    ['/login/%63allback', 'GET', 404, undefined], ['/login/start/', 'POST', 404, undefined],
    [f.desk.origin + startPath, 'POST', 404, undefined], [f.desk.origin + callbackPath, 'GET', 404, undefined],
    ['/public/../login/start', 'POST', 404, undefined], ['/public/%2e%2e/login/callback', 'POST', 404, undefined],
    ['/public%23/../login/start', 'POST', 404, undefined], ['/public%3F/../login/start', 'POST', 404, undefined],
  ] as const) {
    const result = await f.raw(path, method);
    baseline(result);
    verify(result.status === status && result.allow === allow && result.cookies.length === 0, 'Login method or alias reached a real login route');
    verify(!result.location && !result.body.includes('<form') &&
      (status !== 404 || result.body.includes('找不到这个页面')), 'Login alias returned a nongeneric missing response');
  }
  for (const headers of [[], ['Origin', 'null'], ['Origin', f.issuer.origin], ['Origin', f.desk.origin, 'Origin', f.desk.origin],
    ['Origin', f.desk.origin, 'Cookie', 'unrelated=a', 'Cookie', 'other=b'],
    ['Origin', f.desk.origin, 'Cookie', `${session}=a; ${session}=b`], ['Origin', f.desk.origin, 'Cookie', `${pending}=a; ${pending}=b`]]) {
    terminal(await f.start('', headers), 400, invalid, false);
  }
  terminal(await f.issuer.wire(new URL(startPath, f.desk.origin), { method: 'POST',
    headers: ['Origin', f.desk.origin, 'Content-Length', '1'], body: 'x' }), 400, invalid, false);
  verify(operations.length === 0 && f.si.store.attemptRows().size === 0 && f.issuer.tokens.requests === 0 &&
    f.issuer.approvals.requests === 0 && f.issuer.decisions.redirects === 0 && f.desk.calls.length === 0,
  'Rejected login route performed lifecycle, Board or provider work');
  const registered = await f.start('a=unrelated; b=another', ['Origin', f.desk.origin, 'X-Forwarded-Host', 'foreign.invalid']);
  verify(registered.status === 303 && new URL(registered.location!).searchParams.get('redirect_uri') === f.desk.origin + callbackPath,
    'Forwarded host influenced the registration');
  await f.begin();
  const deepLink = await f.direct(f.desk.urls.finished);
  verify(deepLink.status === 404 && !deepLink.location && deepLink.body.includes('找不到这个页面'), 'Protected deep link became a login prompt');
}));

test('SI2 K.sign-in: ordinary HTTP login reaches real entry destinations', { timeout: 25_000 }, async (t) => sanitized(async () => {
  const f = await setup(t);
  f.controls.selectSpaces([f.desk.spaces.shared.id]);
  const member = await f.login();
  const entry = await f.direct('/entry', [member]);
  baseline(entry);
  verify(entry.status === 303 && entry.location === f.desk.urls.shared && entry.cookies.length === 0, 'Member entry did not select the ordinary space');
  const space = await f.direct(entry.location, [member]);
  verify(space.status === 200 && space.body.includes(`href="${f.desk.urls.finished}"`) &&
    !space.body.includes('环境自检（本地）') && !space.body.includes('使用 Vercel 登录'), 'Member space did not render seeded Board content');
  f.issuer.selectSubject('reviewer');
  const admin = await f.login();
  const selected = await f.direct('/entry', [admin]);
  verify(selected.status === 303 && selected.location === `${f.desk.urls.shared}/environment`, 'Admin entry did not select the registered diagnostic');
  const report = await f.direct(selected.location, [admin]);
  const writer = await f.si.writer.me();
  verify(report.status === 200 && report.body.includes('环境自检（本地）') && report.body.includes(writer.actor) &&
    report.body.includes(writer.principal) && report.body.includes('本次报告不允许'), 'Diagnostic did not report the real project writer');
  f.controls.selectSpaces([f.desk.spaces.shared.id, f.desk.spaces.restricted.id]);
  const chooser = await f.direct('/entry', [member]);
  verify(chooser.status === 200 && chooser.body.includes('选择空间') && chooser.body.includes(`href="${f.desk.urls.restricted}"`) &&
    !chooser.body.includes(f.desk.values.secretTitle) && !chooser.body.includes('<form'), 'Member chooser exposed protected content or omitted an approved destination');
  f.issuer.selectSubject('entry-uninvited');
  const uninvited = await f.login();
  const denied = await f.direct('/entry', [uninvited]);
  verify(denied.status === 403 && denied.body.includes('当前无法进入此 Desk') &&
    denied.body.includes(entryCopy) && !denied.body.includes('openid') &&
    !denied.body.includes('<form') && !denied.body.includes('href="/spaces/') &&
    !denied.body.includes(f.desk.spaces.shared.title) && !denied.body.includes(f.desk.spaces.restricted.title) &&
    !denied.body.includes(f.desk.values.secretTitle),
    'Verified login enrolled an uninvited subject');
  f.controls.eligibilityTime(20);
  verify((await f.direct('/entry', [member])).status === 403 && !!await f.desk.auth.authenticate(f.token(member)),
    'Independent eligibility expiry was bypassed or revoked the authentication cookie');
  f.controls.eligibilityTime(10);
  f.controls.observeReader(null);
  verify((await f.direct('/entry', [member])).status === 403 && !!await f.desk.auth.authenticate(f.token(member)),
    'Missing eligibility was bypassed');
  const empty = await setup(t, { entry: 'empty-roster' });
  const first = await empty.login();
  verify((await empty.direct('/entry', [first])).status === 403 && empty.controls.roster().length === 0 &&
    empty.desk.writeCalls.length === 0 && f.desk.writeCalls.length === 0, 'Sign-in mutated the empty roster or Board');
}));

test('SI3 K.sign-in: browser binding PKCE nonce and one-use exchange reject substitution', { timeout: 25_000 }, async (t) => sanitized(async () => {
  let takes = 0;
  const f = await setup(t, { hooks: { before(op) { if (op === 'take') takes++; } } });
  const flow = await f.begin();
  const foreign = f.si.replaceBinding();
  try { terminal(await f.complete(flow.approval, flow.credential), 400, invalid, false); }
  finally { await foreign.restore(); }
  verify(takes === 0, 'A foreign store binding attempted to take the sealed login');
  terminal(await f.direct(flow.approval.pathname + flow.approval.search), 400, invalid, false);
  terminal(await f.complete(flow.approval, flow.credential.slice(0, -5) + 'AAAAA'), 400, invalid, false);
  terminal(await f.complete(flow.approval, `${flow.credential}; ${flow.credential}`), 400, invalid, false);
  terminal(await f.direct(flow.approval.pathname + flow.approval.search, [flow.credential, 'unrelated=1']), 400, invalid, false);
  terminal(await f.complete(flow.approval, flow.credential, `${session}=a; ${session}=b`), 400, invalid, true);
  for (const [name, value] of [['iss', f.desk.origin], ['state', 'wrong'], ['state', ''], ['code', 'x'.repeat(4097)]] as const) {
    const altered = new URL(flow.approval);
    altered.searchParams.set(name, value);
    terminal(await f.complete(altered, flow.credential), 400, invalid, name !== 'state');
  }
  for (const [extra, clears] of [
    ['&state=duplicated', false], ['&%73tate=%FF', false], ['&%69ss=duplicated', true], ['&error=access_denied', true],
    ['&a=%FF', true], ['&a=%', true], ['&extra=' + 'x'.repeat(8192), false],
  ] as const) {
    const raw = flow.approval.pathname + flow.approval.search + extra;
    terminal(await f.direct(raw, [flow.credential]), 400, invalid, clears);
  }
  for (const state of ['%FF', 'stale-state']) {
    const q = new URLSearchParams(flow.approval.search);
    q.delete('state');
    terminal(await f.direct(`${callbackPath}?a=%FF&state=${state}&${q}`, [flow.credential]), 400, invalid, false);
  }
  terminal(await f.direct(`${callbackPath}?a=%FF&${flow.approval.search.slice(1)}`, [flow.credential]), 400, invalid, true);
  for (const key of ['state', 'iss', 'code']) {
    const altered = new URL(flow.approval);
    altered.searchParams.delete(key);
    terminal(await f.complete(altered, flow.credential), 400, invalid, key !== 'state');
  }
  verify(takes === 0 && f.issuer.tokens.requests === 0 && f.si.store.attemptRows().size === 1 &&
    [...f.si.store.attemptRows().values()].every(({ status }) => status === 'pending'),
  'Malformed or mismatched callback reached take/exchange');
  const held = f.issuer.holdExchange();
  const approved = new URL(flow.approval);
  approved.searchParams.set('next', 'https://invalid.example/return');
  const winner = f.complete(approved, flow.credential);
  try {
    await held.entered;
    terminal(await f.complete(flow.approval, flow.credential), 400, invalid, true);
    verify(Number(f.issuer.tokens.requests) === 1 && f.si.store.sessionRows().size === 0, 'Concurrent callback exchanged or issued early');
  } finally { held.release(); }
  f.issued(await winner);
  f.issuer.rejectPKCE(true);
  const wrong = await f.begin();
  terminal(await f.complete(wrong.approval, wrong.credential), 503, unavailable, true);
  f.issuer.rejectPKCE(false);
  terminal(await f.complete(wrong.approval, wrong.credential), 400, invalid, true);
  verify(f.issuer.tokens.rejected === 1, 'Real token endpoint did not reject mismatched S256');
  for (const fault of ['nonce', 'audience', 'signature'] as const) {
    f.issuer.selectFault(fault);
    const rejected = await f.begin();
    terminal(await f.complete(rejected.approval, rejected.credential), 400, invalid, true);
    const calls: number = f.issuer.tokens.requests;
    terminal(await f.complete(rejected.approval, rejected.credential), 400, invalid, true);
    verify(f.issuer.tokens.requests === calls && f.si.store.sessionRows().size === 1, 'Rejected ID token reopened the attempt or issued a session');
  }
  f.issuer.selectFault();
  await f.login();
}));

test('SI4 K.sign-in: cancellation and expiry require a new explicit attempt', { timeout: 25_000 }, async (t) => sanitized(async () => {
  let liveTakes = 0;
  let issues = 0;
  let failTake = false;
  const f = await setup(t, { hooks: { before(op) { if (op === 'take' && failTake) throw new AuthStorageError('unavailable'); },
    after(op) { if (op === 'take') liveTakes++; if (op === 'issue') issues++; } } });
  const original = await f.login();
  const atConsent = await f.authorizeStart(original);
  const key = [...f.si.store.attemptRows().keys()].at(-1)!;
  const expiry = f.si.store.attemptRows().get(key)?.expiresAt;
  await f.direct('/entry', [`${atConsent.credential}; ${original}`]);
  verify(f.si.store.attemptRows().get(key)?.status === 'pending' && expiry === f.si.store.attemptRows().get(key)?.expiresAt,
    'Leaving consent without callback spent or extended the stored attempt');
  const cancellation = await f.decide(atConsent, 'decline');
  terminal(await f.complete(cancellation.target, cancellation.credential, original), 200, '未完成登录', true);
  verify(f.si.store.attemptRows().get(key)?.status === 'taken' && liveTakes === 2 && issues === 1 && f.issuer.tokens.requests === 1 &&
    !!await f.desk.auth.authenticate(f.token(original)), 'Matched denial did not spend only a live attempt');
  terminal(await f.complete(cancellation.target, cancellation.credential, original), 400, invalid, true);
  const old = await f.begin(original);
  const oldKey = [...f.si.store.attemptRows().keys()].at(-1)!;
  failTake = true;
  terminal(await f.start(`${original}; ${old.credential}`), 503, unavailable, false);
  verify(f.si.store.attemptRows().size === 3 && f.si.store.attemptRows().get(oldKey)?.status === 'pending', 'Failed abandonment minted a new attempt');
  failTake = false;
  const replacement = await f.begin(`${original}; ${old.credential}`);
  verify(f.si.store.attemptRows().get(oldKey)?.status === 'taken', 'Explicit replacement did not abandon the available prior row');
  terminal(await f.complete(old.approval, replacement.credential, original), 400, invalid, false);
  terminal(await f.complete(old.approval, old.credential, original), 400, invalid, true);
  verify(f.issuer.tokens.requests === 1, 'Abandoned but unused provider code could still exchange');
  f.issued(await f.complete(replacement.approval, replacement.credential, original));
  const expired = await f.beginDenial();
  const expiredKey = [...f.si.store.attemptRows().keys()].at(-1)!;
  const before = liveTakes;
  f.si.advance(600);
  terminal(await f.complete(expired.target, expired.credential), 400, invalid, true);
  verify(f.si.store.attemptRows().get(expiredKey)?.status === 'terminal' && liveTakes === before && Number(f.issuer.tokens.requests) === 2,
    'Expired matching row was not burned without a live take');
  const held = f.issuer.holdExchange();
  const late = await f.begin();
  const work = f.complete(late.approval, late.credential);
  try { await held.entered; f.si.advance(600); } finally { held.release(); }
  terminal(await work, 400, invalid, true);
  verify(Number(issues) === 2, 'Expired attempt issued after held exchange');
  await f.login();
}));

test('SI5 K.sign-in: session replacement and uncertain storage retain lifecycle semantics', { timeout: 25_000 }, async (t) => sanitized(async () => {
  type Stage = 'before' | 'after';
  let control: { stage: Stage; op: LifecycleOperation; run: () => Promise<void> } | undefined;
  const operations: string[] = [];
  async function hook(stage: Stage, op: LifecycleOperation) {
    if (op !== 'read') operations.push(`${stage}:${op}`);
    if (control?.stage !== stage || control.op !== op) return;
    const { run } = control;
    control = undefined;
    await run();
  }
  const f = await setup(t, { hooks: { before: (op) => hook('before', op), after: (op) => hook('after', op) } });
  let original = await f.login();
  const swap = await f.login(original);
  verify(!await f.desk.auth.authenticate(f.token(original)) && !!await f.desk.auth.authenticate(f.token(swap)) &&
    f.si.store.sessionRows().size === 1, 'Acknowledged replacement did not retire the exact predecessor');
  verify((await f.direct('/entry', [original])).body.includes('使用 Vercel 登录'), 'Revoked session did not return composed public help');
  original = swap;
  const unknownSave = promiseControl();
  const originalRows = f.si.store.attemptRows().size;
  control = { stage: 'after', op: 'save', async run() { await unknownSave.hold(); throw new AuthStorageError('unknown'); } };
  const starting = f.start(original);
  try {
    await unknownSave.entered;
    verify(f.si.store.attemptRows().size === originalRows + 1 && [...f.si.store.attemptRows().values()].at(-1)?.status === 'pending',
      'Unknown save control did not commit under the real store');
  } finally { unknownSave.release(); }
  terminal(await starting, 503, unavailable, false);
  verify(f.si.store.attemptRows().size === originalRows + 1, 'Unknown save was retried');
  for (const stage of ['before', 'after'] as const) {
    const calls = f.issuer.tokens.requests;
    const flow = await f.begin(original);
    const key = [...f.si.store.attemptRows().keys()].at(-1)!;
    const stopped = promiseControl();
    const observed = operations.length;
    control = { stage, op: 'take', async run() { await stopped.hold(); throw new AuthStorageError(stage === 'before' ? 'unavailable' : 'unknown'); } };
    const work = f.complete(flow.approval, flow.credential, original);
    try { await stopped.entered; }
    finally { stopped.release(); }
    terminal(await work, 503, unavailable, true);
    verify(f.si.store.attemptRows().get(key)?.status === (stage === 'before' ? 'pending' : 'taken') &&
      f.issuer.tokens.requests === calls && f.si.store.sessionRows().size === 1 &&
      operations.slice(observed).filter((op) => op === 'before:take').length === 1, 'Failed take was retried or misrepresented');
  }
  const committed = await f.begin(original);
  const oldKey = [...f.si.store.sessionRows().keys()][0]!;
  const heldIssue = promiseControl();
  control = { stage: 'after', op: 'issue', async run() { await heldIssue.hold(); throw new AuthStorageError('unknown'); } };
  const issuing = f.complete(committed.approval, committed.credential, original);
  try {
    await heldIssue.entered;
    verify(!f.si.store.sessionRows().has(oldKey) && f.si.store.sessionRows().size === 1 &&
      !await f.desk.auth.authenticate(f.token(original)), 'Unknown issuance did not actually commit replacement');
  } finally { heldIssue.release(); }
  terminal(await issuing, 503, unavailable, true);
  const tokenCalls = f.issuer.tokens.requests;
  terminal(await f.complete(committed.approval, committed.credential, original), 400, invalid, true);
  verify(f.issuer.tokens.requests === tokenCalls && f.si.store.sessionRows().size === 1, 'Unknown issuance was retried or compensated');
  const revoked = await f.login();
  const onRevoke = await f.begin(revoked);
  await f.desk.auth.revokeSession(f.token(revoked));
  terminal(await f.complete(onRevoke.approval, onRevoke.credential, revoked), 400, invalid, true);
  const aged = await f.login();
  f.si.advance(28_799);
  const onExpiry = await f.begin(aged);
  const issueEdge = promiseControl();
  control = { stage: 'before', op: 'issue', run: () => issueEdge.hold() };
  const atExpiry = f.complete(onExpiry.approval, onExpiry.credential, aged);
  try { await issueEdge.entered; f.si.advance(1); } finally { issueEdge.release(); }
  terminal(await atExpiry, 400, invalid, true);
  verify((await f.direct('/entry', [aged])).body.includes('使用 Vercel 登录'), 'Expired predecessor did not return public help');
  const deadline = await f.begin();
  const commitEdge = promiseControl();
  control = { stage: 'before', op: 'issue', run: () => commitEdge.hold() };
  const late = f.complete(deadline.approval, deadline.credential);
  try { await commitEdge.entered; f.si.advance(600); } finally { commitEdge.release(); }
  terminal(await late, 400, invalid, true);
  await f.login();
}));

test('SI6 K.sign-in: failures and diagnostics disclose no protocol credentials', { timeout: 35_000 }, async (t) => sanitized(async () => {
  for (const trust of ['untrusted', 'wrong-host'] as const) {
    const f = await setup(t, { trust });
    const flow = await f.begin();
    const failed = await f.complete(flow.approval, flow.credential);
    terminal(failed, 503, unavailable, true);
    noDisclosure(f.issuer, failed, flow.values);
    verify(f.issuer.tokens.requests === 0 && f.si.store.sessionRows().size === 0, 'Token client accepted an untrusted or wrong-host issuer');
    verify(await rejectsHttps(wire(new URL('/entry', f.desk.origin), undefined)), 'Raw HTTPS fixture client accepted an untrusted Desk');
  }
  const f = await setup(t);
  for (const fault of ['status', 'malformed', 'missing', 'redirect', 'overflow', 'timeout', 'disconnect'] as const) {
    f.issuer.selectFault(fault);
    const flow = await f.begin();
    const requests = f.issuer.tokens.requests;
    const started = performance.now();
    const result = await f.complete(flow.approval, flow.credential);
    const elapsed = performance.now() - started;
    terminal(result, 503, unavailable, true);
    noDisclosure(f.issuer, result, flow.values);
    verify(f.issuer.exchangeEvidence().verifier, 'Token request did not carry a real S256 verifier');
    if (fault === 'timeout') {
      await f.issuer.activityEnd;
      verify(elapsed >= 4800 && elapsed < 5750 && f.issuer.activity.chunks >= 10 && f.issuer.activity.closed,
        'Active token response was not interrupted within the five-second total deadline');
    }
    const replay = await f.complete(flow.approval, flow.credential);
    terminal(replay, 400, invalid, true);
    noDisclosure(f.issuer, replay, flow.values);
    verify(f.issuer.safe([JSON.stringify(f.si.trace)], flow.values), 'Failed exchange credentials reached retained diagnostics');
    verify(f.issuer.tokens.requests === requests + 1 && f.issuer.tokens.redirectSink === 0 && f.si.store.sessionRows().size === 0,
      'Failed exchange followed a redirect, retried or issued credentials');
  }
  f.issuer.selectFault('nonce');
  const rejected = await f.begin();
  const invalidToken = await f.complete(rejected.approval, rejected.credential);
  terminal(invalidToken, 400, invalid, true);
  verify(f.issuer.exchangeEvidence().idToken && f.issuer.exchangeEvidence().verifier, 'Credential scan lacked a real ID token or verifier');
  noDisclosure(f.issuer, invalidToken, rejected.values);
  verify(f.issuer.safe([JSON.stringify(f.si.trace)], rejected.values) && f.si.store.sessionRows().size === 0,
    'Rejected token credentials reached diagnostics or storage');
  f.issuer.selectFault();
  const fresh = await f.beginDenial();
  const denied = new URL(fresh.target);
  denied.searchParams.set('error', 'different_error');
  denied.searchParams.set('error_uri', f.issuer.origin + '/unexpected');
  const result = await f.complete(denied, fresh.credential);
  terminal(result, 400, invalid, true);
  noDisclosure(f.issuer, result, fresh.values);
  const accepted = await f.begin();
  const signedIn = await f.complete(accepted.approval, accepted.credential);
  const cookie = f.issued(signedIn);
  const values = [...accepted.values, f.token(cookie)];
  verify(f.issuer.exchangeEvidence().idToken && f.issuer.exchangeEvidence().verifier, 'Positive credential scan lacked its token exchange');
  noDisclosure(f.issuer, signedIn, values, [['set-cookie', signedIn.cookies[0]!]]);
  verify(!!await f.desk.auth.authenticate(f.token(cookie)), 'Acknowledged opaque session did not authenticate');
  noDisclosure(f.issuer, await f.direct('/entry', [cookie]), values);
  const allowed = new Set(['route', 'status', 'navigation', 'post', 'get', 'empty', 'origin', 'pending', 'session']);
  verify(f.si.trace.length > 0 && f.si.trace.every((item) => Object.entries(item).every(([key, value]) => allowed.has(key) &&
    (typeof value === 'number' || typeof value === 'boolean' || (key === 'route' && ['start', 'callback', 'entry', 'other'].includes(String(value)))))),
  'Desk SI trace retained unsanitized route or protocol data');
  verify(f.desk.requests.length === 0 && f.issuer.safe([JSON.stringify(f.si.trace)], values), 'Sign-in contaminated the retained Desk diagnostics');

  const broken = await setup(t, { expectIssuerFailure: true });
  broken.issuer.selectFault('fixture-failure');
  const flow = await broken.begin();
  const response = await broken.complete(flow.approval, flow.credential);
  terminal(response, 503, unavailable, true);
  noDisclosure(broken.issuer, response, flow.values);
  verify(broken.issuer.tokens.accepted === 1 && broken.issuer.exchangeEvidence().readStreamDestroyed,
    'Unexpected fixture failure did not run after the consumed request stream closed');
}));

async function whilePending<T>(barrier: Promise<T>, callback: Promise<Wire>, label: string) {
  return Promise.race([barrier, callback.then(() => verify(false, label))]);
}

test('SK1 K.sign-in: fixed HTTPS keys do not accept token-selected trust', { timeout: 25_000 }, async (t) => sanitized(async () => {
  let issues = 0;
  const hooks: LifecycleHooks = { before(op) { if (op === 'issue') issues++; } };
  for (const trust of ['untrusted', 'wrong-host'] as const) {
    const f = await setup(t, { hooks, keys: { ...fixedKeys, trust } });
    const flow = await f.begin();
    const failed = await f.complete(flow.approval, flow.credential);
    terminal(failed, 503, unavailable, true);
    noDisclosure(f.issuer, failed, flow.values);
    verify(f.issuer.tokens.accepted === 1 && f.issuer.keys.requests === 0 && issues === 0 &&
      f.si.store.sessionRows().size === 0, 'JWKS TLS failure was not isolated from accepted token exchange and issuance');
  }

  const f = await setup(t, { hooks, keys: fixedKeys });
  await f.si.assertKeyRegistration();
  const flow = await f.begin();
  const exchange = f.issuer.holdExchange();
  const keys = f.issuer.holdKeys();
  verify(f.issuer.tokens.requests === 0 && f.issuer.keys.requests === 0 && issues === 0,
    'Construction or approval alone caused token exchange, key acquisition or issuance');
  const forwarded = 'fixture-inbound-header-private';
  const work = f.complete(flow.approval, flow.credential, undefined, [
    'Authorization', forwarded, 'Referer', `${f.desk.origin}/${forwarded}`, 'X-Forwarded-Host', forwarded,
  ]);
  try {
    await whilePending(exchange.entered, work, 'Callback did not reach the real token POST barrier');
    verify(f.issuer.tokens.accepted === 1 && f.issuer.keys.requests === 0 && issues === 0 &&
      [...f.si.store.attemptRows().values()][0]?.status === 'taken', 'Callback read keys or issued before the token response');
    exchange.release();
    await whilePending(keys.entered, work, 'Callback did not reach the fixed JWKS GET barrier');
    verify(Number(f.issuer.keys.requests) === 1 && f.issuer.keys.clean === 1 && issues === 0 &&
      f.si.store.sessionRows().size === 0, 'JWKS request included private protocol data or did not fence issuance');
  } finally { exchange.release(); keys.release(); }
  const result = await work;
  const credential = f.issued(result);
  verify(!await keys.closed && Number(issues) === 1 &&
    (await f.desk.auth.authenticate(f.token(credential)))?.identity.subject === 'reader',
  'Trusted fixed GET did not issue an authenticated cookie');
  noDisclosure(f.issuer, result, [...flow.values, f.token(credential), forwarded], [['set-cookie', result.cookies[0]!]]);

  for (const field of ['jku', 'jwk', 'x5u', 'x5c', 'crit', 'b64', 'alg', 'encoding']) {
    f.issuer.selectTokenHeader(field);
    f.issuer.useMalformedEncoding(field === 'encoding');
    const rejected = await f.begin();
    const before: number = f.issuer.tokens.accepted;
    const response = await f.complete(rejected.approval, rejected.credential);
    terminal(response, 400, invalid, true);
    noDisclosure(f.issuer, response, rejected.values);
    verify(f.issuer.tokens.accepted === before + 1 && Number(f.issuer.keys.requests) === 1 &&
      f.issuer.keys.redirectSink === 0 && Number(issues) === 1, `Token preflight did not stop key I/O: ${field}`);
  }
}));

test('SK2 K.sign-in: published overlap and removal affect new logins not retained sessions', { timeout: 25_000 }, async (t) => sanitized(async () => {
  const f = await setup(t, { keys: fixedKeys });
  const { issuer } = f;
  f.controls.selectSpaces([f.desk.spaces.shared.id]);
  const roster = JSON.stringify(f.controls.roster());
  const original = await f.login();
  const row = [...f.si.store.sessionRows()][0];
  verify(row && (await f.direct('/entry', [original])).location === f.desk.urls.shared && issuer.keys.requests === 1,
    'Old-key cookie did not reach the ordinary approved destination before rotation');

  issuer.publishKeys('old', 'new');
  await f.login();
  issuer.selectSigner('new');
  await f.login();
  verify(Number(issuer.keys.requests) === 3, 'Both issuer-overlap signers did not use independent reads');
  issuer.publishKeys('new');
  issuer.selectSigner('old');
  const removed = await f.begin();
  terminal(await f.complete(removed.approval, removed.credential), 400, invalid, true);
  verify(Number(issuer.keys.requests) === 4 && f.si.store.sessionRows().size === 3, 'Removed key verified a new login');
  issuer.selectSigner('new');
  const newCookie = await f.login();
  verify((await f.desk.auth.authenticate(f.token(newCookie)))?.identity.subject === 'reader' && Number(issuer.keys.requests) === 5,
    'Replacement key did not verify without changing auth/store owner');

  async function originalStillLive() {
    const before = issuer.keys.requests;
    const entry = await f.direct('/entry', [original]);
    verify(entry.status === 303 && entry.location === f.desk.urls.shared && entry.cookies.length === 0 &&
      (await f.desk.auth.authenticate(f.token(original)))?.identity.subject === 'reader' && issuer.keys.requests === before &&
      JSON.stringify(f.si.store.sessionRows().get(row![0])) === JSON.stringify(row![1]), 'Key changes altered the retained opaque session');
  }
  await originalStillLive();
  issuer.publishKeys();
  const empty = await f.begin();
  terminal(await f.complete(empty.approval, empty.credential), 400, invalid, true);
  issuer.publishKeys('encryption');
  issuer.selectSigner('old');
  const unsupported = await f.begin();
  terminal(await f.complete(unsupported.approval, unsupported.credential), 400, invalid, true);
  issuer.selectKeyFault('status');
  const outage = await f.begin();
  terminal(await f.complete(outage.approval, outage.credential), 503, unavailable, true);
  verify(Number(issuer.keys.requests) === 8 && f.si.store.sessionRows().size === 4, 'Ineligible sets or outage reused the last usable set');
  const rotated = await f.desk.auth.rotateSession(f.token(newCookie));
  verify(rotated && (await f.desk.auth.authenticate(rotated.token))?.identity.subject === 'reader' &&
    !await f.desk.auth.authenticate(f.token(newCookie)) && Number(issuer.keys.requests) === 8,
  'Opaque-session rotation used JWKS or failed to retire its own predecessor');
  await originalStillLive();

  f.controls.observeReader(null);
  const denied = await f.direct('/entry', [original]);
  verify(denied.status === 403 && !denied.location && denied.cookies.length === 0 && !denied.body.includes(f.desk.urls.shared) &&
    !denied.body.includes(f.desk.spaces.shared.title) && !denied.body.includes(f.desk.values.secretTitle) &&
    (await f.desk.auth.authenticate(f.token(original)))?.identity.subject === 'reader' && Number(issuer.keys.requests) === 8 &&
    JSON.stringify(f.si.store.sessionRows().get(row[0])) === JSON.stringify(row[1]) &&
    JSON.stringify(f.controls.roster()) === roster && f.desk.writeCalls.length === 0,
  'Independent membership withdrawal disclosed a destination, revoked the original cookie or mutated authorization');
}));

test('SK3 K.sign-in: concurrent refresh shares keys without sharing login attempts', { timeout: 25_000 }, async (t) => sanitized(async () => {
  let issues = 0;
  const f = await setup(t, { keys: fixedKeys, hooks: { before(op) { if (op === 'issue') issues++; } } });
  const first = await f.begin();
  f.issuer.selectSubject('reviewer');
  const second = await f.begin();
  const hold = f.issuer.holdKeys();
  const round = f.issuer.waitForKeyJoin();
  const left = f.complete(first.approval, first.credential);
  let right: Promise<Wire>;
  try {
    await whilePending(hold.entered, left, 'First callback did not hold a real key GET');
    verify(f.issuer.tokens.accepted === 1 && f.issuer.keys.pending === 1, 'First callback did not start its own exchange and key round');
    right = f.complete(second.approval, second.credential);
    verify(await whilePending(round.joined, right, 'Second callback finished before joining the pending key round'),
      'Independent callbacks did not acquire the same pending promise');
    terminal(await f.complete(first.approval, first.credential), 400, invalid, true);
    verify(Number(f.issuer.tokens.accepted) === 2 && f.issuer.tokens.requests === 2 && f.issuer.keys.requests === 1 &&
      f.issuer.keys.pending === 1 && issues === 0 && f.si.store.sessionRows().size === 0 &&
      [...f.si.store.attemptRows().values()].every(({ status }) => status === 'taken'),
    'Pending callbacks did not take and exchange independently without premature issue or duplicate I/O');
  } finally { round.cancel(); hold.release(); }
  const [a, b] = (await Promise.all([left, right])).map(f.issued);
  verify(a && b && a !== b && (await f.desk.auth.authenticate(f.token(a)))?.identity.subject === 'reader' &&
    (await f.desk.auth.authenticate(f.token(b)))?.identity.subject === 'reviewer' && Number(issues) === 2 &&
    f.si.store.sessionRows().size === 2 && !await hold.closed, 'Shared keys changed original nonce/subject/session binding');
  await f.login();
  verify(Number(f.issuer.keys.requests) === 2, 'A later callback reused a completed key round');
  f.issuer.selectTokenHeader('kid');
  const missing = await f.begin();
  terminal(await f.complete(missing.approval, missing.credential), 400, invalid, true);
  terminal(await f.complete(missing.approval, missing.credential), 400, invalid, true);
  verify(Number(f.issuer.keys.requests) === 3 && Number(f.issuer.tokens.requests) === 4 && Number(issues) === 3,
    'Unknown kid caused a retry, code replay, or issuance');
}));

test('SK4 K.sign-in: pending key reads cannot outlive original auth authority', { timeout: 35_000 }, async (t) => sanitized(async () => {
  let submissions = 0;
  let commits = 0;
  let crossTokenExpiry = false;
  const f = await setup(t, { keys: fixedKeys, hooks: {
    before(op) { if (op === 'issue') { submissions++; if (crossTokenExpiry) f.si.advance(30); } },
    after(op) { if (op === 'issue') commits++; },
  } });
  const rows = () => JSON.stringify([...f.si.store.sessionRows()]);
  const latestAttempt = () => [...f.si.store.attemptRows().keys()].at(-1)!;
  for (const edge of ['attempt', 'token', 'lower-bound', 'source-deadline', 'predecessor-expiry', 'revoke',
    'rotation', 'epoch', 'fence', 'generation', 'store-token-expiry', 'retirement'] as const) {
    const predecessor = ['predecessor-expiry', 'revoke', 'rotation', 'generation'].includes(edge) ? await f.login() : undefined;
    if (edge === 'predecessor-expiry') f.si.advance(28_799);
    f.issuer.setTokenLifetime(edge === 'token' || edge === 'store-token-expiry' ? 30 : 3600);
    const flow = await f.begin(predecessor);
    const id = latestAttempt();
    const hold = f.issuer.holdKeys();
    const gets = f.issuer.keys.requests;
    const exchanges = f.issuer.tokens.accepted;
    const work = f.complete(flow.approval, flow.credential, predecessor);
    let expectedRows: string;
    let beforeSubmit: number;
    let beforeCommit: number;
    try {
      await whilePending(hold.entered, work, `Callback did not reach held GET: ${edge}`);
      verify(f.si.store.attemptRows().get(id)?.status === 'taken' && f.issuer.tokens.accepted === exchanges + 1,
        `Held response did not preserve the original taken attempt: ${edge}`);
      if (edge === 'attempt') f.si.advance(600);
      if (edge === 'token') f.si.advance(30);
      if (edge === 'lower-bound') f.si.advance(-1);
      if (edge === 'source-deadline') f.issuer.advanceKeyTime(5000);
      if (edge === 'predecessor-expiry') f.si.advance(1);
      if (edge === 'revoke') await f.desk.auth.revokeSession(f.token(predecessor!));
      if (edge === 'rotation') {
        const successor = await f.desk.auth.rotateSession(f.token(predecessor!));
        verify(successor && !!await f.desk.auth.authenticate(successor.token) && !await f.desk.auth.authenticate(f.token(predecessor!)),
          'Exact predecessor was not replaced by the genuine opaque rotation');
      }
      if (edge === 'epoch') f.si.store.advanceEpoch();
      if (edge === 'fence') f.si.store.advanceFence();
      if (edge === 'generation') f.si.store.advanceGeneration('reader');
      if (edge === 'store-token-expiry') crossTokenExpiry = true;
      if (edge === 'retirement') {
        await f.si.retireKeys();
        verify(await hold.closed && f.issuer.keys.pending === 0, 'Retirement did not close the held HTTP response before release');
      }
      expectedRows = rows();
      beforeSubmit = submissions;
      beforeCommit = commits;
    } finally { hold.release(); }
    const sourceFailure = edge === 'source-deadline' || edge === 'retirement';
    const result = await work;
    crossTokenExpiry = false;
    terminal(result, sourceFailure ? 503 : 400, sourceFailure ? unavailable : invalid, true);
    noDisclosure(f.issuer, result, flow.values);
    const storeVeto = ['predecessor-expiry', 'revoke', 'rotation', 'epoch', 'fence', 'generation', 'store-token-expiry'].includes(edge);
    verify(f.si.store.attemptRows().get(id)?.status === (storeVeto ? 'terminal' : 'taken') &&
      submissions === beforeSubmit + Number(storeVeto) && commits === beforeCommit && rows() === expectedRows &&
      f.issuer.keys.requests === gets + 1 && f.issuer.tokens.accepted === exchanges + 1,
    `Wrong issuance boundary, lifecycle rows or retry count: ${edge}`);
    terminal(await f.complete(flow.approval, flow.credential, predecessor), 400, invalid, true);
    verify(f.issuer.keys.requests === gets + 1 && f.issuer.tokens.accepted === exchanges + 1, `Spent callback reopened: ${edge}`);
    if (edge !== 'retirement') {
      f.issuer.setTokenLifetime(3600);
      const positive = await f.login();
      verify((await f.desk.auth.authenticate(f.token(positive)))?.identity.subject === 'reader' && f.issuer.keys.requests === gets + 2,
        `Fresh explicit login did not reach the correct live owner: ${edge}`);
    } else {
      const after = await f.begin();
      terminal(await f.complete(after.approval, after.credential), 503, unavailable, true);
      verify(f.issuer.keys.requests === gets + 1 && f.issuer.tokens.accepted === exchanges + 2 && rows() === expectedRows,
        'Retired source accepted a new read or issued on a later callback');
      const active = await setup(t, { keys: fixedKeys });
      const live = await active.login();
      verify(!!await active.desk.auth.authenticate(active.token(live)), 'Independent active source failed after retirement control');
    }
  }
}));

test('SK5 K.sign-in: bounded key failures spend one attempt without stale fallback', { timeout: 25_000 }, async (t) => sanitized(async () => {
  let issues = 0;
  const f = await setup(t, { keys: fixedKeys, hooks: { before(op) { if (op === 'issue') issues++; } } });
  const original = await f.login();
  const rows = JSON.stringify([...f.si.store.sessionRows()]);
  for (const fault of ['status', 'redirect', 'not-modified', 'partial', 'utf8', 'json', 'shape', 'selector', 'private', 'modulus',
    'duplicate', 'entries', 'headers', 'chunked', 'compressed', 'disconnect', 'timeout', 'upgrade'] as const) {
    f.issuer.selectKeyFault(fault);
    const flow = await f.begin();
    const key = [...f.si.store.attemptRows().keys()].at(-1)!;
    const gets = f.issuer.keys.requests;
    const posts = f.issuer.tokens.requests;
    const read = fault === 'timeout' || fault === 'upgrade' ? f.issuer.holdKeys() : undefined;
    const work = f.complete(flow.approval, flow.credential);
    let started = 0;
    if (read) {
      try {
        await whilePending(read.entered, work, 'Fault control did not reach the real JWKS read');
        started = performance.now();
      } finally { read.release(); }
    }
    const result = await work;
    terminal(result, 503, unavailable, true);
    noDisclosure(f.issuer, result, flow.values);
    if (fault === 'timeout') {
      const elapsed = performance.now() - started;
      await f.issuer.keyActivityEnd;
      verify(elapsed >= 4800 && elapsed < 5750 && f.issuer.keyActivity.chunks >= 10 &&
        f.issuer.keyActivity.closed && f.issuer.keys.pending === 0,
      'Recurring bytes kept the key response open beyond its five-second total deadline');
    }
    if (fault === 'upgrade') {
      verify(read && await read.closed && f.issuer.keys.pending === 0, 'Unexpected JWKS upgrade did not close the owned socket');
    }
    const replay = await f.complete(flow.approval, flow.credential);
    terminal(replay, 400, invalid, true);
    noDisclosure(f.issuer, replay, flow.values);
    verify(f.si.store.attemptRows().get(key)?.status === 'taken' && f.issuer.tokens.requests === posts + 1 &&
      f.issuer.keys.requests === gets + 1 && f.issuer.keys.clean === f.issuer.keys.requests && f.issuer.keys.redirectSink === 0 &&
      issues === 1 && JSON.stringify([...f.si.store.sessionRows()]) === rows &&
      f.issuer.safe([JSON.stringify(f.si.trace), JSON.stringify(f.issuer.keys)], [...flow.values, f.token(original)]),
    `Failed key publication issued, retried, followed a redirect or disclosed data: ${fault}`);
  }
  f.issuer.selectKeyFault();
  const gets = f.issuer.keys.requests;
  const fresh = await f.login();
  verify(Number(issues) === 2 && f.issuer.keys.requests === gets + 1 && !!await f.desk.auth.authenticate(f.token(fresh)),
    'A fresh explicit callback could not recover after the bounded failures');
}));

test('SK6 K.sign-in: key waits preserve owner binding and uncertain issuance', { timeout: 25_000 }, async (t) => sanitized(async () => {
  type Stage = 'before' | 'after';
  let fault: { stage: Stage; op: LifecycleOperation } | undefined;
  const observed: string[] = [];
  function hook(stage: Stage, op: LifecycleOperation) {
    if (op !== 'read') observed.push(`${stage}:${op}`);
    if (stage === fault?.stage && op === fault.op) {
      fault = undefined;
      throw new AuthStorageError(stage === 'before' ? 'unavailable' : 'unknown');
    }
  }
  const f = await setup(t, { keys: fixedKeys, hooks: { before: (op) => hook('before', op), after: (op) => hook('after', op) } });
  const original = await f.begin();
  const hold = f.issuer.holdKeys();
  const callback = f.complete(original.approval, original.credential);
  let foreign: ReturnType<typeof f.si.replaceBinding> | undefined;
  let cookie: string;
  try {
    await whilePending(hold.entered, callback, 'Original store callback did not hold its key response');
    foreign = f.si.replaceBinding();
    const operations = observed.length;
    terminal(await f.complete(original.approval, original.credential), 400, invalid, false);
    verify(observed.length === operations && f.issuer.tokens.requests === 1 && f.issuer.keys.requests === 1 &&
      foreign.store.attemptRows().size === 0 && foreign.store.sessionRows().size === 0,
    'Foreign owner accepted the original envelope before key verification');
    const independent = await f.begin();
    const independentCookie = f.issued(await f.complete(independent.approval, independent.credential));
    verify(foreign.store.sessionRows().size === 1 && f.si.store.sessionRows().size === 0 &&
      !await f.desk.auth.authenticate(f.token(independentCookie)), 'Temporary owner was not independently valid or leaked into the original store');
    hold.release();
    cookie = f.issued(await callback);
    verify(!!await f.desk.auth.authenticate(f.token(cookie)) && f.si.store.sessionRows().size === 1 &&
      foreign.store.sessionRows().size === 1 && Number(f.issuer.keys.requests) === 2,
    'Held callback did not issue exclusively against its original taken context');
  } finally {
    hold.release();
    await foreign?.restore();
  }
  let stored = [...f.si.store.sessionRows().entries()][0]!;
  for (const [stage, op] of [['before', 'take'], ['after', 'take'], ['before', 'issue'], ['after', 'issue']] as const) {
    const flow = await f.begin(cookie);
    const attempt = [...f.si.store.attemptRows().keys()].at(-1)!;
    const gets: number = f.issuer.keys.requests;
    const posts: number = f.issuer.tokens.requests;
    const start = observed.length;
    const keys = op === 'issue' ? f.issuer.holdKeys() : undefined;
    if (!keys) fault = { stage, op };
    const work = f.complete(flow.approval, flow.credential, cookie);
    if (keys) {
      try {
        await whilePending(keys.entered, work, 'Issue uncertainty did not cross real key wait');
        verify(f.si.store.attemptRows().get(attempt)?.status === 'taken' &&
          JSON.stringify(f.si.store.sessionRows().get(stored[0])) === JSON.stringify(stored[1]), 'Key wait mutated its predecessor early');
        fault = { stage, op };
      } finally { keys.release(); }
    }
    const failed = await work;
    terminal(failed, 503, unavailable, true);
    noDisclosure(f.issuer, failed, [...flow.values, f.token(cookie)]);
    const committed = stage === 'after' && op === 'issue';
    const rows = f.si.store.sessionRows();
    const old = rows.get(stored[0]);
    verify(rows.size === 1 && (committed ? !old : JSON.stringify(old) === JSON.stringify(stored[1])) &&
      f.si.store.attemptRows().get(attempt)?.status === (committed ? 'terminal' : stage === 'before' && op === 'take' ? 'pending' : 'taken') &&
      Boolean(await f.desk.auth.authenticate(f.token(cookie))) !== committed,
    `Storage failure changed the known/unknown row effect: ${stage} ${op}`);
    if (!(stage === 'before' && op === 'take')) {
      const replay = await f.complete(flow.approval, flow.credential, cookie);
      terminal(replay, 400, invalid, true);
      noDisclosure(f.issuer, replay, [...flow.values, f.token(cookie)]);
    }
    verify(f.issuer.tokens.requests === posts + Number(op === 'issue') && f.issuer.keys.requests === gets + Number(op === 'issue') &&
      observed.slice(start).filter((item) => item === 'before:issue').length === Number(op === 'issue') &&
      observed.slice(start).filter((item) => item === 'before:take').length === (stage === 'before' && op === 'take' ? 1 : 2) &&
      JSON.stringify([...rows]) === JSON.stringify([...f.si.store.sessionRows()]) &&
      f.issuer.safe([JSON.stringify(f.si.trace), JSON.stringify(f.issuer.keys), JSON.stringify(observed)], [...flow.values, f.token(cookie)]) &&
      f.desk.requests.length === 0, `Storage failure retried, compensated, or retained credentials: ${stage} ${op}`);
    if (committed) stored = [...rows.entries()][0]!;
  }
  const fresh = await f.login();
  verify(!!await f.desk.auth.authenticate(f.token(fresh)) && f.si.store.sessionRows().has(stored[0]) &&
    f.si.store.sessionRows().size === 2, 'Fresh explicit login was unavailable or compensated a committed unknown outcome');
}));
