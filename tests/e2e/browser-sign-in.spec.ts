import { after, before, test, type TestContext } from 'node:test';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { captureDeskSurface, deskLoopback } from '../support/desk-loopback.js';
import { requireQuietSignIn, sanitized, signInTls, startSignInIssuer, verify } from '../support/sign-in-issuer.js';

const help = 'Desk 访问帮助';
const signIn = '使用 Vercel 登录';
const diagnostic = '环境自检（本地）';
const retry = '重新检查入口';
const callback = '/login/callback';
const entry = '/entry';
const consentCopy = '使用 Vercel 登录只请求 openid 权限，仅用于确认你的身份。';
const accessCopy = '登录只确认身份，不会授予访问权限。Desk 会分别核实你的团队资格、你是否在管理员批准的 Desk 名单上，以及所选空间是否对你开放。能否写入，还取决于 Desk 在所选空间是否有执行该操作所需的 Board 写入权限。';
const writerCopy = '本地运行时，Board 将写入记在配置的写入身份名下；这不代表已验证部署版的项目身份。部署后，只有在所选空间允许 Desk 项目执行该操作时，才由该项目将你明确请求且 Desk 支持的操作写入 Board。两种署名都不是你的个人签名。';
let browser: Browser;
let tls: ReturnType<typeof signInTls>;
let closeTls: (() => void) | undefined;

before(async () => sanitized(async () => {
  requireQuietSignIn();
  const executablePath = process.env.DESK_READ_BROWSER ?? '';
  verify(executablePath.startsWith('/'), 'Approved Chrome executable is required');
  tls = signInTls((close) => { closeTls = close; });
  browser = await chromium.launch({ executablePath, env: tls.browserEnv(), args: [
    '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
  ] });
}));
after(async () => sanitized(async () => {
  try { await browser?.close(); }
  finally { closeTls?.(); }
}));

async function setup(t: TestContext) {
  const issuer = await startSignInIssuer((close) => t.after(close), tls);
  const desk = await deskLoopback(t, { entry: true, environment: 'exact-override',
    browserSignIn: { issuer, keys: { mode: 'fixed' } } });
  verify(desk.signIn && desk.entry, 'Missing browser fixture controls');
  const { signIn: observation, entry: controls } = desk;
  controls.selectSpaces([desk.spaces.shared.id]);
  const isDesk = (path: string) => (url: URL) => url.origin === desk.origin && url.pathname === path;
  const isIssuer = (url: URL) => url.origin === issuer.origin && url.pathname === '/oauth/authorize';

  async function enter(page: Page) {
    const response = await page.goto(desk.origin + entry).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('net::ERR_CERT_AUTHORITY_INVALID')) verify(false, 'Chrome did not trust the fixture CA');
      if (message.includes('net::ERR_NAME_NOT_RESOLVED')) verify(false, 'Chrome could not resolve the fixture site');
      verify(false, 'Chrome did not load the fixture-trusted Desk HTTPS entry');
    });
    verify(response?.status() === 200 && isDesk(entry)(new URL(page.url())), 'Browser did not reach composed public entry');
    await heading(page, help);
  }
  async function start(page: Page) {
    const initial = observation.trace.length;
    const approvals = issuer.approvals.requests;
    const codes = issuer.authorizationEvidence().codes;
    const decisions = issuer.decisions.redirects;
    const gets = issuer.keys.requests;
    for (const copy of [consentCopy, accessCopy, writerCopy])
      verify(await page.getByText(copy, { exact: true }).isVisible(), 'Pre-consent disclosure is not visible before keyboard start');
    const submission = page.getByRole('button', { name: signIn, exact: true });
    verify(await submission.evaluate((button) => button instanceof HTMLButtonElement && button.form?.getAttribute('action') === '/login/start' &&
      button.form.method === 'post' && new FormData(button.form).entries().next().done === true), 'Sign-in is not an empty native form');
    const [request] = await Promise.all([
      page.waitForRequest((candidate) => candidate.isNavigationRequest() && candidate.frame() === page.mainFrame() &&
        isIssuer(new URL(candidate.url()))),
      activate(submission, isIssuer),
    ]);
    const scopes = new URL(request.url()).searchParams.getAll('scope');
    verify(request.method() === 'GET' && scopes.length === 1 && scopes[0] === 'openid',
      'Native issuer navigation did not request exactly one identity-only scope');
    verify(page.context().pages().length === 1 && isIssuer(new URL(page.url())), 'Sign-in did not stay in the original tab');
    const traces = observation.trace.slice(initial).filter(({ route }) => route === 'start');
    const native = traces[0];
    verify(traces.length === 1 && native?.status === 303 && native.navigation && native.post && native.empty && native.origin,
      'Desk did not receive one native empty POST with its exact Origin');
    verify(issuer.approvals.requests === approvals + 1 && issuer.approvals.nativeGet === issuer.approvals.requests &&
      issuer.approvals.noReferer === issuer.approvals.requests && issuer.approvals.noDeskCookie === issuer.approvals.requests &&
      (approvals !== 0 || issuer.approvals.noCookie === 1), 'Issuer authorization received a Desk credential or Referer');
    verify(issuer.authorizationEvidence().codes === codes && issuer.decisions.redirects === decisions &&
      issuer.keys.requests === gets && await page.getByRole('link').count() === 0 && await page.locator('input').count() === 0,
    'Consent exposed a callback control or preissued a code');
    const scoped = await page.context().cookies([desk.origin, issuer.origin]);
    const pending = scoped.find(({ name }) => name === '__Host-desk-login');
    const consent = scoped.find(({ name }) => name === '__Host-fixture-consent');
    verify(pending?.domain === new URL(desk.origin).hostname && consent?.domain === new URL(issuer.origin).hostname &&
      [pending, consent].every((cookie) => cookie.secure && cookie.httpOnly && cookie.sameSite === 'Lax' && cookie.path === '/'),
    'Consent and pending cookies were not scoped to their independent HTTPS sites');
  }
  async function decide(page: Page, choice: 'Approve' | 'Decline', arrives: (url: URL) => boolean, keyRead = choice === 'Approve') {
    const { native, redirects } = issuer.decisions;
    const decision = choice === 'Approve' ? 'approve' : 'decline';
    const prior = issuer.decisions[decision];
    const codes = issuer.authorizationEvidence().codes;
    const gets = issuer.keys.requests;
    const button = page.getByRole('button', { name: choice, exact: true });
    verify(await button.evaluate((node, selected) => node instanceof HTMLButtonElement &&
      node.form?.getAttribute('action') === '/oauth/decision' && node.form.method === 'post' &&
      node.name === 'decision' && node.value === selected, decision), 'Issuer decision is not a native same-origin form submit');
    const [request] = await Promise.all([
      page.waitForRequest((candidate) => candidate.isNavigationRequest() && candidate.frame() === page.mainFrame() &&
        isDesk(callback)(new URL(candidate.url()))),
      activate(button, arrives),
    ]);
    const from = request.redirectedFrom();
    const result = await from?.response();
    const exact = isDesk(callback)(new URL(request.url())) && result?.headers().location === request.url();
    const query = new URL(request.url()).searchParams;
    verify(from?.method() === 'POST' && from.url() === issuer.origin + issuer.decisionPath && result?.status() === 303 &&
      exact && request.method() === 'GET' && query.get('iss') === issuer.origin &&
      (decision === 'approve' ? !!query.get('code') && !query.has('error') : !query.has('code') && query.get('error') === 'access_denied') &&
      issuer.decisions.native === native + 1 && issuer.decisions.redirects === redirects + 1 &&
      issuer.decisions[decision] === prior + 1 && page.context().pages().length === 1,
    'Trusted keyboard decision did not follow the issuer response to the exact Desk callback in the original tab');
    if (decision === 'decline') verify(issuer.authorizationEvidence().codes === codes, 'Issuer denial issued a code');
    verify(issuer.keys.requests === gets + Number(keyRead) && issuer.keys.clean === issuer.keys.requests,
      'Native callback did not perform exactly the expected fixed HTTPS key traffic');
  }
  return { issuer, desk, enter, start, decide, isDesk, isIssuer, observation, controls };
}

async function freshPage(width: 1440 | 390) {
  const context = await browser.newContext({ viewport: { width, height: width === 1440 ? 900 : 844 } });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.setDefaultNavigationTimeout(6000);
    return page;
  } catch (error) { await context.close(); throw error; }
}

async function heading(page: Page, title: string) {
  await page.getByRole('heading', { name: title, exact: true }).waitFor();
}

async function activate(control: Locator, arrives: (url: URL) => boolean) {
  const page = control.page();
  await control.waitFor();
  for (let step = 0; step < 30; step++) {
    if (await control.evaluate((node) => node === document.activeElement && node.matches(':focus-visible'))) {
      await Promise.all([page.waitForURL(arrives, { waitUntil: 'load' }), page.keyboard.press('Enter')]).catch(() => {
        verify(false, 'Native keyboard navigation did not reach its expected site and route');
      });
      return;
    }
    await page.keyboard.press('Tab');
  }
  verify(false, 'Native Tab did not reach the expected control with visible focus');
}

async function capture(page: Page, path: string, name: string, width: 1440 | 390) {
  const url = new URL(page.url());
  verify(url.protocol === 'https:' && url.hostname === '127.0.0.1' && url.pathname === path && !url.search && !url.hash,
    'Refusing to capture a transient or non-Desk page');
  await captureDeskSurface(page, `si-${name}-${width}`, width);
}

test('SI W.sign-in: keyboard handoff reaches member and admin entry', { timeout: 30_000 }, async (t) => sanitized(async () => {
  const f = await setup(t);
  for (const [width, subject, path] of [[1440, 'reader', f.desk.urls.shared], [390, 'reviewer', f.desk.urls.shared + '/environment']] as const) {
    const page = await freshPage(width);
    try {
      f.issuer.selectSubject(subject);
      const count = f.observation.trace.length;
      await f.enter(page);
      await capture(page, entry, 'public-help', width);
      await f.start(page);
      await f.decide(page, 'Approve', f.isDesk(path));
      const traces = f.observation.trace.slice(count);
      const received = traces.filter(({ route }) => route === 'callback');
      const approved = received[0];
      verify(received.length === 1 && approved?.status === 303 && approved.get && approved.navigation && approved.pending && !approved.session,
        'Native HTTPS callback did not bring its pending browser cookie alone');
      verify(traces.some((item) => item.route === 'entry' && item.get && item.navigation && item.session && !item.pending && item.status === 303),
        'The actual issued cookie did not reach the independently authorizing entry route');
      if (subject === 'reader') {
        await heading(page, f.desk.spaces.shared.title);
        await page.locator(`a[href="${f.desk.urls.finished}"]`).waitFor();
        verify(await page.getByRole('link', { name: diagnostic }).count() === 0, 'Member saw the admin diagnostic control');
        await capture(page, path, 'member-space', width);
        await capture(page, path, 'member-space', 390);
      } else {
        await heading(page, diagnostic);
        const permissions = (await page.locator('[data-permission] dd').allTextContents()).join('|');
        verify(permissions === '本次报告允许|本次报告不允许|本次报告不允许|本次报告不允许', 'Admin diagnostic did not preserve exact Board permissions');
        const summary = page.getByText('技术详情', { exact: true });
        await summary.press('Enter');
        const writer = await f.observation.writer.me();
        const technical = await page.locator('details[open]').innerText();
        verify(technical.includes(writer.actor) && technical.includes(writer.principal), 'Admin view did not identify the actual project writer');
        await capture(page, path, 'admin-diagnostic', width);
        await capture(page, path, 'admin-diagnostic', 1440);
      }
      verify(page.context().pages().length === 1 && await page.getByRole('button', { name: signIn }).count() === 0,
        'Protected destination exposed a sign-in control or new tab');
    } finally { await page.context().close(); }
  }
  const challenges = f.issuer.authorizationEvidence();
  verify(challenges.challenges === 2 && challenges.s256, 'Independent native starts did not issue distinct S256 challenges');
  verify(f.issuer.tokens.accepted === 2 && f.desk.writeCalls.length === 0 && f.desk.requests.length === 0,
    'Browser sign-in did not use two real code exchanges or retained a raw Desk trace');
}));

test('SI W.sign-in: denial and retry preserve identity-only access', { timeout: 30_000 }, async (t) => sanitized(async () => {
  const f = await setup(t);
  const page = await freshPage(390);
  try {
    await f.enter(page);
    await f.start(page);
    const stored = [...f.observation.store.attemptRows().entries()].at(-1);
    verify(stored?.[1].status === 'pending', 'Consent did not leave a pending attempt');
    await Promise.all([page.waitForURL(f.isDesk(entry)), page.goBack()]);
    verify(f.observation.store.attemptRows().get(stored[0])?.status === 'pending' &&
      f.observation.store.attemptRows().get(stored[0])?.expiresAt === stored[1].expiresAt, 'Native back spent or extended the attempt');
    await f.start(page);
    verify(f.observation.store.attemptRows().get(stored[0])?.status === 'taken', 'Native explicit restart did not abandon its prior pending attempt');
    await f.decide(page, 'Decline', f.isDesk(callback));
    await heading(page, '未完成登录');
    verify(f.observation.trace.some((item) => item.route === 'callback' && item.status === 200 && item.pending && item.navigation) &&
      f.issuer.tokens.requests === 0 && f.observation.store.sessionRows().size === 0, 'Browser denial made a token request or issued a session');
    await activate(page.getByRole('link', { name: retry, exact: true }), f.isDesk(entry));
    await heading(page, help);
    await f.start(page);
    f.controls.observeReader(null);
    await f.decide(page, 'Approve', f.isDesk(entry));
    await heading(page, '当前无法进入此 Desk');
    verify(f.observation.trace.some((item) => item.route === 'entry' && item.status === 403 && item.session && !item.pending) &&
      f.issuer.tokens.accepted === 1 && f.observation.store.sessionRows().size === 1 && f.desk.writeCalls.length === 0,
    'Successful login substituted for independent team eligibility');
    verify(await page.getByRole('button', { name: signIn }).count() === 0, 'Eligibility denial exposed a sign-in form for a live session');
    for (const copy of [accessCopy, writerCopy])
      verify(await page.getByText(copy, { exact: true }).isVisible(), 'Eligibility denial did not explain the identity-only boundary');
    const main = page.getByRole('main');
    const denied = await main.innerText();
    verify(await main.locator('form, a[href^="/spaces/"], [data-csrf], [data-role-csrf]').count() === 0 &&
      !denied.includes(consentCopy) && !denied.includes(f.desk.spaces.shared.title) &&
      !denied.includes(f.desk.spaces.restricted.title) && !denied.includes(f.desk.values.secretTitle),
    'Eligibility denial disclosed a protected destination or field');
    await capture(page, entry, 'identity-only-denied', 390);
    await capture(page, entry, 'identity-only-denied', 1440);
  } finally { await page.context().close(); }
}));

test('SI W.sign-in: callback cookies and expired attempts fail closed', { timeout: 30_000 }, async (t) => sanitized(async () => {
  const f = await setup(t);
  const original = await freshPage(1440);
  try {
    await f.enter(original);
    await f.start(original);
    const separate = await freshPage(390);
    try {
      const authorize = new URL(original.url());
      verify(f.isIssuer(authorize), 'Consent is not on the isolated issuer');
      await separate.goto(authorize.href);
      await f.decide(separate, 'Approve', f.isDesk(callback), false);
      await heading(separate, '登录未完成或已过期');
      verify(f.observation.trace.some((item) => item.route === 'callback' && item.status === 400 && !item.pending && item.navigation) &&
        f.issuer.tokens.requests === 0 && [...f.observation.store.attemptRows().values()].every(({ status }) => status === 'pending'),
      'Callback without the browser binding consumed an attempt');
    } finally { await separate.context().close(); }
    f.observation.advance(600);
    await f.decide(original, 'Approve', f.isDesk(callback), false);
    await heading(original, '登录未完成或已过期');
    verify(f.observation.trace.some((item) => item.route === 'callback' && item.status === 400 && item.pending && item.navigation) &&
      f.issuer.tokens.requests === 0 && f.observation.store.sessionRows().size === 0 &&
      [...f.observation.store.attemptRows().values()].every(({ status }) => status === 'terminal'),
    'Expired callback exchanged, issued, or failed to burn its matching attempt');
    await activate(original.getByRole('link', { name: retry, exact: true }), f.isDesk(entry));
    await heading(original, help);
    const trace = f.observation.trace.filter(({ route }) => route === 'entry').at(-1);
    verify(trace?.status === 200 && !trace.pending && !trace.session, 'Terminal expiry did not clear only the pending browser cookie');
    await f.start(original);
    await f.decide(original, 'Approve', f.isDesk(f.desk.urls.shared));
    await heading(original, f.desk.spaces.shared.title);
    verify(f.issuer.tokens.accepted === 1, 'Fresh explicit start did not recover after expiry');
  } finally { await original.context().close(); }
}));
