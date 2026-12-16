import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { request, type IncomingMessage } from 'node:http';
import { test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { Script } from 'node:vm';
import { BoardError, type MessageView } from '@vercel/board';
import { reconcileLocalBoard } from '../../src/server/board/events.js';
import type { CommandPhase } from '../../src/server/board/local-requests.js';
import { deskSessionCookie } from '../../src/server/desk-routes.js';
import { commandFrame, connectFixture, deliveryName, deskLoopback, type FixtureFile } from '../support/desk-loopback.js';

async function responseView(response: Response) {
  const headers = new Headers(response.headers);
  headers.delete('date');
  return { status: response.status, headers: [...headers], html: await response.text() };
}

// TypeScript does not parse the classic scripts emitted inside HTML templates.
function checkRenderedScripts(html: string, count: number) {
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gu)];
  assert.equal(scripts.length, count);
  for (const [, source] of scripts) new Script(source!);
}

type RecoveryWire = { status: number; headers: [string, string][]; html: string };
const homeRecord = '<hr hidden id="desk-home-complete-v1">';
const homeEnd = '\n' + homeRecord;
function recoveryWire(wire: RecoveryWire, state: string, path: string, retryAfter?: string) {
  assert.equal(wire.status, state === 'ready' ? 200 : state === 'throttled' ? 429 : 503);
  assert(wire.html.endsWith(homeEnd));
  assert.equal(wire.html.split(homeRecord).length, 2);
  assert.match(wire.html, new RegExp(`id="home-surface" data-state="${state}"`));
  assert(wire.html.includes(`data-url="${path.replaceAll('&', '&amp;')}"`));
  const context = /data-context="([0-9a-f]{64})"/u.exec(wire.html)?.[1];
  assert(context);
  const headers = new Headers(wire.headers);
  assert.match(headers.get('content-security-policy') ?? '', /connect-src 'self'/u);
  assert.equal(headers.get('retry-after'), retryAfter ?? null);
  if (state !== 'ready') assert.doesNotMatch(wire.html, /<nav\b|<select\b|<textarea\b|class="count"|没有等你的事|没有请求|private upstream/);
  return context;
}

function nonRecoveryWire(wire: RecoveryWire) {
  assert.doesNotMatch(wire.html, /data-context=|desk-home-complete-v1/u);
  const headers = new Headers(wire.headers);
  assert.doesNotMatch(headers.get('content-security-policy') ?? '', /connect-src/u);
  assert.equal(headers.get('retry-after'), null);
}

const navigation = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
const replayMarker = '?desk-read-retry=1';

// Fetch sets its own Sec-Fetch-Mode; use the loopback HTTP listener for exact navigation metadata.
async function documentGet(origin: string, path: string, token: string | null, metadata: Record<string, string> = navigation) {
  const { promise, resolve, reject } = Promise.withResolvers<IncomingMessage>();
  request(origin + path, { headers: { ...metadata, ...(token !== null && { cookie: `${deskSessionCookie}=${token}` }) } }, resolve)
    .once('error', reject).end();
  const incoming = await promise;
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headersDistinct))
    if (name !== 'date') for (const item of value ?? []) headers.append(name, item);
  const chunks: Buffer[] = [];
  for await (const chunk of incoming) chunks.push(chunk as Buffer);
  return { status: incoming.statusCode!, headers: [...headers], html: Buffer.concat(chunks).toString() };
}

function ordinaryRetryWire(wire: RecoveryWire, status: 429 | 503, path: string, delay?: number, retryAfter?: string) {
  assert.equal(wire.status, status);
  const headers = new Headers(wire.headers);
  assert.equal(headers.get('cache-control'), 'private, no-store');
  assert.equal(headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(headers.get('referrer-policy'), 'no-referrer');
  assert.equal(headers.get('set-cookie'), null);
  assert.equal(headers.get('location'), null);
  assert.equal(headers.get('retry-after'), retryAfter ?? null);
  const csp = headers.get('content-security-policy')!;
  assert.doesNotMatch(csp, /connect-src/u);
  assert.match(csp, /base-uri 'none'; frame-ancestors 'none'; form-action 'none'/u);
  assert.match(wire.html, status === 429 ? /Board 让我们稍等一下/u : /暂时无法读取/u);
  assert.match(wire.html, /稍后可用浏览器刷新[\s\S]*<a class="back" href="\/">回到首页<\/a>/u);
  assert.doesNotMatch(wire.html, /<nav\b|<form\b|class="count"|download|protected-surface|data-csrf|data-context|desk-home-complete-v1|private upstream/u);
  const scripts = [...wire.html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gu)];
  if (delay === undefined) {
    assert.equal(scripts.length, 0);
    assert.match(csp, /script-src 'none'/u);
    return;
  }
  assert.equal(scripts.length, 1);
  const [, attrs, script] = scripts[0]!;
  assert.equal(attrs, ` id="desk-read-retry" data-path="${path}" data-seconds="${delay}"`);
  const digest = createHash('sha256').update(script!).digest('base64');
  assert.equal(/(?:^|; )script-src ([^;]+)/u.exec(csp)?.[1], `'sha256-${digest}'`);
  assert.match(wire.html, /<hr hidden id="desk-read-retry-complete"><\/body><\/html>$/u);
}

test('D31 S1.read-retry K.routes: selected navigation uses remaining qualified delay, hold, zero, and local fallback', async (t) => {
  const f = await deskLoopback(t, { readRecovery: true });
  const { origin, urls, tokens, spaces } = f;
  const token = tokens.reader;
  let seconds: number | undefined = 4;
  f.setOperationFault(({ channel, kind }, trace) => {
    if (trace && channel === spaces.shared.id && kind === 'poll')
      throw new BoardError('rate_limited', 'private upstream hold', 429, seconds === undefined ? undefined : { retryAfter: seconds });
  });
  const hold = f.pauseRequestLookup(({ path }) => path === urls.shared, 2);
  const pending = documentGet(origin, urls.shared, token);
  try {
    await entered(hold);
    const trace = await hold.entered;
    assert.deepEqual(trace.auth.map((read) => read.token), [token, token]);
    assert.deepEqual(trace.operations.map(({ kind, channel }) => [kind, channel]), [['poll', spaces.shared.id]]);
    f.advanceRead(1250);
  } finally { hold.release(); }
  ordinaryRetryWire(await pending, 429, urls.shared, 3, '3');

  const marked = urls.shared + replayMarker;
  ordinaryRetryWire(await documentGet(origin, marked, token), 429, urls.shared, undefined, '3');
  assert.deepEqual(f.requests.at(-1)!.operations, [], 'the same-reader hold prevents early SDK calls');
  assert.deepEqual(f.requests.at(-1)!.auth.map((read) => read.token), [token, token]);
  f.advanceRead(2750);
  ordinaryRetryWire(await documentGet(origin, marked, token), 429, urls.shared, undefined, '4');
  assert.deepEqual(f.requests.at(-1)!.operations.map(({ kind }) => kind), ['poll'], 'permanent fault at the next real acquisition');
  f.advanceRead(4000);

  seconds = 2;
  const zero = f.pauseRequestLookup(({ path }) => path === urls.active, 2);
  const exact = documentGet(origin, urls.active, token);
  try { await entered(zero); f.advanceRead(2000); }
  finally { zero.release(); }
  ordinaryRetryWire(await exact, 429, urls.active, 1, '0');
  seconds = undefined;
  ordinaryRetryWire(await documentGet(origin, urls.active, token), 429, urls.active, 1);
  assert.deepEqual(f.requests.at(-1)!.operations.map(({ kind }) => kind), ['poll']);
  ordinaryRetryWire(await documentGet(origin, urls.active, token), 429, urls.active, 1);
  assert.deepEqual(f.requests.at(-1)!.operations, []);
  f.advanceRead(1000);
  seconds = 999_999;
  ordinaryRetryWire(await documentGet(origin, urls.shared, token), 429, urls.shared, seconds, String(seconds));
});

test('D31 S1.read-retry K.routes: only real selected 503 and canonical top-level documents qualify', async (t) => {
  const f = await deskLoopback(t, { readRecovery: true, connect: true, agents: true });
  const { origin, urls, tokens, spaces } = f;
  const token = tokens.reader;
  const missing = await documentGet(origin, '/absent', token);
  const unavailable = (status: number) => new BoardError('backend_unavailable', 'private upstream transport detail', status);
  f.setOperationFault(({ kind }) => { if (kind === 'poll') throw unavailable(502); });
  const generic = await documentGet(origin, urls.active, token);
  assert.equal(generic.status, 503);
  nonRecoveryWire(generic);
  assert.doesNotMatch(generic.html, /desk-read-retry/u);
  f.setOperationFault(({ kind }) => { if (kind === 'poll') throw unavailable(503); });
  for (const path of [urls.shared, urls.active]) {
    ordinaryRetryWire(await documentGet(origin, path, token), 503, path, 1);
    const trace = f.requests.at(-1)!;
    assert.deepEqual(trace.auth.map((read) => read.token), [token, token]);
    assert.deepEqual(trace.operations.map(({ kind, channel }) => [kind, channel]), [['poll', spaces.shared.id]]);
    ordinaryRetryWire(await documentGet(origin, path + replayMarker, token), 503, path);
  }
  for (const [path, headers] of [
    [urls.active, {}], [urls.active, { 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' }],
    [urls.active, { ...navigation, 'sec-fetch-dest': 'iframe' }],
    [urls.active, { ...navigation, 'sec-purpose': 'prefetch' }],
    [`${urls.active}?unrelated=1`, navigation], [`${urls.active}${replayMarker}&x=1`, navigation],
    [`${urls.shared}/requests/9999999999999999`, navigation],
    [urls.setup, navigation], [f.agents!.urls.assistants, navigation], [f.agents!.urls.guide, navigation],
  ] as [string, Record<string, string>][]) {
    const viewer = path === f.agents!.urls.assistants ? f.agents!.tokens.list :
      path === f.agents!.urls.guide ? f.agents!.tokens.instruction : token;
    assert.deepEqual(await documentGet(origin, path, viewer, headers), generic, path);
  }
  assert.deepEqual(await documentGet(origin, urls.restricted.replace('%2F', '%2f'), tokens.reviewer), missing);
  const home = await documentGet(origin, '/', token);
  recoveryWire(home, 'unavailable', '/');
  assert.doesNotMatch(home.html, /desk-read-retry/u);
  assert.deepEqual(await documentGet(origin, urls.active, null), missing);
  f.setOperationFault();
  for (const path of [urls.wrongSpace, `${urls.shared}/requests/999999`, `${urls.active}/attachments/unissued`])
    assert.deepEqual(await documentGet(origin, path, token), missing);
  f.changeFault('stale');
  const stale = await documentGet(origin, urls.shared, token);
  assert.equal(stale.status, 503);
  assert.match(stale.html, /暂时无法确认最新内容/u);
  nonRecoveryWire(stale);
  assert.doesNotMatch(stale.html, /desk-read-retry/u);
});

test('D31 S1.read-retry K.routes: second original-cookie lookup, current witness and optional acquisition fences', async (t) => {
  const f = await deskLoopback(t, { readRecovery: true, dependencies: true });
  const { origin, urls, spaces, tokens } = f;
  const token = tokens.reader;
  const missing = await documentGet(origin, '/absent', token);
  const fault = new BoardError('backend_unavailable', 'private upstream terminal fault', 503);
  const dependency = f.dependencies!.combined;
  f.setOperationFault(({ kind, channel }) => { if (kind === 'poll' && channel === spaces.empty.id) throw fault; });
  const optional = await documentGet(origin, dependency.path, tokens.reviewer);
  assert.equal(optional.status, 200);
  assert.doesNotMatch(optional.html, /desk-read-retry|private upstream/u);
  assert(f.requests.at(-1)!.operations.some(({ kind, channel }) => kind === 'poll' && channel === spaces.empty.id));
  const failSelection = () => f.setOperationFault(({ kind, channel }) => {
    if (kind === 'poll' && channel === spaces.shared.id) throw fault;
  });
  failSelection();
  const brokenLookup = f.pauseRequestLookup(({ path }) => path === urls.active, 2, true);
  const indeterminate = documentGet(origin, urls.active, token);
  try { await entered(brokenLookup); } finally { brokenLookup.release(); }
  const generic = await indeterminate;
  assert.equal(generic.status, 503);
  nonRecoveryWire(generic);
  assert.doesNotMatch(generic.html, /desk-read-retry/u);

  const old = f.pauseRequestLookup(({ path }) => path === urls.active, 2);
  const superseded = documentGet(origin, urls.active, token);
  try {
    await entered(old);
    f.setOperationFault();
    assert.equal((await documentGet(origin, urls.active + replayMarker, token)).status, 200);
  } finally { old.release(); }
  assert.deepEqual(await superseded, generic);

  failSelection();
  const withdrawn = f.pauseRequestLookup(({ path }) => path === urls.active, 2);
  const revoked = documentGet(origin, urls.active, token);
  try {
    await entered(withdrawn);
    assert.deepEqual((await withdrawn.entered).auth.map((read) => read.token), [token, token]);
    f.removeReaderMembership();
  } finally { withdrawn.release(); }
  assert.deepEqual(await revoked, missing);
  const offset = f.operations.length;
  assert.deepEqual(await documentGet(origin, urls.active + replayMarker, token), missing);
  f.expireSessions();
  assert.deepEqual(await documentGet(origin, urls.active, tokens.reviewer), missing);
  assert.equal(f.operations.length, offset);
});

test('D31 S1.read-retry K.routes: optional 429 shares cooldown but cannot grant a document retry', async (t) => {
  const f = await deskLoopback(t, { readRecovery: true, dependencies: true });
  const { origin, urls, spaces, tokens } = f;
  const combined = f.dependencies!.combined.path;
  const token = tokens.reviewer;
  const fault = new BoardError('rate_limited', 'private upstream optional hold', 429, { retryAfter: 3 });
  f.setOperationFault(({ kind, channel }, trace) => {
    if (trace?.path === combined && kind === 'poll' && channel === spaces.empty.id) throw fault;
  });
  const optional = await documentGet(origin, combined, token);
  assert.equal(optional.status, 200);
  assert.doesNotMatch(optional.html, /desk-read-retry|private upstream/u);
  assert(f.requests.at(-1)!.operations.some(({ kind, channel }) => kind === 'poll' && channel === spaces.empty.id));

  const held = await documentGet(origin, urls.empty, token);
  assert.equal(held.status, 429);
  nonRecoveryWire(held);
  assert.doesNotMatch(held.html, /desk-read-retry|private upstream/u);
  assert.deepEqual(f.requests.at(-1)!.operations, []);
  assert.deepEqual(f.requests.at(-1)!.auth.map((read) => read.token), [token, token]);

  f.advanceRead(3000);
  f.setOperationFault(({ kind, channel }, trace) => {
    if (trace?.path === urls.empty && kind === 'poll' && channel === spaces.empty.id) throw fault;
  });
  ordinaryRetryWire(await documentGet(origin, urls.empty, token), 429, urls.empty, 3, '3');
  assert.deepEqual(f.requests.at(-1)!.operations.map(({ kind, channel }) => [kind, channel]), [['poll', spaces.empty.id]]);
  f.advanceRead(1000);
  ordinaryRetryWire(await documentGet(origin, urls.empty, token), 429, urls.empty, 2, '2');
  assert.deepEqual(f.requests.at(-1)!.operations, []);
});

test('renders only exact-space authorized tasks, counts, notes and observed facts before serialization', async (t) => {
  const f = await deskLoopback(t);
  const { sdk, urls, spaces, tokens, values } = f;
  assert.equal((await sdk.tasks.list({ channel: spaces.restricted.id, state: 'all' })).tasks[0]?.message.text, values.secretTitle);
  const home = await responseView(await f.get('/', tokens.reader));
  assert.equal(home.status, 200);
  assert(home.headers.some(([name, value]) => name === 'cache-control' && value === 'private, no-store'));
  assert.match(home.html, /等你处理 <span class="count">1<\/span>/);
  assert.match(home.html, /看板 <span class="count">4<\/span>/);
  assert(home.html.includes(values.progressText) && home.html.includes(values.reason));
  assert(home.html.includes('校对&lt;span data-escape-check&gt;移动端&lt;/span&gt;标题'));
  for (const forbidden of [values.secretTitle, values.secretBody, urls.secret, urls.restricted, spaces.restricted.title,
    spaces.noRights.title, values.noteText, values.actor, '没有 Board 权限的标题', '受限等待原因']) {
    assert(!home.html.includes(forbidden), forbidden);
  }
  assert(!f.channels.includes(spaces.restricted.id) && !f.channels.includes(spaces.noRights.id));

  const scoped = await responseView(await f.get(urls.shared, tokens.reviewer));
  assert.equal(scoped.status, 200);
  assert(!scoped.html.includes(values.secretTitle));
  assert.match(scoped.html, /看板 <span class="count">4<\/span>/);
  const privileged = await responseView(await f.get('/', tokens.reviewer));
  assert.equal(privileged.status, 200);
  assert.match(privileged.html, /等你处理 <span class="count">2<\/span>/);
  assert.match(privileged.html, /看板 <span class="count">5<\/span>/);
  assert(privileged.html.includes(values.secretTitle));
  assert(!privileged.html.includes(values.secretBody));
  assert((await (await f.get(urls.secret, tokens.reviewer)).text()).includes(values.secretBody));

  const completed = await responseView(await f.get(urls.finished, tokens.reader));
  assert.equal(completed.status, 200);
  assert.match(completed.html, /<h2>结果<\/h2>.*已用真实导出文件验证中文正常。/s);
  assert.match(completed.html, /<details><summary>1 条工作笔记<\/summary>.*仅供项目成员查阅的验证步骤。/s);
  assert.match(completed.html, /<strong>回复<\/strong>.*未分类回复，不是进度或结果。/s);
  assert(!home.html.includes(values.attachment.name) && !scoped.html.includes(values.attachment.name));
  assert(completed.html.includes(values.attachment.name));
  const destinations = [...completed.html.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
  for (const needed of ['#main', '/', urls.shared, urls.empty]) assert(destinations.includes(needed), needed);
  const href = issuedFiles(completed.html)[0]!;
  assert.equal(new URL(href, f.origin).pathname,
    `${urls.finished}/messages/${values.attachedReply.id}/attachments/${values.attachment.id}`);
  assert.deepEqual(Buffer.from(await (await f.get(href, tokens.reader)).arrayBuffer()), Buffer.from('A'));
  assert.doesNotMatch(completed.html, /<(?:form|button|iframe)\b|EventSource|WebSocket/);
  const blocked = await responseView(await f.get(urls.blocked, tokens.reader));
  assert.equal(blocked.status, 200);
  assert.match(blocked.html, /<h2>等待原因<\/h2>.*结算失败时是否自动重试？/s);
  assert.doesNotMatch(blocked.html, /<(?:form|button)\b/);
  assert.equal((await f.get(urls.blocked, tokens.reader, { method: 'POST' })).status, 405);
  assert.equal((await sdk.thread(values.waiting)).message.task?.state, 'waiting');
  assert.equal((await sdk.thread(values.finished)).message.task?.state, 'completed');

  const empty = await responseView(await f.get(urls.empty, tokens.reader));
  assert.equal(empty.status, 200);
  assert(empty.html.includes('这个空间还没有请求'));
  const draftOnly = await responseView(await f.get('/', tokens.empty));
  assert.equal(draftOnly.status, 200);
  assert.match(draftOnly.html, /看板 <span class="count">0<\/span>/);
  assert.match(draftOnly.html, /<textarea id="draft"/);
  assert.doesNotMatch(draftOnly.html, /<form\b|type="submit"/);
});

test('denies missing, denied, wrong-space and revoked reads without observable protected metadata', async (t) => {
  const f = await deskLoopback(t);
  const { auth, urls, tokens, values } = f;
  const missing = await responseView(await f.get('/spaces/absent/requests/999999', tokens.reader));
  assert.equal(missing.status, 404);
  for (const path of ['/spaces/absent', urls.restricted, urls.noRights, urls.secret, urls.wrongSpace,
    `${urls.shared}/requests/999999`, '/spaces/work%2frestricted-case', '/spaces/work/restricted-case', '/spaces/%']) {
    assert.deepEqual(await responseView(await f.get(path, tokens.reader)), missing, path);
  }
  const ambient = { headers: { 'x-user': 'reviewer', 'x-team-member': 'true', 'x-role': 'admin', authorization: `Bearer ${tokens.reviewer}` } };
  assert.deepEqual(await responseView(await f.get(urls.secret, undefined, ambient)), missing);
  assert.deepEqual(await responseView(await f.get('/', 'wrong-token')), missing);
  assert(missing.html.includes('找不到这个页面') && !missing.html.includes(values.secretTitle));
  assert.equal((await f.get(urls.secret, tokens.reviewer)).status, 200);
  const encoded = await responseView(await f.get(urls.restricted, tokens.reviewer));
  assert.equal(encoded.status, 200);
  assert(encoded.html.includes(values.secretTitle) && encoded.html.includes(urls.secret));
  for (const path of ['/spaces/work%2frestricted-case', '/spaces/work/restricted-case']) {
    assert.deepEqual(await responseView(await f.get(path, tokens.reviewer)), missing);
  }

  const barrier = f.pauseRead(f.spaces.restricted.id);
  const inFlight = f.get(urls.secret, tokens.reviewer);
  try {
    await entered(barrier);
    f.revokeRestricted();
  } finally { barrier.release(); }
  assert.deepEqual(await responseView(await inFlight), missing);
  assert.ok(await auth.authenticate(tokens.reviewer));
  assert.deepEqual(await responseView(await f.get(urls.secret, tokens.reviewer)), missing);
  const after = await responseView(await f.get('/', tokens.reviewer));
  assert.equal(after.status, 200);
  assert.match(after.html, /等你处理 <span class="count">1<\/span>/);
  assert(!after.html.includes(values.secretTitle) && !after.html.includes(urls.restricted));
  f.removeReader();
  assert.ok(await auth.authenticate(tokens.reader));
  assert.deepEqual(await responseView(await f.get('/', tokens.reader)), missing);
  assert.deepEqual(await responseView(await f.get(urls.finished, tokens.reader)), missing);
});

test('does not serialize a prior snapshot, phantom empty/counts or raw provider errors on an uncertain read', async (t) => {
  const f = await deskLoopback(t);
  const { tokens, urls } = f;
  assert.equal((await f.get(urls.shared, tokens.reader)).status, 200);
  for (const [fault, code, message] of [
    ['stale', 503, '暂时无法确认最新内容'], ['unavailable', 503, '暂时无法读取'],
    ['not-visible', 404, '找不到这个页面'], ['throttled', 429, 'Board 让我们稍等一下'],
  ] as const) {
    f.changeFault(fault);
    const page = await responseView(await f.get(urls.shared, tokens.reader));
    assert.equal(page.status, code);
    assert(page.html.includes(message));
    assert.doesNotMatch(page.html, /class="count"|没有请求|private upstream|正在验证窄屏布局/);
  }
  assert.equal((await f.get(urls.empty, tokens.reader)).status, 429);
});

async function entered<T>(barrier: { entered: Promise<T> }) {
  return Promise.race([
    barrier.entered,
    once(AbortSignal.timeout(3_000), 'abort').then(() => assert.fail('Board barrier not entered')),
  ]);
}

test('rejects unrelated same-channel Board revisions and policy scope mismatches before any acquisition', async (t) => {
  const f = await deskLoopback(t);
  const { tokens, urls } = f;
  const missing = await responseView(await f.get('/spaces/absent', tokens.reader));
  assert.equal((await f.get(urls.shared, tokens.reader)).status, 200);
  f.calls.length = 0;
  await f.selectUnrelatedBoardRevision();
  assert.deepEqual(await responseView(await f.get('/', tokens.reader)), missing);
  assert.deepEqual(await responseView(await f.get(urls.finished, tokens.reader)), missing);
  assert.deepEqual(f.calls, []);
  f.renewBoardWithoutDisplay();
  f.changePolicyBoardId();
  assert.deepEqual(await responseView(await f.get(urls.shared, tokens.reader)), missing);
  assert.deepEqual(f.calls, []);
});

test('ignores stale reply annotations and does not reuse display observations across Board revisions', async (t) => {
  const f = await deskLoopback(t);
  const { tokens, urls } = f;
  const before = await responseView(await f.get(urls.finished, tokens.reader));
  assert.equal(before.status, 200);
  assert.match(before.html, /<summary>1 条工作笔记<\/summary>/);
  const revised = '已更新的回复应作为普通回复显示。';
  await f.editFixtureNote(revised);
  const changed = await responseView(await f.get(urls.finished, tokens.reader));
  assert.equal(changed.status, 200);
  assert.match(changed.html, /<strong>回复<\/strong>[^<]*<time\b[^>]*>[^<]*<\/time>\s*<p class="copy">已更新的回复应作为普通回复显示。<\/p>/);
  assert.doesNotMatch(changed.html, /<details>|仅供项目成员查阅的验证步骤/);
  assert.match(changed.html, /<strong>计划<\/strong>/);
  f.renewBoardWithoutDisplay();
  const renewed = await responseView(await f.get(urls.finished, tokens.reader));
  assert.equal(renewed.status, 200);
  assert.doesNotMatch(renewed.html, /<strong>计划<\/strong>|布局助手/);
  assert.match(renewed.html, /先复现，再验证修复。/);
});

for (const revoked of ['roster', 'session', 'Board rights'] as const) {
  test(`Home stops before the next space when ${revoked} changes during the first acquisition`, async (t) => {
    const f = await deskLoopback(t);
    const { auth, spaces, tokens, urls } = f;
    const missing = await responseView(await f.get('/spaces/absent', tokens.reader));
    const before = await responseView(await f.get('/', tokens.reader));
    assert.equal(before.status, 200);
    assert(f.channels.includes(spaces.empty.id), 'reader was entitled to a later space');
    f.channels.length = 0;
    const barrier = f.pauseRead(spaces.shared.id);
    const inFlight = f.get('/', tokens.reader);
    try {
      await entered(barrier);
      if (revoked === 'roster') f.removeReader();
      else if (revoked === 'session') await auth.revokeSession(tokens.reader);
      else f.revokeSharedRights();
    } finally { barrier.release(); }
    assert.deepEqual(await responseView(await inFlight), missing);
    assert.deepEqual([...new Set(f.channels)], [spaces.shared.id]);
    assert.equal(await auth.authenticate(tokens.reader) !== undefined, revoked !== 'session');
    assert.deepEqual(await responseView(await f.get(urls.shared, tokens.reader)), missing);
    if (revoked === 'Board rights') assert.equal((await f.get(urls.empty, tokens.reader)).status, 200);
  });
}

test('distinguishes whole-space denial from failure of a selected detail in a nonempty Home', async (t) => {
  const f = await deskLoopback(t);
  const { spaces, tokens, urls, values } = f;
  const missing = await responseView(await f.get('/spaces/absent', tokens.reviewer));
  const full = await responseView(await f.get('/', tokens.reviewer));
  assert.equal(full.status, 200);
  assert.match(full.html, /看板 <span class="count">5<\/span>/);
  f.denyDetail(values.secret);
  const uncertain = await responseView(await f.get('/', tokens.reviewer));
  recoveryWire(uncertain, 'unavailable', '/');
  assert.equal(uncertain.status, 503);
  assert.match(uncertain.html, /暂时无法读取/);
  assert.doesNotMatch(uncertain.html, /<nav\b|class="count"|没有请求|没有等你的事|private upstream/);
  for (const omitted of [values.secretTitle, values.readyTitle, values.progressText, urls.shared, urls.restricted]) {
    assert(!uncertain.html.includes(omitted), omitted);
  }
  const sameSpaceMissing = `${urls.restricted}/requests/999999`;
  const denied = await responseView(await f.get(urls.secret, tokens.reviewer));
  assert.deepEqual(denied, missing);
  assert.deepEqual(await responseView(await f.get(sameSpaceMissing, tokens.reviewer)), denied);
  assert.equal((await f.get(urls.shared, tokens.reviewer)).status, 200);
  f.denyDetail(undefined);
  f.changeFault('unavailable');
  const explicitUnavailable = await responseView(await f.get(urls.secret, tokens.reviewer));
  assert.equal(explicitUnavailable.status, 503);
  nonRecoveryWire(explicitUnavailable);
  f.changeFault('selection-unavailable');
  assert.deepEqual(await responseView(await f.get(sameSpaceMissing, tokens.reviewer)), explicitUnavailable);
  f.changeFault(undefined);
  f.denyChannel(spaces.restricted.id);
  const remaining = await responseView(await f.get('/', tokens.reviewer));
  assert.equal(remaining.status, 200);
  assert.match(remaining.html, /看板 <span class="count">4<\/span>/);
  assert.match(remaining.html, /等你处理 <span class="count">1<\/span>/);
  assert(!remaining.html.includes(urls.restricted));
  assert.deepEqual(await responseView(await f.get(urls.restricted, tokens.reviewer)), missing);
});

test('qualifies absence only when overlapping adjacent summary heads agree, without acquiring detail', async (t) => {
  const f = await deskLoopback(t);
  const { sdk, source, spaces, urls, tokens, values, calls } = f;
  const { older } = await sdk.threads({ channel: spaces.shared.id, limit: 1 });
  const adjacent = (await sdk.threads({ channel: spaces.restricted.id })).threads
    .find(({ message }) => message.id === values.secret);
  assert(older && adjacent?.last);
  assert.equal(adjacent.last.channel, spaces.restricted.id);
  let contradict = false;
  const badText = 'Contradictory adjacent head';
  const conflicting = { ...adjacent, last: { ...adjacent.last, text: badText } };
  f.setSummaryReader(async (query) => {
    if (query?.channel !== spaces.shared.id) return sdk.threads(query);
    const page = await sdk.threads({ ...query, limit: 1 });
    if (query.before === undefined) return { ...page, threads: [...page.threads, adjacent] };
    if (query.before !== older) return page;
    return { ...page, threads: [...page.threads, contradict ? conflicting : adjacent] };
  });

  const absent = '999999';
  const path = `${urls.shared}/requests/${absent}`;
  const genericMissing = await responseView(await f.get('/spaces/absent', tokens.reader));
  const reconciler = reconcileLocalBoard(source, spaces.shared);
  const qualified = await reconciler.refresh(absent);
  assert.equal(qualified.kind, 'missing');
  assert(reconciler.isCurrent(qualified));
  assert.deepEqual(await responseView(await f.get(path, tokens.reader)), genericMissing);
  assert(!calls.includes('detail'));

  contradict = true;
  calls.length = 0;
  const rejected = await reconciler.refresh(absent);
  assert.equal(rejected.kind, 'error');
  assert.equal(rejected.error.kind, 'ambiguous');
  assert(!reconciler.isCurrent(rejected));
  assert(reconciler.isCurrent(qualified), 'the failed attempt did not admit a replacement absence');
  assert.equal(calls.filter((call) => call === 'poll').length, 2, 'ambiguity still performs the closing poll');
  const response = await responseView(await f.get(path, tokens.reader));
  assert.equal(response.status, 503);
  assert.match(response.html, /暂时无法读取/);
  for (const text of [badText, values.secretBody, values.secretTitle]) assert(!response.html.includes(text));
  assert(!calls.includes('detail'));
});

test('does not publish a held Home batch after the same reconciler admits newer deletion evidence', async (t) => {
  const f = await deskLoopback(t);
  const { spaces, tokens, urls, values } = f;
  const before = await responseView(await f.get(urls.shared, tokens.reader));
  assert.match(before.html, /看板 <span class="count">4<\/span>/);
  const barrier = f.pauseRead(spaces.empty.id);
  const inFlight = f.get('/', tokens.reader);
  try {
    await entered(barrier);
    await f.sdk.delete(values.waiting);
    const newer = await responseView(await f.get(urls.shared, tokens.reader));
    assert.equal(newer.status, 200);
    assert.match(newer.html, /看板 <span class="count">3<\/span>/);
    assert.doesNotMatch(newer.html, /data-escape-check/);
  } finally { barrier.release(); }
  const held = await responseView(await inFlight);
  assert.equal(held.status, 503);
  assert.match(held.html, /暂时无法确认最新内容/);
  assert.doesNotMatch(held.html, /class="count"|没有请求|data-escape-check/);
});

async function staleHome(response: Response) {
  const held = await responseView(response);
  assert.equal(held.status, 503);
  assert(held.headers.some(([name, value]) => name === 'cache-control' && value === 'private, no-store'));
  assert.equal(new Headers(held.headers).get('retry-after'), null);
  assert.match(held.html, /暂时无法确认最新内容/);
  assert.doesNotMatch(held.html, /<nav\b|class="count"|没有请求|没有等你的事|private upstream/);
  return held.html;
}

test('does not publish a held Home omission after the denied channel admits a nonempty batch', async (t) => {
  const f = await deskLoopback(t);
  const { spaces, tokens, urls, values } = f;
  f.denyChannel(spaces.shared.id);
  const missing = await responseView(await f.get('/spaces/absent', tokens.reader));
  assert.equal(missing.status, 404);
  assert.deepEqual(await responseView(await f.get(urls.shared, tokens.reader)), missing);
  const barrier = f.pauseRead(spaces.empty.id);
  const inFlight = f.get('/', tokens.reader);
  let held: Response;
  try {
    await entered(barrier);
    f.denyChannel(undefined);
    const recovered = await responseView(await f.get(urls.shared, tokens.reader));
    assert.equal(recovered.status, 200);
    assert.match(recovered.html, /看板 <span class="count">4<\/span>/);
    assert(recovered.html.includes(values.progressText));
  } finally {
    barrier.release();
    held = await inFlight;
  }
  assert(!(await staleHome(held)).includes(values.progressText));
});

test('does not publish a held live Home batch after an exact-root refusal without a feed change', async (t) => {
  const f = await deskLoopback(t);
  const { sdk, spaces, tokens, urls, values } = f;
  const before = await responseView(await f.get(urls.finished, tokens.reader));
  assert.equal(before.status, 200);
  assert.match(before.html, /已用真实导出文件验证中文正常。/);
  const { cursor } = await sdk.poll({ channel: spaces.shared.id, all: true, wait: 0 });
  const missing = await responseView(await f.get(`${urls.shared}/requests/999999`, tokens.reader));
  assert.equal(missing.status, 404);
  const barrier = f.pauseRead(spaces.empty.id);
  const inFlight = f.get('/', tokens.reader);
  let held: Response;
  try {
    await entered(barrier);
    f.denyDetail(values.finished);
    assert.deepEqual(await responseView(await f.get(urls.finished, tokens.reader)), missing);
    const unchanged = await sdk.poll({ channel: spaces.shared.id, after: cursor, all: true, wait: 0 });
    assert.equal(unchanged.cursor, cursor);
    assert.deepEqual(unchanged.events, []);
  } finally {
    barrier.release();
    held = await inFlight;
  }
  assert(!(await staleHome(held)).includes(urls.finished));
});

const withheldSlack = /#mapped-fixture|#candidate-fixture|73 人|17 人|\/invite @|暂无当前已验证的连接/;

test('Slack grants are role-, field- and issuer-specific on the same Board-readable space', async (t) => {
  const f = await deskLoopback(t, { connect: true });
  const { urls, tokens } = f;
  const missing = await responseView(await f.get('/absent'));
  for (const [token, guide, audience] of [
    [tokens.reader, true, true], [tokens.guide, true, false], [tokens.audience, false, true],
    [tokens.reviewer, false, false], [tokens.otherIssuer, false, false],
  ] as const) {
    const board = await responseView(await f.get(urls.shared, token));
    assert.equal(board.status, 200);
    assert.match(board.html, /看板 <span class="count">4<\/span>/);
    for (const [path, allowed, fields, withheld] of [
      [urls.setup, guide, /#candidate-fixture[\s\S]*17 人/, /#mapped-fixture|73 人|\/invite @/],
      [urls.connections, guide, /#mapped-fixture[\s\S]*\/invite @board_desk_fixture/, /#candidate-fixture|73 人|公开频道|共享频道/],
      [urls.sharing, audience, /#mapped-fixture[\s\S]*73 人/, /#candidate-fixture|\/invite @|应用在频道中/],
    ] as const) {
      assert.equal(board.html.includes(`href="${path}"`), allowed, path);
      const response = await responseView(await f.get(path, token));
      if (!allowed) assert.deepEqual(response, missing);
      else {
        assert.equal(response.status, 200);
        assert.match(response.html, fields);
        assert.doesNotMatch(response.html, withheld);
      }
    }
    assert.equal(board.html.includes('73 人'), audience);
    assert.doesNotMatch(board.html, /#candidate-fixture|\/invite @|当前观察显示应用不在频道中/);
  }
  for (const path of [urls.setup, urls.connections, urls.sharing]) {
    assert.deepEqual(await responseView(await f.get(path)), missing);
    assert.deepEqual(await responseView(await f.get(path, 'unknown-session')), missing);
    assert.deepEqual(await responseView(await f.get(`${path}?space=work&channel=fixture-bound`, tokens.reviewer,
      { headers: { 'x-user': 'reader', 'x-space': 'work', 'x-role': 'admin', authorization: `Bearer ${tokens.reader}` } })), missing);
    const post = await f.get(path, tokens.reader, { method: 'POST' });
    assert.equal(post.status, 405);
    assert.equal(post.headers.get('allow'), 'GET');
  }
  const query = await responseView(await f.get(`${urls.setup}?channel=fixture-bound`, tokens.reader));
  assert.match(query.html, /#candidate-fixture/);
  assert.doesNotMatch(query.html, /#mapped-fixture/);

  f.publishConnect(f.snapshot(undefined, f.spaces.empty.id), f.snapshot(undefined, f.spaces.noRights.id));
  const empty = await f.get(`${urls.empty}/sharing`, tokens.reader);
  assert.equal(empty.status, 200, 'a ready batch may have zero tasks');
  assert.match(await empty.text(), /73 人/);
  for (const path of [`${urls.noRights}/sharing`, `${urls.restricted}/sharing`, '/spaces/work%2fquestions/sharing',
    '/spaces/work/questions/sharing', '/spaces/%/sharing', '/spaces/%77ork/sharing']) {
    assert.deepEqual(await responseView(await f.get(path, tokens.reader)), missing);
  }
  f.expireSessions();
  assert.deepEqual(await responseView(await f.get(`${urls.empty}/sharing`, tokens.reader)), missing);
});

test('Slack publication joins all exact scope keys and owns facts and grants after registration', async (t) => {
  const f = await deskLoopback(t, { connect: true });
  const missing = await responseView(await f.get('/absent'));
  const { reader } = f.tokens;
  const snapshot = f.snapshot();
  const grant = snapshot.grants[0]!;
  for (const key of ['tenantId', 'deskInstallationId', 'boardId', 'boardRevision', 'spaceId',
    'sourceId', 'sourceClass', 'observationGeneration'] as const) {
    f.publishConnect({ ...snapshot, grants: [{ ...grant, scope: { ...grant.scope, [key]: 'different' } }] });
    f.calls.length = 0;
    assert.deepEqual(await responseView(await f.get(f.urls.sharing, reader)), missing, key);
    assert.deepEqual(f.calls, []);
  }
  const audience = snapshot.observations.audience.map(row => ({ ...row, scope: { ...row.scope } }));
  const targets = [{ ...connectFixture.target, environmentId: connectFixture.target.environmentId as string }];
  const scopedGrant = { ...grant, audienceRead: targets };
  f.publishConnect({ ...snapshot, observations: { ...snapshot.observations, audience }, grants: [scopedGrant] });
  audience[0]!.scope.observationGeneration = 'not-admitted';
  audience[0]!.count = 999;
  targets[0]!.environmentId = 'unrelated';
  const owned = await responseView(await f.get(f.urls.sharing, reader));
  assert.equal(owned.status, 200);
  assert.match(owned.html, /73 人/);
  assert.doesNotMatch(owned.html, /999 人/);

  f.publishConnect({ ...snapshot, observations: { ...snapshot.observations, audience } });
  const rejectedFact = await responseView(await f.get(f.urls.sharing, reader));
  assert.equal(rejectedFact.status, 200);
  assert.match(rejectedFact.html, /#mapped-fixture[\s\S]*人数未知/);
  assert.doesNotMatch(rejectedFact.html, /999 人|公开频道/);
  f.renewBoardWithoutDisplay();
  f.publishConnect(snapshot);
  assert.deepEqual(await responseView(await f.get(f.urls.sharing, reader)), missing,
    'an old observation revision cannot authorize a different registered Board revision');
});

test('setup requires an applicable exact check grant, not a candidate or a fresh fact', async (t) => {
  const f = await deskLoopback(t, { connect: true });
  const { urls, tokens } = f;
  const missing = await responseView(await f.get('/absent'));
  const snapshot = f.snapshot();
  const grant = snapshot.grants[0]!;
  const setup = grant.guideRead!.setup!;
  const { connectorId, ownerProjectId } = connectFixture.target;
  const creationOnly = { ...setup, context: { connectorId, ownerProjectId } };
  f.publishConnect({ ...snapshot, grants: [{ ...grant, guideRead: {
    setup: { ...creationOnly, checks: ['membership'] },
  } }] });
  f.calls.length = 0;
  assert.deepEqual(await responseView(await f.get(urls.setup, tokens.reader)), missing);
  assert.deepEqual(f.calls, [], 'a candidate grant cannot start SDK acquisition');
  const deniedBoard = await responseView(await f.get(urls.shared, tokens.reader));
  assert.equal(deniedBoard.status, 200);
  assert(!deniedBoard.html.includes(`href="${urls.setup}"`));
  assert.doesNotMatch(deniedBoard.html, /#candidate-fixture|17 人/);

  f.publishConnect({ ...snapshot, observations: { ...snapshot.observations, creation: [] },
    grants: [{ ...grant, guideRead: { setup: { ...creationOnly, checks: ['creation'], candidates: [] } } }],
  });
  const page = await responseView(await f.get(urls.setup, tokens.reader));
  assert.equal(page.status, 200);
  assert.match(page.html, /Connector 创建<\/strong> · 尚未确认/);
  assert.match(page.html, /暂无可确认的候选频道/);
  assert.doesNotMatch(page.html, /#candidate-fixture|17 人/);
  const allowedBoard = await responseView(await f.get(urls.shared, tokens.reader));
  assert.equal(allowedBoard.status, 200);
  assert(allowedBoard.html.includes(`href="${urls.setup}"`));
});

test('G2 requires independent bound scope and both incident and repair fields for an invite', async (t) => {
  const f = await deskLoopback(t, { connect: true });
  const snapshot = f.snapshot();
  const grant = snapshot.grants[0]!;
  const { setup, bound } = grant.guideRead!;
  const reader = f.tokens.reader;
  for (const [incident, repair] of [[true, false], [false, true], [true, true]] as const) {
    f.publishConnect({ ...snapshot, grants: [{ ...grant, guideRead: { setup: setup!, bound: { ...bound!, incident, repair } } }] });
    const page = await responseView(await f.get(f.urls.connections, reader));
    assert.equal(page.status, 200);
    assert.match(page.html, /#mapped-fixture/);
    assert.equal(page.html.includes('当前观察显示应用不在频道中'), incident);
    assert.equal(page.html.includes(connectFixture.command), incident && repair);
    assert.equal(page.html.includes('<button type="button" id="invite-copy">'), incident && repair);
    assert.equal(page.html.includes('请在此 Slack 频道中运行'), incident && repair);
    assert.doesNotMatch(page.html, /73 人|公开频道|共享频道|#candidate-fixture/);
  }
  const missing = await responseView(await f.get('/absent'));
  f.publishConnect({ ...snapshot, grants: [{ ...grant, guideRead: { setup: {
    ...setup!, candidates: [connectFixture.target],
  } } }] });
  assert.deepEqual(await responseView(await f.get(f.urls.connections, reader)), missing);
  f.publishConnect({ ...snapshot, grants: [{ ...grant, guideRead: { bound: bound! } }] });
  assert.deepEqual(await responseView(await f.get(f.urls.setup, reader)), missing);
});

for (const [fault, status, label] of [
  ['throttled', 429, 'Board 让我们稍等一下'], ['stale', 503, '暂时无法确认最新内容'],
  ['unavailable', 503, '暂时无法读取'],
] as const) {
  test(`protected preflight and publication denial win over ${fault}`, async (t) => {
    const f = await deskLoopback(t, { connect: true });
    const { urls, tokens } = f;
    const missing = await responseView(await f.get('/absent'));
    assert.equal((await f.get(urls.sharing, tokens.reader)).status, 200);
    const snapshot = f.snapshot();
    const foreign = { ...connectFixture.target, ownerProjectId: 'same-channel-different-owner' };
    const binding = snapshot.observations.binding[0]!;
    const replaceBinding = (observedAt: number) => f.publishConnect({ ...snapshot, observations: {
      ...snapshot.observations, binding: [{ ...binding, subject: foreign, observedAt }],
    } });
    f.changeFault(fault);
    f.calls.length = 0;
    assert.deepEqual(await responseView(await f.get(urls.sharing, tokens.guide)), missing);
    replaceBinding(binding.observedAt);
    for (const path of [urls.sharing, urls.connections]) {
      assert.deepEqual(await responseView(await f.get(path, tokens.reader)), missing);
    }
    assert.deepEqual(f.calls, [], 'knowable denials require no SDK acquisition');
    replaceBinding(connectFixture.now + 1);
    const barrier = f.pauseRead();
    const pending = f.get(urls.sharing, tokens.reader);
    try {
      await entered(barrier);
      f.observationTime(connectFixture.now + 1);
    } finally { barrier.release(); }
    assert.deepEqual(await responseView(await pending), missing);
    f.publishConnect(snapshot);
    const allowed = await responseView(await f.get(urls.sharing, tokens.reader));
    assert.equal(allowed.status, status);
    assert(allowed.html.includes(label));
    assert.doesNotMatch(allowed.html, withheldSlack);
  });

  test(`grant removal at publication wins over ${fault} under unchanged Board policy`, async (t) => {
    const f = await deskLoopback(t, { connect: true });
    const { urls, tokens } = f;
    const missing = await responseView(await f.get('/absent'));
    const initial = await responseView(await f.get(urls.sharing, tokens.reader));
    assert.equal(initial.status, 200);
    assert.match(initial.html, /73 人/);
    const snapshot = f.snapshot();
    const [readerGrant, ...otherGrants] = snapshot.grants;
    const barrier = f.pauseRead();
    const pending = f.get(urls.sharing, tokens.reader);
    try {
      await entered(barrier);
      f.publishConnect({ ...snapshot, grants: [{ ...readerGrant!, audienceRead: undefined }, ...otherGrants] });
      f.changeFault(fault);
    } finally { barrier.release(); }
    assert.deepEqual(await responseView(await pending), missing);
    const stillAllowed = await responseView(await f.get(urls.sharing, tokens.audience));
    assert.equal(stillAllowed.status, status);
    assert(stillAllowed.html.includes(label));
    assert.doesNotMatch(stillAllowed.html, withheldSlack);
  });
}

for (const change of ['session', 'roster', 'disclosure', 'target', 'generation', 'audience expiry'] as const) {
  test(`in-flight selected-space publication rechecks ${change}`, async (t) => {
    const f = await deskLoopback(t, { connect: true });
    const { urls, tokens } = f;
    const path = change === 'disclosure' ? urls.shared : urls.sharing;
    const missing = await responseView(await f.get('/absent'));
    const warm = await responseView(await f.get(path, tokens.reader));
    assert.equal(warm.status, 200);
    assert.match(warm.html, /73 人/);
    const checkpoint = f.pollAfter.at(-1);
    assert(checkpoint && checkpoint !== '0');
    const barrier = f.pauseRead();
    const pending = f.get(path, tokens.reader);
    try {
      await entered(barrier);
      switch (change) {
        case 'session': await f.auth.revokeSession(tokens.reader); break;
        case 'roster': f.removeReader(); break;
        case 'disclosure': f.publishConnect(); break;
        case 'generation': f.publishConnect(f.snapshot('observations-2')); break;
        case 'audience expiry': f.observationTime(connectFixture.now + 10_000); break;
        case 'target': {
          const snapshot = f.snapshot();
          const grant = snapshot.grants[0]!;
          f.publishConnect({ ...snapshot, grants: [{ ...grant, audienceRead: [{
            ...connectFixture.target, projectId: 'replacement',
          }] }] });
          break;
        }
      }
    } finally { barrier.release(); }
    const after = await responseView(await pending);
    if (change === 'audience expiry') {
      assert.equal(after.status, 200);
      assert.match(after.html, /#mapped-fixture[\s\S]*人数已过期/);
      assert.doesNotMatch(after.html, /73 人|公开频道/);
    } else assert.deepEqual(after, missing);
    if (change === 'disclosure') {
      f.pollAfter.length = 0;
      const fresh = await responseView(await f.get(urls.shared, tokens.reader));
      assert.equal(fresh.status, 200);
      assert.match(fresh.html, /看板 <span class="count">4<\/span>/);
      assert(fresh.html.includes(f.values.progressText));
      assert.doesNotMatch(fresh.html, withheldSlack);
      assert.equal(f.pollAfter[0], checkpoint, 'disclosure rotation keeps the existing Board checkpoint');
    }
  });
}

test('live Board visibility, current binding and audience eligibility are distinct requirements', async (t) => {
  const f = await deskLoopback(t, { connect: true });
  const { urls, tokens } = f;
  const missing = await responseView(await f.get('/absent'));
  f.changeFault('not-visible');
  for (const path of [urls.setup, urls.connections, urls.sharing, urls.shared]) {
    assert.deepEqual(await responseView(await f.get(path, tokens.reader)), missing);
  }
  f.changeFault(undefined);
  const snapshot = f.snapshot();
  const binding = snapshot.observations.binding[0]!;
  f.publishConnect({ ...snapshot, observations: { ...snapshot.observations, audience:
    snapshot.observations.audience.map(row => ({ ...row, validUntil: binding.validUntil + 1000 })),
  } });
  assert.equal((await f.get(urls.connections, tokens.reader)).status, 200);
  f.observationTime(binding.validUntil);
  assert.deepEqual(await responseView(await f.get(urls.connections, tokens.reader)), missing);
  for (const path of [urls.shared, urls.sharing]) {
    const page = await responseView(await f.get(path, tokens.reader));
    assert.equal(page.status, 200);
    assert.match(page.html, /暂无当前已验证的连接/);
    assert.doesNotMatch(page.html, /#mapped-fixture|73 人|公开频道|观察来源：|href="\/spaces\/work\/connections\/slack"/);
  }
  assert.match(await (await f.get(urls.shared, tokens.reader)).text(), /href="\/spaces\/work\/sharing"/);
  assert.deepEqual(await responseView(await f.get(urls.sharing, tokens.guide)), missing);
  assert.doesNotMatch(await (await f.get(urls.shared, tokens.guide)).text(), /暂无当前已验证的连接|href="\/spaces\/work\/sharing"/);
  f.observationTime(connectFixture.now);
  f.publishConnect({ ...snapshot, observations: { ...snapshot.observations, binding: [{
    ...binding, subject: { ...binding.subject, environmentId: 'foreign-environment' },
  }] } });
  assert.deepEqual(await responseView(await f.get(urls.sharing, tokens.reader)), missing);
  const board = await responseView(await f.get(urls.shared, tokens.reader));
  assert.equal(board.status, 200);
  assert.doesNotMatch(board.html, withheldSlack);
  assert.doesNotMatch(board.html, /href="\/spaces\/work\/sharing"/);
});

function resultLinks(html: string) {
  const results = html.split('aria-labelledby="board-title">')[1];
  assert(results, 'published request region');
  return Array.from(results.matchAll(/href="(\/spaces\/[^"]+\/requests\/\d+)"/g), (match) => match[1]!);
}

test('EV02.local K.routes: admit only strict Home query grammar and publish canonical authorized controls', async (t) => {
  const f = await deskLoopback(t, { filters: true, connect: true });
  const x = f.filters!;
  const { reader } = f.tokens;
  const missing = await responseView(await f.get('/spaces/absent', reader));
  const invalid = [
    'space', '=work', 'space=', '&', '&mine=1', 'mine=1&', 'mine=1&&view=list', 'view=list=board',
    'mine=1&mine=1', 'mine=1&%6dine=1', 'space=work&space=work%2Fbugs', 'unknown=1', 'issuer=1', 'subject=1',
    'assistant=%', 'assistant=%Q0', 'assistant=%C0%AF', 'assistant=%ED%A0%80', 'assistant=%E2%82', '%FF=1',
    'view=List', 'View=list', 'view=all', 'space=Work', 'space=/work', 'space=work//bugs', 'space=work/',
    'space=work+bugs', 'space=work%20bugs', 'space=work%252Fbugs', 'space=work%0A', 'space=work%5Cbugs',
    `space=${'a'.repeat(2049)}`, 'assistant=_id', 'assistant=~None', 'assistant=A%0A', 'assistant=A+B',
    `assistant=${'A'.repeat(129)}`, 'state=all', 'state=READY', 'state=open%0D', 'mine=0', 'mine=true', 'mine=%201',
  ];
  for (const query of invalid) {
    assert.deepEqual(await responseView(await f.get(`/?${query}`, reader)), missing, query);
  }
  assert.deepEqual(f.calls, []);
  for (const query of ['', 'view=board', 'view=list', '%73pace=work%2fbugs', `space=${x.spaces.long.id}`, 'mine=%31',
    'assistant=A._%3A-b9', `assistant=${'A'.repeat(128)}`, 'assistant=~none',
    ...['waiting', 'ready', 'claimed', 'blocked', 'completed', 'failed', 'canceled', 'open', 'unknown'].map((state) => `state=${state}`)]) {
    assert.equal((await responseView(await f.get(`/?${query}`, reader))).status, 200, query);
  }
  assert.deepEqual(await responseView(await f.get('/?', reader)), await responseView(await f.get('/', reader)));
  const query = `space=work%2Fbugs&assistant=${encodeURIComponent(x.ids.alpha)}&state=claimed&mine=1`;
  for (const view of ['board', 'list']) {
    f.operations.length = 0;
    const { status, html } = await responseView(await f.get(`/?${query}&view=${view}`, reader));
    assert.equal(status, 200);
    assert.deepEqual(resultLinks(html), [x.hrefs.match]);
    assert.match(html, /首页 · Board Desk/);
    assert.match(html, /href="\/" aria-current="page">首页/);
    assert.match(html, new RegExp(`${view === 'list' ? '列表' : '看板'} <span class="count">1`));
    assert.match(html, /等你处理 <span class="count">2/);
    assert(html.includes(x.hrefs.inbox));
    assert(html.includes(`href="/?view=list&amp;${query.replaceAll('&', '&amp;')}"`));
    assert(html.includes(`href="/?${query.replaceAll('&', '&amp;')}"`));
    assert.doesNotMatch(html, /<form\b|view=board|禁止出现的|受限盘点|mapped-fixture/);
    const channels = [...new Set(f.operations.map(({ channel }) => channel))];
    assert.deepEqual(channels, [x.spaces.bugs.id, f.spaces.shared.id, f.spaces.empty.id, x.spaces.features.id, x.spaces.long.id]);
    assert(f.operations.filter(({ kind }) => kind === 'tasks').every(({ state }) => state === 'all'));
    const nav = html.slice(html.indexOf('<nav'), html.indexOf('</nav>'));
    assert(nav.indexOf('/spaces/work"') < nav.indexOf('/spaces/work%2Fbugs"'));
    assert(nav.indexOf('/spaces/work%2Fbugs"') < nav.indexOf('/spaces/work%2Ffeatures"'));
    assert.deepEqual([...html.matchAll(/<select name="assistant">([\s\S]*?)<\/select>/g)]
      .flatMap(([, options]) => [...options!.matchAll(/value="([^"]*)"/g)].map((m) => m[1])).sort(),
    ['', 'layout-assistant', x.ids.alpha, x.ids.beta].sort());
  }
  const full = await responseView(await f.get('/?view=list', reader));
  const expectedOrder = [];
  for (const space of [f.spaces.shared, f.spaces.empty, x.spaces.bugs, x.spaces.features, x.spaces.long]) {
    const { tasks } = await f.sdk.tasks.list({ channel: space.id, state: 'all' });
    for (const { message } of tasks) expectedOrder.push(`/spaces/${encodeURIComponent(space.id)}/requests/${message.id}`);
  }
  assert.deepEqual(resultLinks(full.html), expectedOrder);
  for (const view of ['board', 'list']) {
    const request = (id: string) => f.get(`/?assistant=${encodeURIComponent(id)}&view=${view}`, reader);
    const canonical = await responseView(await request('~none'));
    assert.deepEqual(resultLinks(canonical.html), []);
    assert.match(canonical.html, /没有符合筛选条件的请求/);
    assert.match(canonical.html, /value="~none" selected/);
    assert.doesNotMatch(canonical.html, /id="draft"|view=board/);
    for (const id of [x.ids.forbidden, x.actors.unmapped, x.ids.later]) {
      assert.deepEqual(await responseView(await request(id)), canonical);
      assert(!canonical.html.includes(id));
    }
  }
  for (const path of [f.urls.shared, f.urls.finished, f.urls.setup, f.urls.connections, f.urls.sharing]) {
    const base = await responseView(await f.get(path, reader));
    assert.equal(base.status, 200, path);
    assert.deepEqual(await responseView(await f.get(`${path}?space=invalid+hint&assistant=%FF&mine=0`, reader)), base);
  }
  f.operations.length = 0;
  assert.equal((await responseView(await f.get('/?mine=0', reader, { method: 'POST' }))).status, 405);
  assert.deepEqual(f.operations, []);
});

test('EV02.local K.routes: creator facts bind exact source, opaque revision, live root version and both principal parts', async (t) => {
  const f = await deskLoopback(t, { filters: true });
  const x = f.filters!;
  const { hrefs, roots } = x;
  const base = '/?view=list&space=work%2Fbugs';
  const available = [hrefs.match, hrefs.otherAssistant, hrefs.otherCreator, hrefs.ready, hrefs.unmapped];
  async function check(expected: string[], token = f.tokens.reader, mine = true) {
    const result = await responseView(await f.get(base + (mine ? '&mine=1' : ''), token));
    assert.equal(result.status, 200);
    assert.deepEqual(resultLinks(result.html).sort(), expected.toSorted());
    for (const sentinel of [x.reader.issuer, x.reviewer.issuer, x.actors.unmapped, x.actors.forbidden,
      'PRIVATE_CREATOR_SUBJECT', 'PRIVATE_CREATOR_ISSUER', 'PRIVATE_CREATOR_ROOT']) assert(!result.html.includes(sentinel), sentinel);
  }
  await check([hrefs.match, hrefs.otherAssistant, hrefs.ready]);
  await check([hrefs.otherCreator], f.tokens.reviewer);
  await check([], f.tokens.otherIssuer);
  await check(available, f.tokens.otherIssuer, false);

  const valid = await x.fact('match', x.reader);
  const wrong = await x.fact('match', x.reviewer);
  const secret = { issuer: 'PRIVATE_CREATOR_ISSUER', subject: 'PRIVATE_CREATOR_SUBJECT' };
  for (const facts of [
    [], [{ ...valid, source: {} }], [{ ...valid, source: f.sdk }], [{ ...valid, spaceId: x.spaces.features.id }],
    [{ ...valid, rootId: 'PRIVATE_CREATOR_ROOT' }], [{ ...valid, version: valid.version + 1 }],
    [{ ...valid, principal: { issuer: secret.issuer, subject: valid.principal.subject } }],
    [{ ...valid, principal: secret }], [valid, wrong], [wrong, valid],
  ]) {
    f.registerCreators(facts);
    await check([]);
    await check(available, f.tokens.reader, false);
  }
  const owned = { ...valid, principal: { ...valid.principal } };
  f.registerCreators([owned, valid]);
  owned.principal.subject = secret.subject;
  owned.principal.issuer = secret.issuer;
  // A leaked nested reference would contradict the independently registered duplicate.
  await check([hrefs.match]);
  f.registerCreators([valid]);
  await check([hrefs.match]);
  f.renewBoardWithoutDisplay();
  await check([]);
  await check(available, f.tokens.reader, false);

  f.registerCreators(x.creators);
  const before = await x.current('ready');
  await f.sdk.tasks.block(roots.ready.id, '等待验证', { kind: 'needs_input' });
  const after = await x.current('ready');
  assert(after.version > before.version);
  assert.equal(after.revision, before.revision);
  await check([hrefs.match, hrefs.otherAssistant]);
  await check(available, f.tokens.reader, false);
  const missing = await responseView(await f.get('/spaces/absent', f.tokens.reader));
  await f.selectUnrelatedBoardRevision();
  f.calls.length = 0;
  assert.deepEqual(await responseView(await f.get(base, f.tokens.reader)), missing);
  assert.deepEqual(f.calls, []);
});

test('EV02.local K.routes: explicit denied/absent/removed Home space is generic and never acquires Board', async (t) => {
  const f = await deskLoopback(t, { filters: true });
  const id = f.filters!.spaces.bugs.id;
  const { reader } = f.tokens;
  const missing = await responseView(await f.get('/spaces/absent', reader));
  assert((await f.sdk.tasks.list({ channel: f.spaces.restricted.id, state: 'all' })).tasks.length);
  assert.equal((await responseView(await f.get(`/?space=${encodeURIComponent(id)}`, reader))).status, 200);
  f.removeSpace(id);
  f.calls.length = 0;
  for (const path of [id, 'never-existed', f.spaces.noRights.id, f.spaces.restricted.id]) {
    assert.deepEqual(await responseView(await f.get(`/?space=${encodeURIComponent(path)}`, reader)), missing);
  }
  assert.deepEqual(f.calls, []);
});

for (const change of ['session expiry', 'live team membership', 'Desk audience', 'source rights'] as const) {
  for (const fault of [false, true]) {
    test(`EV02.local K.routes: ${change} beats ${fault ? 'acquisition transport failure' : 'ready completion'}`, async (t) => {
      const f = await deskLoopback(t, { filters: true });
      const id = f.filters!.spaces.bugs.id;
      const url = '/?view=list&space=work%2Fbugs';
      const missing = await responseView(await f.get('/spaces/absent', f.tokens.reader));
      assert.equal((await responseView(await f.get(url, f.tokens.reader))).status, 200);
      let faults = 0;
      if (fault) {
        f.setOperationFault(({ kind, channel }) => {
          if (kind === 'poll' && channel === id) { faults++; throw new Error('private upstream transport'); }
        });
        const unchanged = await responseView(await f.get(url, f.tokens.reader));
        assert.equal(unchanged.status, 503);
        assert.match(unchanged.html, /暂时无法读取/);
        assert.doesNotMatch(unchanged.html, /private upstream|<nav|class="count"/);
      }
      f.operations.length = 0;
      const barrier = f.pauseRead(id);
      const pending = f.get(url, f.tokens.reader);
      try {
        await entered(barrier);
        if (change === 'session expiry') f.expireSessions();
        if (change === 'live team membership') f.removeReaderMembership();
        if (change === 'Desk audience') f.revokeReaderAudience(id);
        if (change === 'source rights') f.revokeSourceRead(id);
      } finally { barrier.release(); }
      assert.deepEqual(await responseView(await pending), missing);
      assert.deepEqual([...new Set(f.operations.map(({ channel }) => channel))], [id]);
      assert.equal(faults, fault ? 2 : 0);
      assert.equal(await f.auth.authenticate(f.tokens.reader) !== undefined, change !== 'session expiry');
      if (change !== 'session expiry') assert.equal((await responseView(await f.get(f.urls.shared, f.tokens.reviewer))).status, 200);
    });
  }
}

test('EV02.local K.routes: selected denial short-circuits later faults; only current channel denial may be omitted', async (t) => {
  const f = await deskLoopback(t, { filters: true });
  const id = f.filters!.spaces.bugs.id;
  const { reader } = f.tokens;
  const missing = await responseView(await f.get('/spaces/absent', reader));
  assert.equal((await responseView(await f.get('/?space=work%2Fbugs', reader))).status, 200);
  f.operations.length = 0;
  f.denyChannel(id);
  const transportFault = new Error('private upstream transport');
  f.setOperationFault(({ channel }) => { if (channel !== id) throw transportFault; });
  assert.deepEqual(await responseView(await f.get('/?space=work%2Fbugs', reader)), missing);
  assert(f.operations.some(({ kind, cursor }) => kind === 'poll' && cursor && cursor !== '0'));
  assert.deepEqual([...new Set(f.operations.map(({ channel }) => channel))], [id]);
  f.setOperationFault();
  const omitted = await responseView(await f.get('/?view=list&space=work%2Ffeatures', reader));
  assert.equal(omitted.status, 200);
  assert.deepEqual(resultLinks(omitted.html).sort(), [f.filters!.hrefs.otherSpace, f.filters!.hrefs.inbox].sort());
  assert.doesNotMatch(omitted.html, /work(?:%2F|\/)bugs|缺陷请求/);
});

test('EV02.local [EV06.replay] E4 K.routes: distinguish initial and continuation page denial, page transport, replay, root refusal and throttle', async (t) => {
  const f = await deskLoopback(t, { filters: true });
  const x = f.filters!;
  const id = x.spaces.bugs.id;
  const { reader } = f.tokens;
  const selected = '/?space=work%2Fbugs';
  const other = '/?space=work%2Ffeatures';
  const denied = new BoardError('denied', 'private upstream page refusal', 403);
  const transport = new Error('private upstream page transport');
  const missing = await responseView(await f.get('/spaces/absent', reader));
  for (let n = 0; n < 50; n++) {
    await f.sdk.post(id, `分页线程 ${n}`);
    await f.sdk.reply(x.roots.match.id, `分页回复 ${n}`);
  }
  assert.equal((await responseView(await f.get(selected, reader))).status, 200);
  const observedPages = f.operations.slice();
  f.denyDetail(x.roots.match.id);
  const unavailable = await responseView(await f.get(selected, reader));
  assert.equal(unavailable.status, 503);
  assert.match(unavailable.html, /暂时无法读取/);
  assert.doesNotMatch(unavailable.html, /private upstream|<nav|class="count"|没有符合/);
  f.denyDetail(undefined);
  f.changeFault('unavailable');
  const otherUnavailable = await responseView(await f.get(other, reader));
  f.changeFault(undefined);
  assert.equal(recoveryWire(unavailable, 'unavailable', selected), recoveryWire(otherUnavailable, 'unavailable', other));
  assert.notDeepEqual(unavailable, otherUnavailable);
  for (const op of ['summaries', 'tasks', 'detail'] as const) {
    const continuation = observedPages.find(({ kind, channel, cursor, rootId }) =>
      kind === op && channel === id && cursor !== undefined && cursor !== rootId);
    assert(continuation, `real ${op} continuation`);
    for (const path of [selected, other]) {
      for (const fault of [denied, transport]) {
        const label = `${op} ${path} ${fault.message}`;
        let hits = 0;
        f.operations.length = 0;
        f.setOperationFault(({ kind, channel, cursor, rootId }) => {
          if (kind === op && channel === id && cursor === continuation.cursor && rootId === continuation.rootId) {
            hits++;
            throw fault;
          }
        });
        assert.deepEqual(await responseView(await f.get(path, reader)), path === selected ? unavailable : otherUnavailable, label);
        assert.equal(hits, 1, label);
        if (path === other) {
          const before = f.operations.slice(0, f.operations.findIndex(({ channel }) => channel === id));
          assert(before.some(({ kind, channel, rootId }) =>
            kind === 'detail' && channel === x.spaces.features.id && rootId === x.roots.otherSpace.id), label);
          assert.deepEqual(before.filter(({ channel }) => channel === x.spaces.features.id).at(-1)?.kind, 'poll', label);
        }
      }
    }
  }
  for (const op of ['summaries', 'tasks'] as const) {
    let hits = 0;
    f.setOperationFault(({ kind, channel, cursor }) => {
      if (kind === op && channel === id && cursor === undefined) { hits++; throw denied; }
    });
    assert.deepEqual(await responseView(await f.get(selected, reader)), missing, `${op} initial selected denial`);
    assert.equal(hits, 1);
    const omitted = await responseView(await f.get(other.replace('/?', '/?view=list&'), reader));
    assert.equal(omitted.status, 200);
    assert.deepEqual(resultLinks(omitted.html).sort(), [x.hrefs.otherSpace, x.hrefs.inbox].sort());
    assert.doesNotMatch(omitted.html, /work(?:%2F|\/)bugs|缺陷请求|分页线程|分页回复|private upstream/);
    assert.equal(hits, 2);
  }
  f.setOperationFault();
  f.changeFault('stale');
  await staleHome(await f.get(selected, reader));
  f.changeFault(undefined);
  let replayed = false;
  f.setOperationFault(({ kind, channel, cursor }) => {
    if (kind === 'poll' && channel === id && cursor !== undefined) {
      if (cursor === '0') replayed = true;
      throw new BoardError('cursor_expired', 'private upstream replay', 410);
    }
  });
  assert.deepEqual(await responseView(await f.get(selected, reader)), unavailable);
  assert(replayed, 'retried actual feed from zero after losing a nonzero cursor');
  f.setOperationFault();
  f.changeFault('throttled');
  const genericThrottle = await responseView(await f.get(f.urls.shared, reader));
  assert.equal(genericThrottle.status, 429);
  assert.match(genericThrottle.html, /Board 让我们稍等一下/);
  nonRecoveryWire(genericThrottle);
  assert.deepEqual(await responseView(await f.get(f.urls.empty, reader)), genericThrottle);
  f.changeFault(undefined);
  f.setOperationFault(({ kind, channel }) => {
    if (kind === 'poll' && channel === id) throw new BoardError('rate_limited', 'private upstream throttle', 429);
  });
  const throttled = await responseView(await f.get(other, reader));
  assert.equal(recoveryWire(throttled, 'throttled', other, '1'), recoveryWire(unavailable, 'unavailable', selected));
  assert.equal(throttled.status, 429);
  assert.doesNotMatch(throttled.html, /private upstream|<nav|class="count"|没有符合/);
});

for (const held of ['ready', 'omission'] as const) {
  for (const late of ['transport', 'throttle'] as const) {
    test(`EV02.local [EV06.replay] E4 K.routes: superseded ${held} precedes late ${late} on the same Board policy`, async (t) => {
      const f = await deskLoopback(t, { filters: true });
      const x = f.filters!;
      const { reader } = f.tokens;
      const first = f.spaces.shared.id;
      const later = f.spaces.empty.id;
      if (held === 'omission') f.denyChannel(first);
      const barrier = f.pauseRead(later);
      const pending = f.get('/?view=list&state=open', reader);
      let faults = 0;
      try {
        await entered(barrier);
        if (held === 'omission') f.denyChannel(undefined);
        else await f.sdk.delete(f.values.waiting);
        const newer = await responseView(await f.get(f.urls.shared, reader));
        assert.equal(newer.status, 200);
        assert(newer.html.includes(f.urls.active));
        f.setOperationFault(({ kind, channel }) => {
          if (kind !== 'poll' || channel !== later) return;
          faults++;
          if (late === 'throttle') throw new BoardError('rate_limited', 'private upstream late throttle', 429);
          throw new Error('private upstream late transport');
        });
      } finally { barrier.release(); }
      assert(!(await staleHome(await pending)).includes(x.hrefs.match));
      assert.equal(faults, 1);
      const unchanged = await responseView(await f.get('/?space=work', reader));
      recoveryWire(unchanged, late === 'throttle' ? 'throttled' : 'unavailable', '/?space=work', late === 'throttle' ? '1' : undefined);
      assert.equal(unchanged.status, late === 'throttle' ? 429 : 503);
      assert.doesNotMatch(unchanged.html, /private upstream|<nav|class="count"|没有符合/);
      f.setOperationFault();
      f.changeFault(late === 'throttle' ? 'throttled' : 'unavailable');
      const generic = await responseView(await f.get(f.urls.shared, reader));
      assert.equal(generic.status, unchanged.status);
      nonRecoveryWire(generic);
      assert.deepEqual(await responseView(await f.get(f.urls.empty, reader)), generic);
    });
  }
}

const ordinaryHelp = /<(?:textarea|label|h3|section)\b[^>]*\s(?:id|for|aria-labelledby)="technical-ordinary-help(?:-title)?"|另行新建或补充：官方 CLI 语法参考|vb (?:tasks create|reply) --help/u;

test('EV18.agent-local K.routes: independent purpose grants and exact SDK facts, without nested disclosure', async (t) => {
  const f = await deskLoopback(t, { agents: true });
  const x = f.agents!;
  const { urls, root, other, tokens } = x;
  const read = async (path: string, token = f.tokens.reader) => responseView(await f.get(path, token));
  const missing = await read('/absent');
  const restricted = { ...x.grants.reader, spaceId: x.hidden.channel, technical: [], list: [],
    guides: [{ rootId: x.hidden.id }] };
  f.publishAgents(...Object.values(x.grants), restricted, { ...restricted, principal: { issuer: restricted.principal.issuer, subject: 'reviewer' } });
  const restrictedRoutes = [`${f.urls.restricted}/assistants`, `${f.urls.restricted}/requests/${x.hidden.id}/connect-agent`];
  for (const path of restrictedRoutes) {
    const start = f.calls.length;
    assert.equal((await read(path, f.tokens.reviewer)).status, 200);
    assert(f.calls.length > start, path);
  }
  for (const [path, token] of [
    [urls.guide, f.tokens.reviewer], [urls.assistants, f.tokens.otherIssuer], [urls.guide, f.tokens.otherIssuer],
    [urls.assistants, tokens.technical], [urls.assistants, tokens.instruction], [urls.guide, tokens.list],
    ...restrictedRoutes.map((path) => [path, f.tokens.reader] as const),
    [`${f.urls.shared}/requests/9007199254740992/connect-agent`, f.tokens.reader],
    [`${f.urls.shared}/requests/0${root.id}/connect-agent`, f.tokens.reader], [`${urls.guide}/`, f.tokens.reader],
  ] as const) {
    const calls = f.calls.length;
    assert.deepEqual(await read(path, token), missing);
    assert.equal(f.calls.length, calls, path);
  }
  const before = await f.sdk.thread(root.id, { after: root.id });
  const cursor = (await f.sdk.poll({ last: 1 })).cursor;
  const tech = await read(urls.detail, tokens.technical);
  assert.equal(tech.status, 200);
  for (const fact of [root.task!.owner, root.task!.by, root.task!.claim!.actor, root.by.actor]) assert(tech.html.includes(fact), fact);
  assert.match(tech.html, /&lt;narrow&gt; &amp; keyboard/);
  assert(tech.html.includes(`vb read &#39;${root.id}&#39;`));
  const helpSection = /<section class="stack" aria-labelledby="technical-ordinary-help-title">[\s\S]*?<\/section>/u.exec(tech.html)?.[0];
  assert(helpSection && tech.html.indexOf(helpSection) > tech.html.indexOf('id="technical-read"'));
  assert.match(tech.html, /&lt;narrow&gt; &amp; keyboard ev18-hostile-topic &#39;&quot; \u202e\u2066 \$\(ev18-inert\)/u);
  assert.match(tech.html, /验证助手观察和读取提示\nev18-body-canary/u);
  assert.doesNotMatch(helpSection, /ev18-|&lt;narrow&gt;|&#39;|&quot;|\u202e|\u2066|data-(?:csrf|context)/u);
  const second = await read(urls.other, tokens.technical);
  assert(second.html.includes(other.task!.owner));
  assert.doesNotMatch(second.html, /ev18-exact-owner|ev18-root-author|&lt;narrow&gt;|观察到空标签映射/);
  assert.match(second.html, /未观察到标签/);
  assert(second.html.includes(helpSection), 'A different exact grant must return identical ordinary help');
  const ordinary = await read(urls.detail, f.tokens.reviewer);
  const guideEntry = await read(urls.detail, tokens.instruction);
  const guide = await read(urls.guide, tokens.instruction);
  const list = await read(urls.assistants, tokens.list);
  for (const response of [ordinary, guideEntry, guide, list, second]) assert.equal(response.status, 200);
  for (const { html } of [ordinary, guideEntry, guide, list, await read(urls.detail, tokens.list),
    await read(urls.assistants), await read(urls.guide), await read('/')]) assert.doesNotMatch(html, ordinaryHelp);
  assert.doesNotMatch(ordinary.html, /技术详情|连接自己的助手|agent-tech"|ev18-exact-owner/);
  assert.doesNotMatch(tech.html, /连接自己的助手|离线事件尚未|观察到的本地配置档/);
  assert.match(guideEntry.html, /连接自己的助手/);
  assert.doesNotMatch(guideEntry.html, /技术详情|ev18-exact-owner/);
  assert.match(list.html, /观察到的本地配置档[\s\S]*本次读取观察到持有此请求[\s\S]*离线事件尚未确认解除/);
  assert(list.html.includes(`<li><a data-read href="${f.urls.shared}">${root.channel}</a></li>`), 'admitted scope, not the navigation title');
  assert.doesNotMatch(list.html, /连接自己的助手|技术详情|首次发言观察/);
  const spoofed = await responseView(await f.get(`${urls.guide}?owner=desk&mode=hosted&space=elsewhere`, tokens.instruction,
    { headers: { 'x-mode': 'hosted', 'x-actor': 'desk', 'x-scope': f.spaces.restricted.id } }));
  assert.deepEqual(spoofed, guide);
  assert(guide.html.includes(`--from &#39;${root.task!.owner}&#39;`));
  assert.match(guide.html, /whole referenced thread[\s\S]*same exact Board[\s\S]*effective rights may be broader[\s\S]*pending schedules/);
  assert(guide.html.includes(new Date(x.now - 1000).toISOString()));
  assert.doesNotMatch(guide.html, /离线事件尚未|ev18-observed-worker|ev18-root-author|&lt;narrow&gt;|ev18-other-owner/);
  for (const { html } of [guide, list, tech, guideEntry, await read(urls.assistants), await read(urls.guide)]) {
    assert.doesNotMatch(html, /ev18-forbidden|ev18-undisclosed-label|ev18-label-value-must-not-escape|work%2Frestricted|受限盘点空间/);
    for (let index = 0; index < 4; index++) {
      assert(!html.includes(new Date(x.now - 98765 - index).toISOString()), 'single-key foreign history must not disclose its timestamp');
    }
  }
  assert.deepEqual(await f.sdk.thread(root.id, { after: root.id }), before);
  assert.equal((await f.sdk.poll({ last: 1 })).cursor, cursor);
  for (const mismatch of [{ source: { ...f.source } }, { revision: f.inactiveBoardRevision() }, { spaceId: x.hidden.channel }]) {
    f.publishAgents({ ...x.grants.technical, ...mismatch });
    assert.doesNotMatch((await read(urls.detail, tokens.technical)).html, ordinaryHelp);
  }
  f.publishAgents(...Object.values(x.grants));
  assert.deepEqual(await read(urls.guide, f.tokens.reader).then(({ status }) => status), 200);
  f.denyDetail(root.id);
  assert.deepEqual(await read(urls.guide), missing);
  f.denyDetail(other.id);
  assert.equal((await read(urls.guide)).status, 503, 'unrelated detail refusal is not exact-target refusal');
  f.denyDetail(undefined);
  await x.deleteRoot();
  const calls = f.calls.length;
  assert.deepEqual(await read(urls.guide), missing);
  assert(f.calls.length > calls, 'authorized tombstone discovered by acquisition');
  assert.deepEqual(await read(urls.detail, tokens.technical), missing);
  for (const [fault, status] of [['throttled', 429], ['unavailable', 503]] as const) {
    f.changeFault(fault);
    for (const path of [urls.assistants, urls.guide]) {
      const response = await read(path);
      assert.equal(response.status, status);
      assert.doesNotMatch(response.html, /private upstream|<nav|id="agent-copy"|ev18-observed-worker/);
    }
  }
  f.changeFault(undefined);
  f.expireSessions();
  assert.doesNotMatch((await read(urls.other, tokens.technical)).html, ordinaryHelp);
});

test('EV18.agent-local K.routes: selected E4 qualifies absence; neither route admits channel denial or unqualified reads', async (t) => {
  const f = await deskLoopback(t, { agents: true });
  const x = f.agents!;
  const read = async (path: string) => responseView(await f.get(path, f.tokens.reader));
  const missing = await read('/absent');
  const absent = '999999';
  const absentGuide = `${f.urls.shared}/requests/${absent}/connect-agent`;
  const { reader } = x.grants;
  f.publishAgents({ ...reader, guides: [...reader.guides, { rootId: absent }] });
  f.denyDetail(x.other.id);
  const start = f.calls.length;
  assert.deepEqual(await read(absentGuide), missing);
  assert(f.calls.slice(start).includes('poll'), 'exact grant reached the real selection read');
  assert(!f.calls.slice(start).includes('detail'), 'qualified absence needs no unrelated detail');
  f.denyDetail(undefined);
  f.changeFault('selection-unavailable');
  for (const path of [absentGuide, x.urls.guide, x.urls.assistants]) {
    const result = await read(path);
    assert.equal(result.status, 503, path);
    assert.doesNotMatch(result.html, /private upstream|<nav|id="agent-copy"|ev18-observed-worker/);
  }
  f.changeFault(undefined);
  for (const path of [x.urls.guide, x.urls.assistants]) assert.equal((await read(path)).status, 200);
  f.denyChannel(x.root.channel);
  for (const path of [absentGuide, x.urls.guide, x.urls.assistants]) {
    const before = f.calls.length;
    assert.deepEqual(await read(path), missing);
    assert(f.calls.slice(before).includes('poll'), 'real Board channel denial, not preflight denial');
  }
  assert.equal((await read(f.urls.empty)).status, 200, 'unaffected selected read still works');
});

test('EV18.agent-local K.routes: unrelated publications carry owned facts in both directions without recovering removed grants', async (t) => {
  const f = await deskLoopback(t, { agents: true, connect: true });
  const x = f.agents!;
  const { reader } = x.grants;
  const read = async (path: string) => responseView(await f.get(path, f.tokens.reader));
  const missing = await read('/absent');
  const metadata = reader.technical[0]!.metadata![0]!;
  const labels = { ...metadata.labels };
  const principal = { ...reader.principal };
  const assistant = reader.list[0]!;
  const onset = { ...assistant.current[0]! };
  const renewed = { ...onset, observedAt: x.now - 500, validUntil: x.now + 1500 };
  const agent = { ...reader, principal, technical: [{ rootId: x.root.id, metadata: [{ ...metadata, labels }] }],
    list: [{ ...assistant, current: [], history: [{ offline: [onset, renewed] }] }] };
  f.publishAgents(agent);
  const paths = [x.urls.detail, x.urls.assistants, x.urls.guide];
  const owned = await Promise.all(paths.map(read));
  for (const { status } of owned) assert.equal(status, 200);
  assert.match(owned[0]!.html, /&lt;narrow&gt; &amp; keyboard/);
  for (const { html } of owned.slice(1)) {
    assert.match(html, /离线事件尚未确认解除/);
    for (const time of [onset.observedAt, renewed.observedAt]) assert(html.includes(new Date(time).toISOString()));
  }
  principal.subject = 'ev18-mutated-subject';
  labels.topic = 'ev18-mutated-label';
  onset.observedAt -= 1000;
  renewed.observedAt += 100;
  const snapshot = f.snapshot('ev18-owned-connect');
  const [bound] = snapshot.observations.binding!;
  assert(bound);
  const binding = { ...bound };
  f.publishConnect({ ...snapshot, observations: { ...snapshot.observations, binding: [binding] } });
  for (const [index, path] of paths.entries()) assert.deepEqual(await read(path), owned[index]);
  const connect = await read(f.urls.connections);
  assert.equal(connect.status, 200);
  assert(connect.html.includes(bound.channelName));
  binding.channelName = '#ev18-mutated-connect';
  f.publishAgents();
  assert.deepEqual(await read(f.urls.connections), connect);
  assert.deepEqual(await read(x.urls.assistants), missing);
  assert.deepEqual(await read(x.urls.guide), missing);
  f.publishConnect();
  assert.deepEqual(await read(x.urls.assistants), missing, 'Connect publication cannot restore removed agent grants');
  f.publishAgents(reader);
  assert.deepEqual(await read(f.urls.connections), missing, 'agent publication cannot restore removed Connect grants');
  assert.equal((await read(x.urls.assistants)).status, 200);
});

test('EV18.agent-local K.routes: versions, associations and conflicts', async (t) => {
  const f = await deskLoopback(t, { agents: true });
  const x = f.agents!;
  const token = f.tokens.reader;
  const { root, urls, grants: { reader } } = x;
  const read = async (path: string, cookie = token) => responseView(await f.get(path, cookie));
  const metadata = reader.technical[0]!.metadata![0]!;
  const row = reader.list[0]!;
  const original = (await read(urls.assistants)).html;
  assert(original.includes(`href="${urls.detail}"`) && original.includes(`href="${urls.guide}"`));
  assert(original.includes(new Date(x.now - 5000).toISOString()));
  f.publishAgents({ ...reader, list: [{ ...row, claim: { ...row.claim, spaceId: x.hidden.channel } }] });
  const nested = (await read(urls.assistants)).html;
  assert.match(nested, /当前请求未确认[\s\S]*离线事件尚未确认解除/);
  assert(nested.includes(new Date(x.now - 5000).toISOString()));
  for (const path of [urls.detail, urls.guide, `${f.urls.restricted}/requests/${root.id}`, `${f.urls.restricted}/requests/${x.hidden.id}`]) {
    assert(!nested.includes(`href="${path}"`), path);
  }
  assert(!nested.includes(x.hidden.channel));
  assert.deepEqual((await f.sdk.thread(root.id)).message, root, 'the mismatched nested reference did not change its live evidence');
  f.publishAgents(reader);
  assert.equal((await read(urls.assistants)).html, original);
  for (const extra of [
    { source: {} }, { revision: {} }, { spaceId: f.spaces.restricted.id }, { rootId: x.other.id },
    { messageId: x.first.id }, { messageVersion: metadata.messageVersion + 1 }, { generation: 2 },
  ]) {
    f.publishAgents({ ...reader, technical: [{ rootId: root.id, metadata: [{ ...metadata, ...extra }] }] });
    const { html, status } = await read(urls.detail);
    assert.equal(status, 200);
    assert.match(html, /未观察到标签/);
    assert(!html.includes(root.by.actor) && html.includes(root.task!.owner));
  }
  f.publishAgents({ ...reader, technical: [{ rootId: root.id, metadata: [
    metadata, { ...metadata, author: 'ev18-conflict-author', labels: { topic: 'ev18-conflict-label' } },
  ] }] });
  assert.doesNotMatch((await read(urls.detail)).html, /&lt;narrow&gt;|ev18-conflict|ev18-root-author/);
  f.publishAgents(reader, { ...reader });
  assert.doesNotMatch((await read(urls.detail)).html, /技术详情|连接自己的助手/);
  assert.equal((await read(urls.guide)).status, 404);
  f.publishAgents(reader);
  await x.deleteEarlier();
  assert((await read(urls.guide)).html.includes(new Date(x.now - 1000).toISOString()));
  await x.deleteFirst();
  assert.match((await read(urls.guide)).html, /未观察到该助手的首次发言/);
  await x.claim.release();
  const newer = (await f.sdk.thread(root.id)).message;
  assert.equal(newer.revision, root.revision);
  assert(newer.version > root.version);
  const advanced = await read(urls.detail);
  assert.match(advanced.html, /技术详情[\s\S]*未观察到标签/);
  assert(!advanced.html.includes(root.by.actor) && advanced.html.includes(root.task!.owner));
  assert.match((await read(urls.assistants)).html, /当前请求未确认[\s\S]*离线事件尚未确认解除/);
});

test('EV18.agent-local K.routes: optional revocation is S1 while held, reduced views only on a subsequent GET', async (t) => {
  const f = await deskLoopback(t, { agents: true, connect: true, filters: true });
  const x = f.agents!;
  const { urls } = x;
  const { reader } = f.tokens;
  const read = async (path: string) => responseView(await f.get(path, reader));
  const missing = await read('/absent');
  const mine = '/?view=list&space=work%2Fbugs&mine=1';
  const before = await read(mine);
  assert.deepEqual(resultLinks(before.html), [f.filters!.hrefs.match, f.filters!.hrefs.otherAssistant, f.filters!.hrefs.ready]);
  assert.equal((await read(f.urls.connections)).status, 200);
  const assistant = await read(urls.assistants);
  const start = f.pollAfter.length;
  f.publishAgents(...Object.values(x.grants));
  assert.deepEqual(await read(urls.assistants), assistant);
  assert(f.pollAfter[start] && f.pollAfter[start] !== '0', 'agent publication keeps the same nonzero reader checkpoint');
  assert.deepEqual(await read(mine), before);
  assert.equal((await read(f.urls.connections)).status, 200);
  f.publishConnect(f.snapshot('ev18-new-connect'));
  assert.deepEqual(await read(urls.assistants), assistant, 'explicitly retained agent times and history survive Connect publication');
  for (const [route, field, forbidden] of [
    [urls.detail, 'technical', '技术详情'], [urls.guide, 'list', '离线事件尚未确认解除'],
  ] as const) {
    for (const fault of [undefined, 'throttled', 'unavailable'] as const) {
      f.publishAgents(x.grants.reader);
      const opening = await read(route);
      assert(opening.html.includes(forbidden));
      if (field === 'technical') assert.match(opening.html, ordinaryHelp);
      const hold = f.pauseRead();
      const pending = read(route);
      try {
        await entered(hold);
        const reduced = { ...x.grants.reader };
        Reflect.deleteProperty(reduced, field);
        f.publishAgents(reduced);
        f.changeFault(fault);
      } finally { hold.release(); }
      assert.deepEqual(await pending, missing);
      f.changeFault(undefined);
      const current = await read(route);
      assert.equal(current.status, 200);
      assert(!current.html.includes(forbidden));
      assert.doesNotMatch(current.html, ordinaryHelp);
    }
  }
});

test('EV18.agent-local K.routes: same-Board publication distinguishes retained and withdrawn exact optional grants', async (t) => {
  for (const rename of [false, true]) {
    const f = await deskLoopback(t, { agents: true, rename });
    const x = f.agents!;
    const grant = x.grants.reader;
    const { reader } = f.tokens;
    const read = async (path: string) => responseView(await f.get(path, reader));
    const missing = await read('/absent');
    f.changeFault('unavailable');
    const retry = await read(x.urls.detail);
    assert.equal(retry.status, 503);
    f.changeFault(undefined);

    for (const [path, optional, retained, reduced] of [
      [x.urls.detail, '技术详情', `href="${x.urls.guide}"`, {
        ...grant, technical: grant.technical.filter(({ rootId }) => rootId !== x.root.id),
      }],
      [x.urls.guide, '离线事件尚未确认解除', `vb read &#39;${x.root.id}&#39;`, {
        ...grant, list: [{ target: { ...grant.list[0]!.target, actor: x.hiddenFirst.by.actor } }],
      }],
    ] as const) {
      for (const withdraw of [false, true]) {
        f.publishAgents(grant);
        const opening = await read(path);
        assert.equal(opening.status, 200);
        assert(opening.html.includes(optional) && opening.html.includes(retained));
        const hold = f.settings
          ? f.settings.pause('after', 'read', { select: (trace) => trace.path === path })
          : f.pausePostReadAuth(reader);
        const pending = read(path);
        try {
          await entered<unknown>(hold);
          f.publishAgents(withdraw ? reduced : grant);
        } finally { hold.release(); }
        assert.deepEqual(await pending, withdraw ? missing : retry);

        const fresh = await read(path);
        assert.equal(fresh.status, 200);
        assert(fresh.html.includes(retained), 'independent grant still reaches the fresh view');
        assert.equal(fresh.html.includes(optional), !withdraw);
      }
    }
  }
});

test('EV18.agent-local K.routes: held standalone guide distinguishes Board revision drift from exact grant loss', async (t) => {
  for (const withdraw of [false, true]) {
    const f = await deskLoopback(t, { agents: true });
    const x = f.agents!;
    const { guide, otherGuide } = x.urls;
    const { reader } = f.tokens;
    const read = async (path: string) => responseView(await f.get(path, reader));
    const missing = await read('/absent');
    assert.equal(missing.status, 404);
    f.changeFault('unavailable');
    const retry = await read(guide);
    assert.equal(retry.status, 503);
    f.changeFault(undefined);

    const recipe = `vb read &#39;${x.root.id}&#39;`;
    const opening = await read(guide);
    assert.equal(opening.status, 200);
    assert(opening.html.includes(recipe));
    const hold = f.pausePostReadAuth(reader);
    const pending = read(guide);
    let calls: number;
    try {
      await entered(hold);
      // This channel already has no Board read right, so the rights and audience are unchanged.
      f.revokeSourceRead(f.spaces.noRights.id, (revision) => {
        assert.notEqual(revision, x.grants.reader.revision);
        const grant = x.registrations(f.source, revision).reader;
        return [withdraw ? { ...grant, guides: grant.guides.filter(({ rootId }) => rootId !== x.root.id) } : grant];
      });
      calls = f.calls.length;
    } finally { hold.release(); }
    assert.deepEqual(await pending, withdraw ? missing : retry);
    assert.equal(f.calls.length, calls, 'the held GET cannot acquire on the successor binding');

    const fresh = await read(guide);
    if (withdraw) {
      assert.deepEqual(fresh, missing);
      assert.equal(f.calls.length, calls, 'the fresh GET without the exact grant cannot acquire Board');
    } else {
      assert.equal(fresh.status, 200);
      assert(fresh.html.includes(recipe));
      assert(f.calls.length > calls, 'only the fresh GET acquires on the successor binding');
    }
    const sibling = await read(otherGuide);
    assert.equal(sibling.status, 200);
    assert(sibling.html.includes(`vb read &#39;${x.other.id}&#39;`));
  }
});

test('EV18.agent-local K.routes: withdrawing another root’s technical grant keeps held ungranted detail opaque', async (t) => {
  const f = await deskLoopback(t, { agents: true });
  const x = f.agents!;
  const { detail, other, guide } = x.urls;
  const read = async (path: string) => responseView(await f.get(path, f.tokens.reader));
  const grant = x.grants.reader;
  f.publishAgents({ ...grant, technical: grant.technical.filter(({ rootId }) => rootId === x.other.id) });
  f.changeFault('unavailable');
  const retry = await read(detail);
  assert.equal(retry.status, 503);
  f.changeFault(undefined);

  const opening = await read(detail);
  assert.equal(opening.status, 200);
  assert(!opening.html.includes('技术详情'));
  assert.doesNotMatch(opening.html, ordinaryHelp);
  assert(opening.html.includes(`href="${guide}"`));
  assert.match((await read(other)).html, ordinaryHelp);
  const hold = f.pausePostReadAuth(f.tokens.reader);
  const pending = read(detail);
  try {
    await entered(hold);
    f.publishAgents({ ...grant, technical: [] });
  } finally { hold.release(); }
  assert.deepEqual(await pending, retry);
  const fresh = await read(detail);
  assert.equal(fresh.status, 200);
  assert(!fresh.html.includes('技术详情'));
  assert.doesNotMatch(fresh.html, ordinaryHelp);
  assert(fresh.html.includes(`href="${guide}"`));
  const sibling = await read(other);
  assert.equal(sibling.status, 200);
  assert(!sibling.html.includes('技术详情'));
  assert.doesNotMatch(sibling.html, ordinaryHelp);
});

test('EV18.agent-local K.routes: a held admitted batch superseded on the same reconciler is stale, not S1 or old HTML', async (t) => {
  const f = await deskLoopback(t, { agents: true });
  const x = f.agents!;
  const { reader } = f.tokens;
  const { assistants, guide } = x.urls;
  for (const path of [guide, assistants]) {
    const hold = f.pausePostReadAuth(reader);
    const pending = f.get(path, reader);
    try {
      await entered(hold);
      await f.sdk.reply(x.root.id, `New admitted observation: ${path}`);
      assert.equal((await responseView(await f.get(path, reader))).status, 200);
    } finally { hold.release(); }
    const stale = await responseView(await pending);
    assert.equal(stale.status, 503);
    assert.match(stale.html, /暂时无法确认最新内容/);
    assert.doesNotMatch(stale.html, /<nav|id="agent-copy"|ev18-observed-worker/);
  }
});

for (const route of ['assistants', 'guide'] as const) for (const capability of ['source', 'revision'] as const) {
  test(`EV18.agent-local K.routes: ${route} rejects only the wrong registration ${capability} before Board acquisition`, async (t) => {
    const f = await deskLoopback(t, { agents: true });
    const x = f.agents!;
    const path = x.urls[route];
    const read = async (url: string) => responseView(await f.get(url, f.tokens.reader));
    const missing = await read('/absent');
    assert.equal(missing.status, 404);

    const exact = x.grants.reader;
    const different = capability === 'source' ? { ...f.source } : f.inactiveBoardRevision();
    f.publishAgents({ ...exact, [capability]: different });
    const calls = f.calls.length;
    assert.deepEqual(await read(path), missing);
    assert.equal(f.calls.length, calls, 'mismatched registration must not reach Board');

    f.publishAgents(exact);
    const current = await read(path);
    assert.equal(current.status, 200);
    assert(current.html.includes(route === 'assistants' ? '空间助手观察' : `vb read &#39;${x.root.id}&#39;`));
    assert(f.calls.length > calls, 'the current exact grant reaches Board');
  });
}

for (const change of ['expireSessions', 'removeReaderMembership', 'revokeReaderAudience', 'revokeSourceRead', 'publishAgents'] as const) {
  test(`EV18.agent-local K.routes: ${change} beats a held selected read or terminal fault`, async (t) => {
    for (const route of ['assistants', 'guide'] as const) for (const fault of [undefined, 'throttled', 'unavailable'] as const) {
      const f = await deskLoopback(t, { agents: true });
      const x = f.agents!;
      const { reader } = f.tokens;
      const missing = await responseView(await f.get('/absent', reader));
      const path = x.urls[route];
      const restricted = `${f.urls.restricted}${route === 'assistants' ? '/assistants' : `/requests/${x.hidden.id}/connect-agent`}`;
      const provision = (revision: object) => {
        const grants = x.registrations(f.source, revision);
        return [...Object.values(grants), {
          ...grants.reader, principal: { issuer: grants.reader.principal.issuer, subject: 'reviewer' },
          spaceId: x.hidden.channel, technical: [], list: [], guides: [{ rootId: x.hidden.id }],
        }];
      };
      f.publishAgents(...provision(x.grants.reader.revision));
      assert.equal((await f.get(path, reader)).status, 200);
      const hasCanary = change !== 'expireSessions';
      if (hasCanary) assert.equal((await f.get(restricted, f.tokens.reviewer)).status, 200);
      const hold = f.pauseRead();
      const pending = f.get(path, reader);
      try {
        await entered(hold);
        if (change === 'revokeReaderAudience' || change === 'revokeSourceRead') f[change](f.spaces.shared.id, provision);
        else if (change === 'publishAgents') f.publishAgents(...provision(x.grants.reader.revision).slice(1));
        else f[change]();
        f.changeFault(fault);
      } finally { hold.release(); }
      assert.deepEqual(await responseView(await pending), missing);
      f.changeFault(undefined);
      const calls = f.calls.length;
      assert.deepEqual(await responseView(await f.get(path, reader)), missing);
      assert.equal(f.calls.length, calls);
      if (hasCanary) {
        const canary = await responseView(await f.get(restricted, f.tokens.reviewer));
        assert.equal(canary.status, 200);
        assert(canary.html.includes(route === 'assistants' ? '空间助手观察' : `vb read &#39;${x.hidden.id}&#39;`));
        assert(f.calls.length > calls, 'unaffected exact grant reached Board');
      }
    }
  });
}

type DeliveryFixture = Awaited<ReturnType<typeof deskLoopback>>;

function issuedFiles(html: string) {
  return [...html.matchAll(/<a class="file-link" download href="([^"]+)"/g)].map((match) => match[1]!.replaceAll('&amp;', '&'));
}

async function links(f: DeliveryFixture) {
  const detail = await f.get(f.delivery!.path, f.tokens.reader);
  assert.equal(detail.status, 200);
  const files = issuedFiles(await detail.text());
  return f.delivery!.joins.flatMap(({ file }) => {
    const href = files.find((href) => href.includes(`/attachments/${file.id}?`));
    return href ? [href] : [];
  });
}

async function sdkBytes(f: DeliveryFixture, id: string) {
  const response = await f.sdk.download(id);
  assert.equal(response.status, 200);
  return Buffer.from(await response.arrayBuffer());
}

async function verifyFile(f: DeliveryFixture, href: string, id: string, token = f.tokens.reader, name = deliveryName) {
  const response = await f.get(href, token);
  assert.equal(response.status, 200);
  const expected = await sdkBytes(f, id);
  assert.equal(response.headers.get('content-type'), 'application/octet-stream');
  assert.equal(response.headers.get('content-length'), String(expected.length));
  assert.equal(response.headers.get('content-security-policy'), "sandbox; default-src 'none'");
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  const filename = /^(?:attachment; filename="download"; filename\*=UTF-8'')([A-Za-z0-9_.!~%-]+)$/
    .exec(response.headers.get('content-disposition') ?? '');
  assert(filename);
  assert.equal(decodeURIComponent(filename[1]!), name);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), expected);
}

function wire(f: DeliveryFixture, href: string, token?: string, method = 'GET', headers = {}) {
  const result = Promise.withResolvers<{ status: number; headers: [string, string | string[]][]; body: Buffer }>();
  const flow = { responses: 0, chunks: 0 };
  const client = request(f.origin + href, { method, headers: {
    ...(token !== undefined && { cookie: `${deskSessionCookie}=${token}` }), ...headers,
  } }, (response) => {
    flow.responses++;
    const chunks: Buffer[] = [];
    response.on('data', (chunk: Buffer) => { flow.chunks++; chunks.push(chunk); });
    response.once('error', result.reject);
    response.once('end', () => {
      const headers = Object.entries(response.headers).flatMap(([key, value]): [string, string | string[]][] =>
        value === undefined || key === 'date' ? [] : [[key, value]]).sort(([a], [b]) => a.localeCompare(b));
      result.resolve({ status: response.statusCode!, headers, body: Buffer.concat(chunks) });
    });
  });
  client.once('error', result.reject);
  client.end();
  void result.promise.catch(() => {});
  return { client, flow, done: result.promise };
}

const malformedFile = '/spaces/work/requests/0/messages/0/attachments/invalid';

test('I3dr DR2/3/7: exact root, later ordinary reply and later work-note deliver independent bytes, without protocol fallbacks', async (t) => {
  const f = await deskLoopback(t, { delivery: true, large: true });
  const data = f.delivery!;
  const hrefs = await links(f);
  assert.equal(hrefs.length, data.joins.length);
  assert(f.operations.some(({ rootId, cursor }) => rootId === data.root.id && cursor === data.after));
  assert.equal(new Set(data.joins.slice(0, 3).map(({ file }) => file.id)).size, 3);
  const decoded: string[] = [];
  for (const [index, { carrying, file }] of data.joins.entries()) {
    const href = hrefs[index]!;
    assert.equal(new URL(href, f.origin).pathname, `${data.path}/messages/${carrying.id}/attachments/${file.id}`);
    assert.equal(new URL(href, f.origin).searchParams.get('version'), String(carrying.version));
    await verifyFile(f, href, file.id, f.tokens.reader, file.name);
    if (index < 3) {
      assert.equal(file.name, deliveryName);
      assert.equal(file.size, 11);
      decoded.push((await sdkBytes(f, file.id)).toString());
    } else assert.equal(file.size, 4_194_304);
  }
  assert.equal(new Set(decoded).size, 3);
  const missing = await wire(f, malformedFile).done;
  assert.equal(missing.status, 404);
  const count = f.byteCalls.length;
  const acq = f.calls.length;
  for (const token of [undefined, 'invalid', f.tokens.empty, f.tokens.otherIssuer, f.wrongScopeToken])
    for (const href of hrefs) assert.deepEqual(await wire(f, href, token).done, missing);
  assert.deepEqual(await wire(f, hrefs[0]!, undefined, 'GET', {
    cookie: `${deskSessionCookie}=${f.tokens.reader}; ${deskSessionCookie}=${f.tokens.reviewer}`,
    authorization: `Bearer ${f.tokens.reader}`, 'x-desk-principal': 'reader', 'x-board-space': 'work',
  }).done, missing);
  for (const method of ['HEAD', 'POST', 'PUT', 'DELETE']) {
    const control = await wire(f, malformedFile, undefined, method).done;
    assert.equal(control.status, 404);
    if (method === 'HEAD') assert.equal(control.body.length, 0);
    assert.deepEqual(await wire(f, hrefs[0]!, f.tokens.reader, method).done, control);
  }
  for (const header of ['range', 'if-range', 'if-match', 'if-none-match', 'if-modified-since', 'if-unmodified-since'])
    assert.deepEqual(await wire(f, hrefs[0]!, f.tokens.reader, 'GET', { [header]: 'bytes=0-1' }).done, missing);
  for (const href of [
    hrefs[0]! + '&filename=other', hrefs[0]! + '&version=42', hrefs[0]!.replace('version=', 'version=0'),
    hrefs[0]!.replace('/messages/', '/messages/0'), hrefs[0]!.replace('/work/', '/%77ork/'),
  ]) assert.deepEqual(await wire(f, href, f.tokens.reader).done, missing, href);
  assert.equal(f.calls.length, acq);
  const [root, reply] = data.joins;
  for (const href of [
    hrefs[1]!.replace(reply!.file.id, root!.file.id),
    hrefs[1]!.replace(data.path, f.urls.active),
    hrefs[1]!.replace(f.urls.shared, f.urls.restricted),
  ]) assert.deepEqual(await wire(f, href, f.tokens.reviewer).done, missing);
  assert.equal(f.byteCalls.length, count);
  assert.deepEqual(f.writeCalls, []);
});

for (const change of ['expiry', 'session', 'team', 'roster', 'audience', 'rights', 'publication', 'source', 'root deletion'] as const) {
  test(`I3dr DR3: literal issued URLs after ${change}`, async (t) => {
    const f = await deskLoopback(t, { delivery: true });
    const data = f.delivery!;
    const saved = await links(f);
    const token = f.tokens.reader;
    for (const [index, { file }] of data.joins.entries()) await verifyFile(f, saved[index]!, file.id, token);
    const original = f.currentPublication();
    switch (change) {
      case 'expiry': f.expireSessions(); break;
      case 'session': await f.auth.revokeSession(token); break;
      case 'team': f.removeReaderMembership(); break;
      case 'roster': f.removeReader(); break;
      case 'audience': f.revokeReaderAudience(f.spaces.shared.id); break;
      case 'rights': f.revokeSourceRead(f.spaces.shared.id); break;
      case 'publication': f.publishAgents(); break;
      case 'source': await f.selectUnrelatedBoardRevision(); break;
      case 'root deletion': await data.uploader.delete(data.root.id); break;
    }
    if (change === 'expiry' || change === 'session' || change === 'team' || change === 'root deletion')
      assert.equal(f.currentPublication(), original);
    const before = f.byteCalls.length;
    const missing = await wire(f, malformedFile).done;
    assert.equal(missing.status, 404);
    for (const href of saved) assert.deepEqual(await wire(f, href, token).done, missing);
    assert.equal(f.byteCalls.length, before);
  });
}

test('I3dr DR3: deleting only the work note invalidates its literal issued URL', async (t) => {
  const f = await deskLoopback(t, { delivery: true });
  const data = f.delivery!;
  const token = f.tokens.reader;
  const [, replyHref, noteHref] = await links(f);
  const [, reply, note] = data.joins;
  await verifyFile(f, noteHref!, note!.file.id, token);
  const missing = await wire(f, malformedFile).done;
  assert.equal(missing.status, 404);
  const publication = f.currentPublication();

  await data.uploader.delete(note!.carrying.id);
  assert.equal(f.currentPublication(), publication);
  const before = f.byteCalls.length;
  assert.deepEqual(await wire(f, noteHref!, token).done, missing);
  assert.equal(f.byteCalls.length, before);
  await verifyFile(f, replyHref!, reply!.file.id, token);
  assert.deepEqual(f.byteCalls.slice(before), [reply!.file.id]);
});

test('I3dr DR6: current generation cannot authorize bytes without the exact Board read right', async (t) => {
  const f = await deskLoopback(t, { delivery: true });
  const token = f.tokens.reader;
  const { noRights } = f.spaces;
  const bytes = Buffer.from('service-readable file without a Desk Board read grant');
  const file = await f.sdk.upload({ name: deliveryName, type: 'text/plain', data: bytes });
  const { task } = await f.sdk.tasks.create(noRights.id, { text: 'Board read right required', attachments: [file.id] });
  const { message } = await f.sdk.thread(task.id);
  assert.equal(message.channel, noRights.id);
  assert.deepEqual(message.attachments, [file]);
  assert.deepEqual(await sdkBytes(f, file.id), bytes);

  const [permitted] = await links(f);
  assert(permitted);
  const generation = new URL(permitted, f.origin).searchParams.get('generation');
  assert(generation);
  const denied = `${f.urls.noRights}/requests/${task.id}/messages/${message.id}/attachments/${file.id}` +
    `?version=${message.version}&generation=${generation}`;
  const missing = await wire(f, malformedFile).done;
  assert.equal(missing.status, 404);
  const reads = f.calls.length;
  const downloads = f.byteCalls.length;
  assert.deepEqual(await wire(f, denied, token).done, missing);
  assert.equal(f.calls.length, reads);
  assert.equal(f.byteCalls.length, downloads);

  const allowedFile = f.delivery!.joins[0]!.file.id;
  await verifyFile(f, permitted, allowedFile, token);
  assert.deepEqual(f.byteCalls.slice(downloads), [allowedFile]);
});

test('I3dr DR6: retire before same-listener handoff; unchanged carrying tuples authorize only fresh links', async (t) => {
  const f = await deskLoopback(t, { delivery: true });
  const data = f.delivery!;
  const old = await links(f);
  const initial = f.currentPublication()!;
  const before = await f.sdk.thread(data.root.id, { after: data.after });
  const missing = await wire(f, malformedFile).done;
  f.publishConnect();
  f.selectPublication(initial);
  for (const href of old) assert.deepEqual(await wire(f, href, f.tokens.reader).done, missing);
  f.publishAgents();
  const live = await links(f);
  await verifyFile(f, live[0]!, data.joins[0]!.file.id);
  const publication = f.currentPublication()!;
  f.withdrawDelivery();
  f.selectPublication(publication);
  assert.deepEqual(await wire(f, live[0]!, f.tokens.reader).done, missing);
  f.publishConnect();
  assert.deepEqual(await links(f), []);
  f.replaceDeliveryOwner();
  assert.deepEqual(await f.sdk.thread(data.root.id, { after: data.after }), before);
  const fresh = await links(f);
  const count = f.byteCalls.length;
  for (const href of [...old, ...live]) assert.deepEqual(await wire(f, href, f.tokens.reader).done, missing);
  assert.deepEqual(await wire(f, fresh[0]!, f.tokens.empty).done, missing);
  assert.deepEqual(await wire(f, fresh[1]!.replace(data.joins[1]!.file.id, data.joins[0]!.file.id), f.tokens.reader).done, missing);
  assert.equal(f.byteCalls.length, count);
  for (const [index, { file }] of data.joins.entries()) await verifyFile(f, fresh[index]!, file.id);
});

function heldDownload(f: DeliveryFixture, reject = false) {
  const seen = Promise.withResolvers<Response>();
  const release = Promise.withResolvers<void>();
  f.setDownloadResult(async (response) => {
    seen.resolve(response);
    await release.promise;
    if (reject) {
      await response.body?.cancel();
      throw new BoardError('backend_unavailable', 'private retained-byte failure sentinel', 502);
    }
    return response;
  });
  return { entered: seen.promise, release: release.resolve };
}

for (const change of ['unchanged', 'delete reply', 'delete root', 'edit', 'reaction', 'delete with byte failure'] as const) {
  test(`I3dr DR4: closing observation after held response — ${change}`, async (t) => {
    const f = await deskLoopback(t, { delivery: true });
    const data = f.delivery!;
    const selected = change === 'delete root' || change === 'delete with byte failure' ? 0 : 1;
    const { carrying, file } = data.joins[selected]!;
    const href = (await links(f))[selected]!;
    const expected = await sdkBytes(f, file.id);
    const missing = await wire(f, malformedFile).done;
    const hold = heldDownload(f, change === 'delete with byte failure');
    const pending = wire(f, href, f.tokens.reader);
    try {
      await entered(hold);
      assert.deepEqual(pending.flow, { responses: 0, chunks: 0 });
      if (change.startsWith('delete')) await data.uploader.delete(carrying.id);
      if (change === 'edit') await data.uploader.edit(carrying.id, '新版回复');
      if (change === 'reaction') {
        await data.uploader.react(carrying.id, '👍');
        const updated = (await f.sdk.thread(data.root.id, { after: data.after })).replies.find(({ id }) => id === carrying.id)!;
        assert(updated.version > carrying.version);
        assert.equal(updated.revision, carrying.revision);
      }
      assert.deepEqual(await sdkBytes(f, file.id), expected);
      assert.equal(pending.flow.responses, 0);
    } finally { hold.release(); }
    const result = await pending.done;
    assert.equal(pending.flow.responses, 1);
    if (change === 'unchanged') {
      assert.equal(result.status, 200);
      assert.deepEqual(result.body, expected);
    } else {
      assert.deepEqual(result, missing);
      const before = f.byteCalls.length;
      assert.deepEqual(await wire(f, href, f.tokens.reader).done, missing);
      assert.equal(f.byteCalls.length, before);
    }
  });
}

for (const branch of ['ready bytes', 'ready error', 'negative error', 'negative control', 'auth failure', 'retired auth failure',
  'revoked session', 'expired session', 'lost team', 'lost rights'] as const) {
  test(`I3dr DR5: final pre-lookup publication gate — ${branch}`, { timeout: 5000 }, async (t) => {
    const f = await deskLoopback(t, { delivery: true });
    const data = f.delivery!;
    const token = f.tokens.reader;
    const publication = f.currentPublication();
    const href = (await links(f))[0]!;
    const missing = await wire(f, malformedFile).done;
    f.changeFault('unavailable');
    const unavailable = await wire(f, f.urls.active, token).done;
    assert.equal(unavailable.status, 503);
    f.changeFault(undefined);
    const negative = branch.startsWith('negative');
    const authFailure = branch.endsWith('auth failure');
    const hold = heldDownload(f, negative || branch === 'ready error');
    let unchanged = 0;
    let final: ReturnType<DeliveryFixture['pauseSessionLookup']> | undefined;
    const closingScan = Promise.withResolvers<void>();
    const pending = wire(f, href, token);
    try {
      await entered(hold);
      if (negative) await data.uploader.delete(data.root.id);
      f.setPollObserver((page, after) => {
        if (page.cursor === after && ++unchanged === 2) {
          // The actual closing scan returned; its post-acquisition credential lookup
          // must settle before the next (final publication) lookup is allowed to enter.
          final = f.pauseSessionLookup(token, 2, authFailure);
          closingScan.resolve();
        }
      });
      hold.release();
      await entered({ entered: closingScan.promise });
      await entered(final!);
      assert.deepEqual(pending.flow, { responses: 0, chunks: 0 });
      if (branch === 'retired auth failure') {
        f.replaceDeliveryOwner();
        const [replacement] = await links(f);
        assert.notEqual(replacement, href);
        assert.deepEqual(await wire(f, href, token).done, missing);
        assert.deepEqual(await wire(f, replacement!, f.tokens.reviewer).done, unavailable);
        assert.equal(f.byteCalls.length, 1);
      } else if (branch === 'revoked session') await f.auth.revokeSession(token);
      else if (branch === 'expired session') f.expireSessions();
      else if (branch === 'lost team') f.removeReaderMembership();
      else if (branch === 'lost rights') f.revokeSourceRead(f.spaces.shared.id);
      else if (branch === 'negative error' || branch.startsWith('ready')) {
        const superseding = await wire(f, f.urls.active, f.tokens.reviewer).done;
        assert.equal(superseding.status, 200);
        assert.match(superseding.body.toString(), /修复手机按钮遮挡/);
        assert.equal(f.currentPublication(), publication);
        assert.deepEqual(pending.flow, { responses: 0, chunks: 0 });
      }
    } finally {
      hold.release();
      final?.release();
    }
    const response = await pending.done;
    assert.equal(pending.flow.responses, 1);
    const noLongerAuthorized = branch === 'retired auth failure' || branch.endsWith('session') || branch.startsWith('lost');
    assert.deepEqual(response, branch === 'negative control' || noLongerAuthorized ? missing : unavailable);
    for (const forbidden of ['content-disposition', 'location', 'retry-after', 'content-range', 'etag', 'last-modified'])
      assert(!response.headers.some(([key]) => key === forbidden), forbidden);
    assert.doesNotMatch(response.body.toString(), /private retained-byte failure|验证 'quoted'|附件请求|<p>root<\/p>/);
  });
}

for (const phase of ['opening', 'closing'] as const) for (const reject of [false, true]) {
  test(`I3dr DR5: ${phase} later detail ${reject ? 'rejection' : 'fulfillment'} stays private after session revoke`, async (t) => {
    const f = await deskLoopback(t, { delivery: true });
    const data = f.delivery!;
    const href = (await links(f))[0]!;
    const missing = await wire(f, malformedFile).done;
    const state = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    f.setDetailResult(async (page, id, after) => {
      if (id !== data.root.id || after !== data.after || f.byteCalls.length !== (phase === 'opening' ? 0 : 1)) return page;
      state.resolve();
      await release.promise;
      if (reject) throw new BoardError('rate_limited', 'private held-page error', 429, { retryAfter: 60 });
      return page;
    });
    const pending = wire(f, href, f.tokens.reader);
    try {
      await entered({ entered: state.promise });
      const acquisitions = f.calls.length;
      await f.auth.revokeSession(f.tokens.reader);
      assert.equal(pending.flow.responses, 0);
      release.resolve();
      assert.deepEqual(await pending.done, missing);
      assert.equal(f.calls.length, acquisitions);
    } finally { release.resolve(); }
    f.setDetailResult();
    await verifyFile(f, href, data.joins[0]!.file.id, f.tokens.reviewer);
  });
}

test('I3dr DR7: a held native end keeps the single reservation through real finish', async (t) => {
  const f = await deskLoopback(t, { delivery: true });
  const [href, other] = await links(f);
  const end = f.pauseFileEnd();
  const first = wire(f, href!, f.tokens.reader);
  try {
    const res = await end.entered;
    const finish = once(res, 'finish');
    assert.equal(res.writableFinished, false);
    assert.equal(first.flow.responses, 0);
    assert.equal((await wire(f, other!, f.tokens.reviewer).done).status, 503);
    assert.equal(f.byteCalls.length, 1);
    end.release();
    await finish;
  } finally { end.release(); }
  assert.equal((await first.done).status, 200);
  await verifyFile(f, other!, f.delivery!.joins[1]!.file.id);
});

test('I3dr DR7: malformed real byte responses are private and never forward headers or partial bytes', async (t) => {
  const f = await deskLoopback(t, { delivery: true });
  const [href] = await links(f);
  f.changeFault('unavailable');
  const unavailable = await wire(f, f.urls.active, f.tokens.reader).done;
  f.changeFault(undefined);
  assert.equal(unavailable.status, 503);
  for (const fault of ['status', 'location', 'redirected', 'encoding', 'mime', 'length', 'malformed length',
    'short', 'excess', 'rejection'] as const) {
    let wrapped: Response | undefined;
    let upstream: ReadableStream<Uint8Array> | undefined;
    f.setDownloadResult((real) => {
      const headers = new Headers(real.headers);
      headers.set('x-private-file', 'private provider sentinel');
      if (fault === 'location') headers.set('location', '/private-upstream');
      if (fault === 'encoding') headers.set('content-encoding', 'gzip');
      if (fault === 'mime') headers.set('content-type', 'image/svg+xml');
      if (fault === 'length') headers.set('content-length', '12');
      if (fault === 'malformed length') headers.set('content-length', '011');
      let body = upstream = real.body!;
      if (fault === 'short' || fault === 'excess' || fault === 'rejection') {
        const original = body.getReader();
        body = new ReadableStream({
          async pull(controller) {
            try {
              const chunk = await original.read();
              if (chunk.done) {
                original.releaseLock();
                controller.close();
              } else if (fault === 'rejection') {
                await original.cancel();
                original.releaseLock();
                controller.error(new Error('private stream rejection'));
              } else if (fault === 'short') controller.enqueue(chunk.value.subarray(1));
              else {
                controller.enqueue(chunk.value);
                controller.enqueue(chunk.value.subarray(0, 1));
              }
            } catch (error) { controller.error(error); }
          },
          async cancel() {
            if (!upstream!.locked) return;
            try { await original.cancel(); }
            finally { original.releaseLock(); }
          },
        }, { highWaterMark: 0 });
      }
      wrapped = new Response(body, { headers, status: fault === 'status' ? 202 : 200 });
      if (fault === 'redirected') Object.defineProperty(wrapped, 'redirected', { value: true });
      return wrapped;
    });
    assert.deepEqual(await wire(f, href!, f.tokens.reader).done, unavailable, fault);
    assert.equal(wrapped?.body?.locked, false, fault);
    assert.equal(upstream?.locked, false, fault);
  }
  f.setDownloadResult();
  await verifyFile(f, href!, f.delivery!.joins[0]!.file.id);
});

for (const phase of ['response', 'chunk'] as const) for (const stop of ['none', 'team', 'close'] as const) {
  test(`I3dr DR7: ${phase} ownership while held — ${stop}`, { timeout: 6000 }, async (t) => {
    const f = await deskLoopback(t, { delivery: true });
    const [href, second] = await links(f);
    const reached = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const finishedCancel = Promise.withResolvers<void>();
    let body: ReadableStream<Uint8Array> | undefined;
    let upstream: ReadableStream<Uint8Array> | undefined;
    let reads = 0;
    let cancels = 0;
    f.setDownloadResult(async (real) => {
      upstream = real.body!;
      const source = upstream.getReader();
      body = new ReadableStream({
        async pull(controller) {
          reads++;
          const first = await source.read();
          if (phase === 'chunk' && reads === 1) {
            reached.resolve();
            await release.promise;
          }
          if (cancels) return;
          if (first.done) {
            source.releaseLock();
            controller.close();
          } else controller.enqueue(first.value);
        },
        async cancel() {
          cancels++;
          await release.promise;
          try { await source.cancel(); }
          finally {
            source.releaseLock();
            finishedCancel.resolve();
          }
        },
      }, { highWaterMark: 0 });
      if (phase === 'response') {
        reached.resolve();
        await release.promise;
      }
      return new Response(body, { status: real.status, headers: real.headers });
    });
    const missing = await wire(f, malformedFile).done;
    // The transport oracle must attach to the held request, not the malformed control.
    const transport = f.nextFileTransport();
    const pending = wire(f, href!, f.tokens.reader);
    try {
      await entered({ entered: reached.promise });
      assert.deepEqual(pending.flow, { responses: 0, chunks: 0 });
      if (stop === 'team') f.removeReaderMembership();
      if (stop === 'close') {
        const closed = once(await transport, 'close');
        pending.client.destroy();
        await closed;
        await assert.rejects(pending.done);
      }
      assert.equal((await wire(f, second!, f.tokens.reviewer).done).status, 503);
      assert.equal(f.byteCalls.length, 1);
    } finally { release.resolve(); }
    if (stop !== 'close') {
      const result = await pending.done;
      assert.equal(pending.flow.responses, 1);
      if (stop === 'team') assert.deepEqual(result, missing);
      else assert.deepEqual(result.body, await sdkBytes(f, f.delivery!.joins[0]!.file.id));
    }
    if (stop !== 'none') {
      await finishedCancel.promise;
      // Allow the joined cancellation continuation to release the reader lock, not a delay
      // standing in for transport completion.
      const turn = Promise.withResolvers<void>();
      setImmediate(turn.resolve);
      await turn.promise;
      assert.equal(cancels, 1);
      assert.equal(reads, phase === 'chunk' ? 1 : 0);
    }
    assert.equal(body?.locked, false);
    assert.equal(upstream?.locked, false);
    f.setDownloadResult();
    await verifyFile(f, second!, f.delivery!.joins[1]!.file.id, f.tokens.reviewer);
  });
}

test('I3dr DR5: initial exact-root scoped denial is stamped; unknown closing cannot publish buffered bytes', async (t) => {
  const f = await deskLoopback(t, { delivery: true });
  const data = f.delivery!;
  const [href, reply] = await links(f);
  const missing = await wire(f, malformedFile).done;
  f.denyDetail(data.root.id);
  assert.deepEqual(await wire(f, href!, f.tokens.reader).done, missing);
  assert.deepEqual(f.byteCalls, []);
  f.denyDetail(undefined);
  const absent = reply!.replace(`/messages/${data.reply.id}/`, '/messages/99999/');
  assert.deepEqual(await wire(f, absent, f.tokens.reader).done, missing);
  f.changeFault('unavailable');
  const unavailable = await wire(f, f.urls.active, f.tokens.reader).done;
  f.changeFault(undefined);
  for (const fault of ['missing array', 'contradiction', 'omitted reply', 'expired throttle', 'transport'] as const) {
    const hold = heldDownload(f);
    const pending = wire(f, reply!, f.tokens.reader);
    try {
      await entered(hold);
      const affected = (row: typeof data.joins[number]['carrying']) => {
        if (row.id !== data.reply.id) return row;
        if (fault === 'missing array') delete (row as Partial<typeof row>).attachments;
        else if (fault === 'contradiction') row.attachments[0]!.name = 'contradiction sentinel';
        return row;
      };
      f.setDetailResult((page) => fault === 'omitted reply'
        ? { ...page, replies: page.replies.filter(({ id }) => id !== data.reply.id) }
        : { ...page, replies: page.replies.map(affected) });
      if (fault === 'transport') f.changeFault('unavailable');
      if (fault === 'expired throttle') f.setDetailResult(() => {
        throw new BoardError('rate_limited', 'private expired throttle', 429, { retryAfter: 0 });
      });
      assert.equal(pending.flow.responses, 0);
    } finally { hold.release(); }
    assert.deepEqual(await pending.done, unavailable, fault);
    f.changeFault(undefined);
    f.setDetailResult();
    f.setDownloadResult();
    await verifyFile(f, reply!, data.joins[1]!.file.id);
  }
});

test('I3dr DR7: canonical zero and oversize observations remain protected metadata, never local byte service', async (t) => {
  const f = await deskLoopback(t, { delivery: true });
  const [root, reply, note] = f.delivery!.joins;
  f.setFileSizes(new Map([[root!.file.id, 0], [reply!.file.id, 4_194_305]]));
  const detail = await f.get(f.delivery!.path, f.tokens.reader);
  assert.equal(detail.status, 200);
  const html = await detail.text();
  assert.match(html, /<title>请求详情 · Board Desk<\/title>/);
  assert.match(html, /0 字节 · 本地下载仅支持 1–4,194,304 字节/);
  assert.match(html, /4194305 字节 · 本地下载仅支持 1–4,194,304 字节/);
  const [working] = issuedFiles(html);
  assert.equal(issuedFiles(html).length, 1);
  const current = new URL(working!, f.origin);
  await verifyFile(f, working!, note!.file.id);
  for (const { carrying, file } of [root!, reply!]) {
    const path = `${f.delivery!.path}/messages/${carrying.id}/attachments/${file.id}`;
    const result = await wire(f, `${path}?version=${carrying.version}&generation=${current.searchParams.get('generation')}`, f.tokens.reader).done;
    assert.equal(result.status, 503);
    assert.doesNotMatch(result.body.toString(), /quoted|附件请求|4194305/);
  }
  assert.deepEqual(f.byteCalls, [note!.file.id]);
  assert.deepEqual(f.writeCalls, []);
});

test('[EV06.replay] E0 / E1.wire K.routes: complete authorized bootstrap versus a clean EOF and generic outer failure', async (t) => {
  const f = await deskLoopback(t, { replay: true });
  const token = f.tokens.empty;
  const path = '/?assistant=unoffered';
  f.changeFault('unavailable');
  const initial = await responseView(await f.get(path, token));
  const context = recoveryWire(initial, 'unavailable', path);
  assert.match(initial.html, /尚未完成读取/u);
  f.changeFault(undefined);
  const ready = await responseView(await f.get(path, token));
  assert.equal(recoveryWire(ready, 'ready', '/?assistant=~none'), context);
  const original = f.rewriteNextPage((request) => request.path === path, (wire) => ({
    ...wire, bytes: wire.bytes.subarray(0, -Buffer.byteLength(homeEnd)),
  }));
  const truncated = await responseView(await f.get(path, token));
  assert.equal(truncated.status, 200);
  assert.deepEqual((await original).bytes, Buffer.from(ready.html));
  assert.equal(truncated.html, ready.html.slice(0, -homeEnd.length));
  assert.match(truncated.html, /id="board-title"/u);
  f.changeFault('unavailable');
  const generic = await responseView(await f.get(f.urls.empty, token));
  const hold = f.pauseSessionLookup(token, 1, true);
  const outer = f.get(path, token);
  try { await entered(hold); } finally { hold.release(); }
  assert.deepEqual(await responseView(await outer), generic);
  nonRecoveryWire(generic);
  const method = await responseView(await f.get(path, token, { method: 'POST' }));
  assert.equal(method.status, 405);
  nonRecoveryWire(method);
});

test('[EV06.replay] E2 K.routes: retained exact-space throttle, rounded remaining delay, republish and decoder fallback', async (t) => {
  const f = await deskLoopback(t, { replay: true });
  const path = '/?space=work%2Fquestions&assistant=unoffered';
  const empty = f.spaces.empty.id;
  const token = f.tokens.empty;
  let delay: number | undefined = 61;
  const fault = () => f.setOperationFault(({ channel, kind }) => {
    if (channel === empty && kind === 'poll') throw new BoardError('rate_limited', 'private upstream throttle', 429,
      delay === undefined ? undefined : { retryAfter: delay });
  });
  f.advanceRead(29.5);
  fault();
  const first = await responseView(await f.get(path, token));
  const context = recoveryWire(first, 'throttled', path, '61');
  f.advanceRead(1000.5);
  f.publishConnect(); // New disclosure publication, same registered Board policy.
  assert.equal(recoveryWire(await responseView(await f.get(path, token)), 'throttled', path, '60'), context);
  assert.deepEqual(f.requests.at(-1)?.operations, []);
  const late = '/?space=work&state=completed';
  assert.equal((await f.get(late, f.tokens.reader)).headers.get('retry-after'), '60');
  const ops = f.requests.at(-1)!.operations;
  assert(ops.some(({ kind, channel }) => kind === 'detail' && channel === f.spaces.shared.id));
  assert(ops.every(({ channel }) => channel !== empty));
  f.advanceRead(59_999);
  assert.equal((await f.get(path, token)).headers.get('retry-after'), '1');
  assert.deepEqual(f.requests.at(-1)?.operations, []);
  f.advanceRead(1);
  f.setOperationFault();
  const newTask = await f.replay!.create('empty', '限流后可见');
  const ready = await responseView(await f.get(path, token));
  assert.equal(recoveryWire(ready, 'ready', '/?space=work%2Fquestions&assistant=~none'), context);
  assert.equal((await f.get('/', token)).status, 200);
  assert((await responseView(await f.get('/', token))).html.includes(newTask.href));
  for (const [value, expected] of [[0, '0'], [undefined, '1'], [-1, '1'], [1.5, '1'], [1_000_000, '1']] as const) {
    delay = value;
    fault();
    recoveryWire(await responseView(await f.get(path, token)), 'throttled', path, expected);
    f.advanceRead(1000);
  }
});

for (const count of [0, 1, 2]) {
  test(`[EV06.replay] E4.auth-ordinal K.routes: ${count} acquisitions recheck the original session at the actual final lookup`, async (t) => {
    const f = await deskLoopback(t, { replay: true });
    const token = count === 2 ? f.tokens.reader : f.tokens.empty;
    if (count === 0) f.removeSpace(f.spaces.empty.id);
    const fixed = await responseView(await f.get('/absent', token));
    const ordinal = count === 2 ? 3 : 2;
    const hold = f.pauseRequestLookup(({ path }) => path === '/', ordinal);
    const request = f.get('/', token);
    await entered(hold);
    const trace = await hold.entered;
    try {
      assert.equal(trace.auth.length, ordinal);
      assert(trace.auth.every((auth) => auth.token === token), 'all checks use the original cookie');
      assert.deepEqual(trace.auth.slice(0, -1).map(({ stores }) => stores), Array.from({ length: ordinal - 1 },
        () => ['primary:before', 'primary:present']));
      assert.deepEqual(trace.auth.at(-1)?.stores, ['primary:before']);
      assert.equal(new Set(trace.polls.map(({ query }) => query?.channel)).size, count);
      await f.auth.revokeSession(token);
    } finally { hold.release(); }
    assert.deepEqual(await responseView(await request), fixed);
    nonRecoveryWire(fixed);
    assert.equal(trace.auth.length, ordinal);
    assert.deepEqual(trace.auth.at(-1)?.stores, [
      'primary:before', 'primary:missing', 'alternate:before', 'alternate:missing', 'wrong-scope:before', 'wrong-scope:missing',
    ]);
    const none = await responseView(await f.get('/', undefined, { headers: { 'x-home-context': 'browser-marker' } }));
    assert.deepEqual(none, fixed);
    assert.deepEqual(f.requests.at(-1)?.auth, []);
    const replacement = await responseView(await f.get('/', f.tokens.otherIssuer));
    recoveryWire(replacement, 'ready', '/');
    assert.deepEqual(f.requests.at(-1)?.auth[0]?.stores, ['primary:before', 'primary:missing', 'alternate:before', 'alternate:present']);
    assert.deepEqual(await responseView(await f.get('/', f.wrongScopeToken)), fixed);
    assert.deepEqual(f.requests.at(-1)?.auth[0]?.stores, [
      'primary:before', 'primary:missing', 'alternate:before', 'alternate:missing', 'wrong-scope:before', 'wrong-scope:present',
    ]);
  });
}

test('[EV06.replay] E4.retry K.routes: genuine different-target retry reauthorizes before any Home acquisition', async (t) => {
  const f = await deskLoopback(t, { replay: true });
  const { first } = f.replay!;
  const path = '/?space=work';
  const control = await responseView(await f.get('/absent'));
  const detailHeld = f.pauseAfterDetail(({ path }) => path === first.href, first.id);
  const homeInitial = f.pauseRequestLookup((request) => request.path === path, 1);
  const detail = f.get(first.href, f.tokens.reviewer);
  let home: Promise<Response> | undefined;
  let afterRetry: { release: () => void } | undefined;
  try {
    await entered(detailHeld);
    const firstTrace = await detailHeld.entered;
    assert(firstTrace.operations.some(({ kind, rootId }) => kind === 'detail' && rootId === first.id));
    home = f.get(path, f.tokens.reader);
    await entered(homeInitial);
    const final = f.pauseRequestLookup((request) => request.path === path, 2);
    afterRetry = final;
    homeInitial.release();
    await turn();
    const homeTrace = await homeInitial.entered;
    assert.equal(homeTrace.auth.length, 1);
    assert.deepEqual(homeTrace.operations, []);
    detailHeld.release();
    assert.equal((await responseView(await detail)).status, 200);
    await entered(final);
    assert.equal((await final.entered).id, homeTrace.id);
    assert(homeTrace.auth.every(({ token }) => token === f.tokens.reader), 'retry rechecks the original Home cookie');
    await f.auth.revokeSession(f.tokens.reader);
    final.release();
    assert.deepEqual(await responseView(await home), control);
    assert.equal(homeTrace.auth.length, 2);
    assert.deepEqual(homeTrace.operations, []);
  } finally {
    detailHeld.release();
    homeInitial.release();
    afterRetry?.release();
    await Promise.allSettled([detail, home]);
    await f.joinPages();
  }
});

test('[EV06.replay] R3 / E3 K.routes: post-detail crossing and genuine lag veto selection; R4 rebuild starts cold on the same source', async (t) => {
  const f = await deskLoopback(t, { replay: true });
  const { first, removed } = f.replay!;
  const token = f.tokens.otherIssuer; // One space: each HTTP read has exactly one reconciler invocation.
  const channel = f.spaces.shared.id;
  const read = async () => responseView(await f.get('/', token));
  const warm = recoveryWire(await read(), 'ready', '/');
  const oldSummaries = await f.sdk.threads({ channel });
  const crossed = f.pauseAfterDetail(({ path }) => path === '/', first.id);
  const crossing = read();
  await entered(crossed);
  const trace = await crossed.entered;
  try {
    assert.equal(trace.polls.length, 1);
    assert.notEqual(trace.polls[0]?.query?.after, '0');
    await f.sdk.edit(first.id, '越过关闭扫描的新标题');
    await f.sdk.delete(removed.id);
  } finally { crossed.release(); }
  assert.equal(recoveryWire(await crossing, 'stale', '/'), warm);
  assert(trace.polls.length <= 3);
  assert(Number(trace.polls[1]?.cursor) > Number(trace.polls[0]?.cursor));
  for (const { query } of trace.polls) assert.deepEqual(query, { channel, after: query?.after, all: true, wait: 0 });
  f.setSummaryReader(() => Promise.resolve(oldSummaries));
  recoveryWire(await read(), 'stale', '/');
  assert.deepEqual(f.requests.at(-1)?.operations.map(({ kind }) => kind), ['poll', 'summaries']);
  await f.joinPages();
  f.rebuildReader();
  const cold = recoveryWire(await read(), 'stale', '/');
  assert.notEqual(cold, warm);
  assert.equal(f.requests.at(-1)?.polls[0]?.query?.after, '0');
  assert(!f.requests.at(-1)?.operations.some(({ kind }) => kind === 'tasks'));
  f.setSummaryReader((query) => f.sdk.threads(query));
  const current = await read();
  assert.equal(recoveryWire(current, 'ready', '/'), cold);
  assert.deepEqual(resultLinks(current.html), [first.href]);
  assert.match(current.html, /越过关闭扫描的新标题/u);
  assert.doesNotMatch(current.html, /重读：待删除标题|重读：不公开哨兵/u);
  const detail = await responseView(await f.get(first.href, token));
  assert.match(detail.html, /重读：原有历史/u);
  nonRecoveryWire(detail);
});

test('[EV06.replay] E4.denial-wire / E6.non-Home K.routes: fixed byte digest and wire restrictions', async (t) => {
  const f = await deskLoopback(t, { connect: true, agents: true, delivery: true });
  const { tokens, urls } = f;
  const missing = await responseView(await f.get('/absent'));
  assert.deepEqual(await responseView(await f.get('/')), missing);
  const home = await responseView(await f.get('/', tokens.reader));
  recoveryWire(home, 'ready', '/');
  const expected = createHash('sha256').update(missing.html, 'utf8').digest('hex');
  assert(home.html.includes(`data-denial="${expected}"`));
  for (const path of [urls.shared, urls.active, urls.finished, urls.setup, urls.connections, urls.sharing,
    `${urls.shared}/assistants`, `${urls.active}/attachments/unknown`, '/absent']) {
    nonRecoveryWire(await responseView(await f.get(path, tokens.reader)));
  }
  const wire = f.rewriteNextPage(({ path }) => path === '/', (page) =>
    ({ ...page, bytes: Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), page.bytes]) }));
  const bom = await f.get('/');
  assert.equal(bom.status, 404);
  const bytes = Buffer.from(await bom.arrayBuffer());
  assert.equal(new TextDecoder().decode(bytes), missing.html);
  assert.notEqual(createHash('sha256').update(bytes).digest('hex'), expected);
  assert.deepEqual((await wire).bytes, Buffer.from(missing.html));
});

test('[EV06.replay] E1.late-server K.routes: aborted request does not settle its held real SDK acquisition', { timeout: 10_000 }, async (t) => {
  const f = await deskLoopback(t, {
    replay: true,
    observePageTransport: ({ method, path }) => method === 'GET' && path === '/',
  });
  const token = f.tokens.otherIssuer;
  const { first } = f.replay!;
  const ready = await responseView(await f.get('/', token));
  recoveryWire(ready, 'ready', '/');
  const held = f.pauseAfterDetail(({ path }) => path === '/', first.id);
  const abort = new AbortController();
  const pending = assert.rejects(f.get('/', token, { signal: abort.signal }), { name: 'AbortError' });
  try {
    await entered(held);
    const trace = await held.entered;
    assert.equal(trace.auth.length, 1);
    assert(trace.operations.some(({ kind, rootId }) => kind === 'detail' && rootId === first.id));
    const opening = trace.polls[0]!;
    assert.deepEqual(opening.query, { channel: f.spaces.shared.id, after: opening.cursor, all: true, wait: 0 });
    assert(trace.whenClosed);
    abort.abort();
    await pending;
    await Promise.race([trace.whenClosed,
      once(AbortSignal.timeout(3000), 'abort').then(() => assert.fail('aborted Home response did not close'))]);
    assert.equal(trace.status, undefined);
    assert.equal(trace.polls.length, 1);
    held.release();
    await f.joinPages();
    assert.equal(trace.status, undefined);
    assert.equal(trace.headersAttempted, false);
    assert.equal(trace.forwarding, undefined);
    const stores = ['primary:before', 'primary:missing', 'alternate:before', 'alternate:present'];
    assert.deepEqual(trace.auth.map(({ token }) => token), [token, token]);
    assert.deepEqual(trace.auth.map(({ stores }) => stores), [stores, stores]);
    assert.deepEqual(trace.polls, [opening, opening]);
    assert.deepEqual(await responseView(await f.get('/', token)), ready);
  } finally { held.release(); await f.joinPages(); }
});

for (const reason of ['expired session', 'roster', 'publication', 'source rights'] as const) {
  test(`[EV06.replay] E4 K.routes: ${reason} wins during the final lookup of a two-acquisition Home`, async (t) => {
    const f = await deskLoopback(t, { replay: true });
    const token = f.tokens.reader;
    const fixed = await responseView(await f.get('/absent'));
    const hold = f.pauseRequestLookup(({ path }) => path === '/', 3);
    const request = f.get('/', token);
    try {
      await entered(hold);
      const trace = await hold.entered;
      assert(trace.auth.every((check) => check.token === token), 'final lookup still uses the original cookie');
      assert.deepEqual(trace.auth.map(({ stores }) => stores), [
        ['primary:before', 'primary:present'], ['primary:before', 'primary:present'], ['primary:before'],
      ]);
      switch (reason) {
        case 'expired session': f.expireSessions(); break;
        case 'roster': f.removeReaderMembership(); break;
        case 'publication': f.revokeReaderAudience(f.spaces.shared.id); break;
        case 'source rights': f.revokeSourceRead(f.spaces.shared.id); break;
      }
      hold.release();
      assert.deepEqual(await responseView(await request), fixed);
      assert.equal(trace.auth.length, 3);
      nonRecoveryWire(fixed);
    } finally { hold.release(); await Promise.allSettled([request]); await f.joinPages(); }
  });
}

async function replyWire(response: Response, expected: string, submissionId?: string) {
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(response.headers.get('content-encoding'), null);
  const raw = await response.text();
  assert.equal(Number(response.headers.get('content-length')), Buffer.byteLength(raw));
  assert(raw.endsWith(',"complete":"desk-command:v1"}\n'));
  const decoded = JSON.parse(raw) as { result: { kind: string; id?: string }; submissionId: string | null };
  assert.equal(decoded.result.kind, expected);
  if (submissionId) assert.equal(decoded.submissionId, submissionId);
  return decoded;
}

async function assertCommandWire(response: Response, status: number, fields: object,
  { bytes, unreadFrame = false }: { bytes?: Buffer; unreadFrame?: boolean } = {}) {
  const expected = Buffer.from(JSON.stringify({ ...fields, complete: 'desk-command:v1' }) + '\n');
  const headers = new Headers(response.headers);
  headers.delete('date');
  assert.deepEqual({
    status: response.status, headers: [...headers], bytes: bytes ?? Buffer.from(await response.arrayBuffer()),
  }, {
    status, headers: [...new Headers({
      'cache-control': 'private, no-store',
      connection: unreadFrame ? 'close' : 'keep-alive',
      'content-length': String(expected.length),
      'content-security-policy': "sandbox; default-src 'none'; form-action 'none'",
      'content-type': 'application/json; charset=utf-8',
      ...(!unreadFrame && { 'keep-alive': 'timeout=5' }),
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    })], bytes: expected,
  });
}

type CommandIngress = { path: string; command?: { phase: CommandPhase['phase']; flight: string; submissionId?: string | undefined } };

async function createWire(response: Response, kind: string, trace: CommandIngress, path: string, context: string) {
  const ingress = trace.command;
  assert(ingress);
  assert.equal(trace.path, path);
  const spaceId = decodeURIComponent(/^\/spaces\/([^/]+)\/requests$/u.exec(path)![1]!);
  const bytes = Buffer.from(await response.arrayBuffer());
  const json = JSON.parse(bytes.toString()) as { submissionId: string | null; result: { id?: string } };
  if (kind === 'prepared') assert.match(json.submissionId!, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u);
  const id = kind === 'confirmed' ? json.result.id : undefined;
  if (kind === 'confirmed') {
    assert.equal(typeof id, 'string');
    assert.match(id!, /^[1-9]\d{0,15}$/u);
    assert(Number.isSafeInteger(Number(id)));
  }
  await assertCommandWire(response, 200, {
    version: 1, path, operation: 'create', spaceId, rootId: null, phase: ingress.phase, flight: ingress.flight, context,
    submissionId: kind === 'prepared' ? json.submissionId : ingress.submissionId ?? null,
    result: id ? { kind, id } : { kind },
  }, { bytes });
  return { submissionId: json.submissionId, id };
}

test('D20 K.routes: current reply form, exact transport, route-first binding and no post-entry send as check', async (t) => {
  const f = await deskLoopback(t, { commands: 'local-compose', connect: true });
  const { root, other, restricted, denied } = f.commands!;
  const token = f.tokens.reviewer;
  const intent = { text: '  边界🙂\n第二行  ', noSync: false };
  const prepare = { phase: 'prepare', intent } as const;
  const first = await responseView(await f.get(root.path, token));
  checkRenderedScripts(first.html, 2);
  assert.deepEqual(await responseView(await f.get(`${root.path}?`, token)), first);
  assert.match(first.html, /<title>请求详情 · Board Desk<\/title>[\s\S]*id="protected-surface"[\s\S]*id="desk-reply"[^>]*hidden inert/u);
  assert.doesNotMatch(first.html, /desk-home-complete-v1|id="home-surface"|class="agent-tech"| download=/u);
  assert.match(new Headers(first.headers).get('content-security-policy')!, /connect-src 'self'.*form-action 'none'/u);
  for (const path of [f.urls.shared, f.urls.setup, denied.path, `${root.path}/replies`]) {
    const read = await responseView(await f.get(path, token));
    nonRecoveryWire(read);
    assert.doesNotMatch(read.html, /desk-reply|data-csrf/u);
  }
  assert.doesNotMatch(await (await f.get('/', token)).text(), /id="desk-(?:reply|create)"|data-csrf=|<script data-desk-command/u);
  const grant = await f.replyGrant(root.path, token);
  const createCsrf = await f.auth.csrfToken(token, 'create');
  assert(createCsrf);
  const forbidden = await responseView(await f.postReply(root.path, token, { ...grant, csrf: createCsrf }, prepare));
  assert.equal(forbidden.status, 404);
  for (const init of [
    { headers: new Headers({ origin: 'https://other.invalid' }) },
    { headers: new Headers({ 'x-desk-csrf': '' }) },
    { headers: new Headers({ 'content-type': 'text/plain' }) },
    { body: Buffer.from([0xff]) },
    { body: ' '.repeat(128 * 1024 + 1) },
    { body: JSON.stringify({ version: 1, context: grant.context, flight: 'a'.repeat(32), ...intent, phase: 'prepare',
      rootId: root.id }) },
  ]) {
    assert.deepEqual(await responseView(await f.postReply(root.path, token, grant, prepare, init)), forbidden);
    assert.deepEqual(f.requests.at(-1)?.operations, []);
  }
  const { submissionId } = await replyWire(await f.postReply(root.path, token, grant, prepare), 'prepared');
  assert(submissionId);
  const check = { phase: 'reconcile', submissionId } as const;
  const send = { phase: 'send', intent, submissionId } as const;
  for (const sibling of [other, restricted]) {
    const siblingGrant = await f.replyGrant(sibling.path, token);
    for (const phase of [check, { ...send, intent: { ...intent, text: 'changed' } }]) {
      assert.deepEqual(await responseView(await f.postReply(sibling.path, token, siblingGrant, phase)), forbidden);
      assert.deepEqual(f.requests.at(-1)?.operations, []);
      assert.equal(f.requests.at(-1)?.commandOps, undefined);
    }
  }
  const otherIssuer = f.tokens.otherIssuer;
  const otherGrant = await f.replyGrant(root.path, otherIssuer);
  assert.deepEqual(await responseView(await f.postReply(root.path, otherIssuer, otherGrant, check)), forbidden);
  assert.deepEqual(f.requests.at(-1)?.operations, []);
  await replyWire(await f.postReply(root.path, token, grant, check), 'idle-dispatchable', submissionId);
  assert.equal(f.requests.at(-1)?.commandOps, undefined);
  await replyWire(await f.postReply(root.path, token, grant, send), 'confirmed', submissionId);
  await replyWire(await f.postReply(root.path, token, grant, send), 'unsettled', submissionId);
  assert.equal(f.requests.at(-1)?.commandOps, undefined);
  const confirmed = await replyWire(await f.postReply(root.path, token, grant, check), 'confirmed', submissionId);
  assert.deepEqual(f.requests.at(-1)?.commandOps?.map(({ kind }) => kind), ['me', 'posted', 'receipt', 'receipt']);
  const receipt = await f.sdk.posted(submissionId);
  assert.deepEqual([confirmed.result.id, receipt.text, receipt.noSync, receipt.re], [receipt.id, intent.text, intent.noSync, root.id]);
  assert.deepEqual(f.writeCalls, ['post']);
  f.revokeReply(f.spaces.shared.id);
  const downgraded = await responseView(await f.get(root.path, token));
  assert.equal(downgraded.status, 200);
  nonRecoveryWire(downgraded);
  assert.doesNotMatch(downgraded.html, /desk-reply|data-csrf/u);
  assert.deepEqual(await responseView(await f.postReply(root.path, token, grant, check)), forbidden);
});

test('B7 K.routes: reply UTF-16 boundary', async (t) => {
  const f = await deskLoopback(t, { commands: 'local-compose' });
  const { other: root } = f.commands!;
  const token = f.tokens.reader;
  const grant = await f.replyGrant(root.path, token);
  const intent = { text: '🙂'.repeat(5000), noSync: true };
  const prepare = { phase: 'prepare', intent } as const;
  const tooLong = { ...prepare, intent: { ...intent, text: intent.text + 'x' } };
  const invalid = await replyWire(await f.postReply(root.path, token, grant, tooLong), 'invalid');
  assert.equal(invalid.submissionId, null);
  assert.equal(f.requests.at(-1)?.commandOps, undefined);
  const unadmitted = f.tokens.empty;
  const csrf = await f.auth.csrfToken(unadmitted, 'reply');
  assert(csrf);
  await assertCommandWire(await f.postReply(root.path, unadmitted, { ...grant, csrf }, prepare), 404, { kind: 'denied' });
  assert.equal(f.requests.at(-1)?.commandOps, undefined);
  assert.deepEqual(f.writeCalls, []);
  assert.deepEqual((await f.sdk.thread(root.id, { after: root.id })).replies, []);

  const { submissionId } = await replyWire(await f.postReply(root.path, token, grant, prepare), 'prepared');
  assert(submissionId);
  const confirmed = await replyWire(await f.postReply(root.path, token, grant,
    { phase: 'send', submissionId, intent }), 'confirmed', submissionId);
  const posted = await f.sdk.posted(submissionId);
  assert.equal(confirmed.result.id, posted.id);
  const { replies } = await f.sdk.thread(root.id, { after: root.id });
  assert.deepEqual(replies.map(({ id, re, channel, text, noSync }) => [id, re, channel, text, noSync]),
    [[posted.id, root.id, f.spaces.shared.id, intent.text, intent.noSync]]);
  assert.deepEqual(f.writeCalls, ['post']);
});

test('D20 K.routes: original-cookie final lookup fences rotation, disclosure republish and superseded attempt revision', async (t) => {
  const f = await deskLoopback(t, { commands: 'local-compose' });
  const { root, other } = f.commands!;
  const token = f.tokens.reader;
  const grant = await f.replyGrant(root.path, token);
  const intent = { text: 'original attempt', noSync: true };
  const prepare = { phase: 'prepare', intent } as const;
  const { submissionId } = await replyWire(await f.postReply(root.path, token, grant, prepare), 'prepared');
  assert(submissionId);
  const check = { phase: 'reconcile', submissionId } as const;
  const send = { phase: 'send', intent, submissionId } as const;
  const onCheck = ({ path, command }: typeof f.requests[number]) => path === `${root.path}/replies` && command?.phase === 'reconcile';
  await replyWire(await f.postReply(root.path, token, grant, check), 'idle-dispatchable');
  const ordinal = f.requests.at(-1)!.auth.length;
  const held = f.pauseRequestLookup(onCheck, ordinal);
  const old = f.postReply(root.path, token, grant, check);
  try {
    const trace = await held.entered;
    assert.deepEqual(trace.auth.at(-1), { operation: 'mutation', action: 'reply', token, stores: ['primary:before'] });
    await f.replyGrant(other.path);
    f.publishConnect();
    assert.deepEqual(await f.replyGrant(root.path, token), grant, 'disclosure-only republish keeps form correlation');
    held.release();
    assert.equal((await old).status, 404);
  } finally { held.release(); await old; }
  const rotation = f.pauseRequestLookup(onCheck, ordinal);
  const rotating = f.postReply(root.path, token, grant, check);
  let nextToken: string;
  try {
    await rotation.entered;
    const rotated = await f.auth.rotateSession(token);
    assert(rotated);
    nextToken = rotated.token;
    rotation.release();
    assert.equal((await rotating).status, 404);
  } finally { rotation.release(); await rotating; }
  const fresh = await f.replyGrant(root.path, nextToken);
  assert.notDeepEqual(fresh, grant);
  await replyWire(await f.postReply(root.path, nextToken, fresh, check), 'idle-dispatchable', submissionId);
  const supersede = f.pauseRequestLookup(onCheck, ordinal);
  const obsolete = f.postReply(root.path, nextToken, fresh, check);
  try {
    await supersede.entered;
    await replyWire(await f.postReply(root.path, nextToken, fresh, send), 'confirmed', submissionId);
    supersede.release();
    const wire = await responseView(await obsolete);
    assert.equal(wire.status, 503);
    assert.doesNotMatch(wire.html, /submissionId|dispatchable|confirmed|original attempt/u);
  } finally { supersede.release(); await obsolete; }
  await replyWire(await f.postReply(root.path, nextToken, fresh, check), 'confirmed', submissionId);
  assert.deepEqual(f.writeCalls, ['post']);
});

test('D20 K.routes: delayed first send and explicit same-ID send contend; the loser never checks receipts', async (t) => {
  const f = await deskLoopback(t, { commands: 'local-compose' });
  const { other } = f.commands!;
  const token = f.tokens.reader;
  const grant = await f.replyGrant(other.path);
  const intent = { text: 'one original send', noSync: true };
  const { submissionId } = await replyWire(await f.postReply(other.path, token, grant, { phase: 'prepare', intent }), 'prepared');
  assert(submissionId);
  const send = { phase: 'send', submissionId, intent } as const;
  const check = { phase: 'reconcile', submissionId } as const;
  const ingress = f.pauseIngress(({ path, method }) => path === `${other.path}/replies` && method === 'POST');
  const late = f.postReply(other.path, token, grant, send);
  const held = f.pauseCommand('reply', ({ command }) => command?.phase === 'send');
  let explicit: Promise<Response> | undefined;
  try {
    const delayed = await ingress.entered;
    assert.equal(delayed.command, undefined, 'original POST has not been admitted');
    await replyWire(await f.postReply(other.path, token, grant, check), 'idle-dispatchable', submissionId);
    assert.deepEqual(f.writeCalls, []);
    assert.equal(f.requests.at(-1)?.commandOps, undefined);
    explicit = f.postReply(other.path, token, grant, send);
    await held.entered;
    ingress.release();
    await replyWire(await late, 'busy', submissionId);
    assert.equal(delayed.commandOps, undefined);
    await replyWire(await f.postReply(other.path, token, grant, check), 'busy', submissionId);
    assert.equal(f.requests.at(-1)?.commandOps, undefined);
    held.release();
    // The concurrent visibility read can supersede the winner's opening observation.
    const response = await explicit;
    assert([200, 503].includes(response.status));
    await replyWire(await f.postReply(other.path, token, grant, check), 'confirmed', submissionId);
    assert.deepEqual(f.writeCalls, ['post']);
  } finally {
    ingress.release();
    held.release();
    await Promise.allSettled([late, explicit]);
    await f.joinCommands();
  }
});

test('D20 K.routes: actual final GET, prepare and send store lookups fence command output', async (t) => {
  const f = await deskLoopback(t, { commands: 'local-compose' });
  const { other } = f.commands!;
  let token = f.tokens.reader;
  const phasePath = `${other.path}/replies`;
  const intent = { text: 'after the last store lookup', noSync: true };
  const phase = { phase: 'prepare', intent } as const;
  const generic = await responseView(await f.get('/absent', token));
  const lookup = await f.replyGrant(other.path);
  const formAuth = f.requests.at(-1)!.auth;
  assert.deepEqual(formAuth.slice(-2).map(({ operation, action }) => [operation, action]),
    [['csrf', 'reply'], ['mutation', 'reply']]);
  const getGate = f.pauseRequestLookup(({ path, method }) => path === other.path && method === 'GET', formAuth.length);
  const revokedGet = f.get(other.path, token);
  try {
    assert.deepEqual((await getGate.entered).auth.at(-1)?.stores, ['primary:before']);
    const rotated = await f.auth.rotateSession(token);
    assert(rotated);
    token = rotated.token;
    getGate.release();
    assert.deepEqual(await responseView(await revokedGet), generic);
  } finally { getGate.release(); await revokedGet; }

  let grant = await f.replyGrant(other.path, token);
  assert.notDeepEqual(grant, lookup);
  await replyWire(await f.postReply(other.path, token, grant, phase), 'prepared');
  const prepareOrdinal = f.requests.at(-1)!.auth.length;
  const prepareGate = f.pauseRequestLookup(({ path, command }) => path === phasePath && command?.phase === 'prepare', prepareOrdinal);
  const revokedPrepare = f.postReply(other.path, token, grant, phase);
  try {
    assert.deepEqual((await prepareGate.entered).auth.at(-1)?.stores, ['primary:before']);
    const rotated = await f.auth.rotateSession(token);
    assert(rotated);
    token = rotated.token;
    prepareGate.release();
    const denied = await responseView(await revokedPrepare);
    assert.equal(denied.status, 404);
    assert.doesNotMatch(denied.html, /submissionId|prepared/u);
  } finally { prepareGate.release(); await revokedPrepare; }
  assert.deepEqual(f.writeCalls, []);

  grant = await f.replyGrant(other.path, token);
  const first = await replyWire(await f.postReply(other.path, token, grant, phase), 'prepared');
  assert(first.submissionId);
  await replyWire(await f.postReply(other.path, token, grant,
    { phase: 'send', submissionId: first.submissionId, intent }), 'confirmed');
  const sendOrdinal = f.requests.at(-1)!.auth.length;
  const second = await replyWire(await f.postReply(other.path, token, grant, phase), 'prepared');
  assert(second.submissionId);
  const sendGate = f.pauseRequestLookup(({ path, command }) => path === phasePath && command?.phase === 'send', sendOrdinal);
  const revokedSend = f.postReply(other.path, token, grant, { phase: 'send', submissionId: second.submissionId, intent });
  try {
    const trace = await sendGate.entered;
    assert.deepEqual(trace.auth.at(-1)?.stores, ['primary:before']);
    assert.deepEqual(trace.commandOps?.map(({ kind }) => kind), ['target', 'me', 'reply', 'posted', 'receipt']);
    assert.equal((await f.sdk.posted(second.submissionId)).text, intent.text);
    const rotated = await f.auth.rotateSession(token);
    assert(rotated);
    token = rotated.token;
    sendGate.release();
    const denied = await responseView(await revokedSend);
    assert.equal(denied.status, 404);
    assert.doesNotMatch(denied.html, /submissionId|confirmed/u);
  } finally { sendGate.release(); await revokedSend; }
  grant = await f.replyGrant(other.path, token);
  await replyWire(await f.postReply(other.path, token, grant,
    { phase: 'reconcile', submissionId: second.submissionId }), 'confirmed', second.submissionId);
  assert.deepEqual(f.writeCalls, ['post', 'post']);
  t.diagnostic(`actual final primary-store ordinals: GET=${formAuth.length}; prepare=${prepareOrdinal}; send=${sendOrdinal}`);
});

test('D20 K.routes: a newer exact target read controls the send wire, not its older opening projection', async (t) => {
  const f = await deskLoopback(t, { commands: 'local-compose' });
  const { other } = f.commands!;
  const token = f.tokens.reader;
  const grant = await f.replyGrant(other.path);
  const intent = { text: 'private original intent', noSync: true };
  const prepare = { phase: 'prepare', intent } as const;
  const post = (input: Parameters<typeof f.postReply>[3]) => f.postReply(other.path, token, grant, input);
  const fixed = await responseView(await f.postReply(other.path, token, { ...grant, csrf: 'invalid' }, prepare));
  assert.equal(fixed.status, 404);
  assert.deepEqual(JSON.parse(fixed.html), { kind: 'denied', complete: 'desk-command:v1' });
  for (const mode of ['rejected', 'missing', 'live', 'deleted'] as const) {
    const { submissionId } = await replyWire(await post(prepare), 'prepared');
    assert(submissionId);
    const hold = f.pauseCommand('target', ({ path, command }) => path === `${other.path}/replies` &&
      command?.submissionId === submissionId, 'before');
    const pending = post({ phase: 'send', submissionId, intent });
    try {
      await entered(hold);
      const trace = await hold.entered;
      assert(trace.operations.some(({ kind, rootId }) => kind === 'detail' && rootId === other.id));
      assert.deepEqual(trace.commandOps, [{ kind: 'target', id: other.id, after: undefined, limit: 1 }]);
      const opening = trace.operations.slice();
      const requests = f.requests.length;
      if (mode === 'deleted') {
        await f.sdk.delete(other.id);
        assert.equal((await f.sdk.thread(other.id, { limit: 1 })).message.deleted, true);
      }
      const offset = f.writeCalls.length;
      if (mode === 'rejected' || mode === 'missing') f.changeCommandFault(({ kind }, request) => {
        if (kind !== 'target' || request !== trace) return;
        throw mode === 'missing' ? new BoardError('message_not_found', 'private exact target', 404, { origin: 'board' })
          : new Error('target read lost');
      });
      hold.release();
      const response = await pending;
      if (mode === 'live') {
        await replyWire(response, 'confirmed', submissionId);
        assert.deepEqual(f.writeCalls.slice(offset), ['post']);
      } else {
        const wire = await responseView(response);
        if (mode !== 'rejected') assert.deepEqual(wire, fixed);
        else {
          assert.equal(wire.status, 503);
          assert.deepEqual(JSON.parse(wire.html), { kind: 'unavailable', complete: 'desk-command:v1' });
        }
        assert.deepEqual(trace.commandOps?.map(({ kind }) => kind), ['target']);
        assert.deepEqual(f.writeCalls.slice(offset), []);
        await assert.rejects(f.sdk.posted(submissionId), (error) =>
          error instanceof BoardError && error.code === 'post_not_found');
        assert.equal(f.requests.length, requests);
        assert.deepEqual(trace.operations, mode === 'deleted'
          ? [...opening, { kind: 'detail', rootId: other.id, channel: f.spaces.shared.id, cursor: undefined }] : opening);
      }
      assert.equal(trace.auth.at(-1)?.action, 'reply');
    } finally { hold.release(); await pending; f.changeCommandFault(); }
  }
});

test('D20 K.routes: real root deletion at the held receipt page denies the wire, not the original effect', async (t) => {
  const f = await deskLoopback(t, { commands: 'local-compose' });
  const { other } = f.commands!;
  const token = f.tokens.reader;
  const grant = await f.replyGrant(other.path, token);
  const intent = { text: 'one effect before root deletion', noSync: true };
  const prepare = { phase: 'prepare', intent } as const;
  const post = (input: Parameters<typeof f.postReply>[3]) => f.postReply(other.path, token, grant, input);
  const fixed = await responseView(await f.postReply(other.path, token, { ...grant, csrf: 'invalid' }, prepare));
  assert.equal(fixed.status, 404);
  assert.deepEqual(JSON.parse(fixed.html), { kind: 'denied', complete: 'desk-command:v1' });
  const { submissionId } = await replyWire(await post(prepare), 'prepared');
  assert(submissionId);
  const hold = f.pauseCommand('receipt', ({ path, command }) => path === `${other.path}/replies` &&
    command?.phase === 'send' && command.submissionId === submissionId, 'before');
  const pending = post({ phase: 'send', submissionId, intent });
  try {
    await entered(hold);
    const trace = await hold.entered;
    const ops = [
      { kind: 'target', id: other.id, after: undefined, limit: 1 }, { kind: 'me' },
      { kind: 'reply', id: other.id }, { kind: 'posted', id: submissionId },
      { kind: 'receipt', id: other.id, after: other.id, limit: 32 },
    ];
    assert.deepEqual(trace.commandOps, ops);
    const opening = trace.operations.slice();
    assert(opening.some(({ kind, rootId }) => kind === 'detail' && rootId === other.id));
    const requests = f.requests.length;
    const calls = f.calls.length;
    const landed = await f.sdk.posted(submissionId);
    const page = await f.sdk.thread(other.id, { after: other.id, limit: 32 });
    assert.equal(page.message.deleted, false);
    assert.deepEqual(page.replies.filter(({ text }) => text === intent.text).map(({ id }) => id), [landed.id]);
    assert.deepEqual(f.writeCalls, ['post']);
    await f.sdk.delete(other.id);
    let tombstones = 0;
    f.setDetailResult((detail, id, after) => {
      assert.equal(id, other.id);
      assert.equal(after, other.id);
      assert.equal(detail.message.id, other.id);
      assert.equal(detail.message.deleted, true);
      tombstones++;
      return detail;
    });
    hold.release();
    assert.deepEqual(await responseView(await pending), fixed);
    assert.equal(tombstones, 1);
    assert.deepEqual(f.writeCalls, ['post', 'delete']);
    assert.deepEqual(trace.commandOps, ops);
    assert.equal(f.requests.length, requests);
    assert.equal(f.calls.length, calls);
    assert.deepEqual(trace.operations, [...opening, { kind: 'detail', rootId: other.id, channel: landed.channel, cursor: other.id }]);
    assert.equal(trace.auth.at(-1)?.action, 'reply');
  } finally {
    hold.release();
    await pending;
    f.setDetailResult();
    await f.joinCommands();
  }
});

test('D20 K.routes: eligible detail with mismatched registration source is unavailable, not read-only', async (t) => {
  const f = await deskLoopback(t, { commands: 'local-compose' });
  const { other } = f.commands!;
  const token = f.tokens.reader;
  await f.replyGrant(other.path, token);
  const publication = f.currentPublication();
  f.mismatchReplySource();
  const unavailable = await responseView(await f.get(other.path, token));
  assert.equal(unavailable.status, 503);
  nonRecoveryWire(unavailable);
  assert.doesNotMatch(unavailable.html, /desk-reply|data-csrf|同空间另一请求/u);
  assert.equal(f.currentPublication(), publication);
  assert(f.requests.at(-1)?.auth.every((lookup) => lookup.token === token && lookup.operation === undefined));
  f.revokeReply(f.spaces.shared.id);
  const readOnly = await responseView(await f.get(other.path, token));
  assert.equal(readOnly.status, 200);
  nonRecoveryWire(readOnly);
  assert.match(readOnly.html, /同空间另一请求/u);
});

test('D20 K.routes: a minted reply token cannot admit a superseded detail projection', async (t) => {
  const f = await deskLoopback(t, { commands: 'local-compose' });
  const { other } = f.commands!;
  const token = f.tokens.reader;
  const grant = await f.replyGrant(other.path);
  const ordinal = f.requests.at(-1)!.auth.length;
  const hold = f.pauseRequestLookup(({ path, method }) => path === other.path && method === 'GET', ordinal);
  const old = f.get(other.path, token);
  try {
    await entered(hold);
    const trace = await hold.entered;
    assert.deepEqual(trace.auth.slice(-2).map(({ operation, action, stores }) => [operation, action, stores]), [
      ['csrf', 'reply', ['primary:before', 'primary:present']], ['mutation', 'reply', ['primary:before']],
    ]);
    await f.sdk.edit(other.id, '新投影：同一路由');
    const fresh = await responseView(await f.get(other.path, token));
    assert.equal(fresh.status, 200);
    assert.match(fresh.html, /新投影：同一路由/u);
    assert.match(fresh.html, new RegExp(`data-context="${grant.context}"`, 'u'));
    hold.release();
    const stale = await responseView(await old);
    assert.equal(stale.status, 503);
    nonRecoveryWire(stale);
    assert.doesNotMatch(stale.html, /desk-reply|data-csrf|同空间另一请求|新投影/u);
  } finally { hold.release(); await old; }
});

for (const work of ['rejected prepare', 'rejected send', 'rejected receipt', 'unavailable visibility', 'throttled visibility'] as const) {
  test(`D20 K.routes: same-publication loss beats ${work} at the actual final original-cookie lookup`, async (t) => {
    const f = await deskLoopback(t, { commands: 'local-compose' });
    const { other, restricted } = f.commands!;
    const token = f.tokens.reader;
    const grant = await f.replyGrant(other.path, token);
    const intent = { text: 'no private fallback', noSync: false };
    const prepare = { phase: 'prepare', intent } as const;
    const post = (input: Parameters<typeof f.postReply>[3]) => f.postReply(other.path, token, grant, input);
    const fixed = await responseView(await f.postReply(other.path, token, { ...grant, csrf: 'invalid' }, prepare));
    assert.equal(fixed.status, 404);
    let phase: Parameters<typeof f.postReply>[3] = prepare;
    if (work === 'rejected receipt' || work === 'rejected send') {
      const { submissionId } = await replyWire(await post(prepare), 'prepared');
      assert(submissionId);
      const send = { phase: 'send', submissionId, intent } as const;
      if (work === 'rejected receipt') {
        await replyWire(await post(send), 'confirmed', submissionId);
        await f.replyGrant(other.path, token); // Consume the real write's feed advance before sampling ordinals.
        phase = { phase: 'reconcile', submissionId };
      } else phase = send;
    }
    const fault = work === 'rejected prepare' ? 'me' : work === 'rejected receipt' ? 'posted' :
      work === 'rejected send' ? 'reply' : undefined;
    const rejected = new Set<number>();
    if (fault) f.changeCommandFault(({ kind }, trace) => {
      if (kind === fault) { rejected.add(trace.id); throw new Error('private command result lost'); }
    });
    if (work === 'unavailable visibility') f.changeFault('unavailable');
    let control: RecoveryWire;
    if (work === 'throttled visibility') {
      const reviewer = f.tokens.reviewer;
      const otherSpaceGrant = await f.replyGrant(restricted.path, reviewer);
      f.setOperationFault(({ kind }, trace) => {
        if (kind === 'poll' && trace?.command)
          throw new BoardError('rate_limited', 'private throttle', 429, { retryAfter: 5 });
      });
      // A separate space proves real qualified throttling without warming the raced reader's throttle cache.
      control = await responseView(await f.postReply(restricted.path, reviewer, otherSpaceGrant, phase));
    } else control = await responseView(await post(phase));
    if (work === 'rejected receipt' || work === 'rejected send') {
      assert.equal(control.status, 200);
      assert.equal(JSON.parse(control.html).result.kind, 'unsettled');
    } else assert.equal(control.status, work === 'throttled visibility' ? 429 : 503);
    const ordinal = f.requests.at(-1)!.auth.length;
    if (work === 'rejected send') {
      const { submissionId } = await replyWire(await post(prepare), 'prepared');
      assert(submissionId);
      phase = { phase: 'send', submissionId, intent };
    }
    const publication = f.currentPublication();
    const hold = f.pauseRequestLookup(({ path, command }) => path === `${other.path}/replies` &&
      command?.phase === phase.phase, ordinal, true);
    const pending = post(phase);
    try {
      await entered(hold);
      const trace = await hold.entered;
      assert.deepEqual(trace.auth.at(-1), { operation: 'mutation', action: 'reply', token, stores: ['primary:before'] });
      if (fault) assert(rejected.has(trace.id));
      else {
        assert.equal(trace.commandOps, undefined);
        assert.deepEqual(trace.operations.map(({ kind }) => kind), ['poll']);
      }
      assert.equal((await f.get('/absent', f.tokens.reviewer)).status, 404);
      f.removeReaderMembership();
      assert.equal(f.currentPublication(), publication);
      hold.release();
      assert.deepEqual(await responseView(await pending), fixed);
      assert.equal(trace.auth.length, ordinal);
      assert.deepEqual(f.writeCalls, work === 'rejected send' ? ['post', 'post'] : work === 'rejected receipt' ? ['post'] : []);
      t.diagnostic(`${work}: final auth ${ordinal}, ${JSON.stringify(trace.commandOps ?? [])}`);
    } finally { hold.release(); await pending; }
  });
}

const d4Link = '去首页发一个请求';
const d4Empty = '这个空间目前没有可见请求。';
const d4Form = /id="desk-create"|data-csrf=|data-context=|<script data-desk-command/u;

function d4Panel(html: string, eligible: boolean) {
  const panel = /<div class="panel stack">\s*<h2>这个空间还没有请求<\/h2>[\s\S]*?<\/div>/u.exec(html)?.[0];
  assert(panel && panel.includes(d4Empty));
  if (eligible) {
    assert.match(panel, /<a class="back" data-read href="\/">去首页发一个请求<\/a>/u);
    assert.equal(html.split(d4Link).length, 2);
  } else assert(!html.includes(d4Link));
  assert.doesNotMatch(html, d4Form);
  return panel;
}

test('D4 K.routes: only the exact registered and writable genuinely empty Space offers native Home entry', async (t) => {
  const f = await deskLoopback(t, { commands: 'local-compose', create: true });
  const { id, title } = f.spaces.empty;
  const token = f.tokens.reviewer;
  const { shared, empty } = f.commands!.createPaths!;
  const read = async () => {
    const { status, html } = await responseView(await f.get(f.urls.empty, token));
    assert.equal(status, 200);
    const trace = f.requests.at(-1)!;
    assert.deepEqual([trace.method, trace.path], ['GET', f.urls.empty]);
    assert.deepEqual(trace.auth.map(({ token, operation }) => [token, operation]), [[token, undefined], [token, undefined]]);
    assert(trace.operations.some(({ channel, kind }) => channel === id && kind === 'tasks'));
    assert(trace.operations.every(({ channel }) => channel === id));
    assert.equal(trace.command, undefined);
    assert.equal(trace.commandOps, undefined);
    assert.equal(trace.sdkMeCalls, 0);
    assert.deepEqual(f.writeCalls, []);
    return html;
  };
  assert.deepEqual((await f.sdk.tasks.list({ channel: id, state: 'all' })).tasks, []);
  const panel = d4Panel(await read(), true);
  assert(panel.includes(`在首页的“创建空间”中选择“${title}（${id}）”`));
  f.setSpaceTitle(id, '核对 <样例> & 小组');
  assert(d4Panel(await read(), true).includes(`核对 &lt;样例&gt; &amp; 小组（${id}）`));
  await f.createGrant(empty, token);
  const publication = f.currentPublication();
  f.setCommandRegistration('omitted');
  assert.equal(f.currentPublication(), publication);
  d4Panel(await read(), false);
  f.mismatchReplySource();
  assert.equal(f.currentPublication(), publication);
  d4Panel(await read(), false);
  f.setCommandRegistration('exact');
  d4Panel(await read(), true);

  // emptyReply is off, so reducing this one Space to read withdraws create only.
  f.revokeReply(id);
  const readOnly = await read();
  d4Panel(readOnly, false);
  assert(readOnly.includes('新增：未登记'));
  await f.createGrant(shared, token);
  const filtered = await responseView(await f.get(`/?space=${encodeURIComponent(id)}`, token));
  assert.equal(filtered.status, 200);
  assert.match(filtered.html, /没有符合筛选条件的请求/u);
  assert(!filtered.html.includes(`data-path="${empty}"`));
  assert(!filtered.html.includes(d4Link));
  f.restoreCreate();
  const writableFiltered = await responseView(await f.get(`/?space=${encodeURIComponent(id)}`, token));
  assert.equal(writableFiltered.status, 200);
  assert.match(writableFiltered.html, /没有符合筛选条件的请求/u);
  assert(writableFiltered.html.includes(`data-path="${empty}"`));
  assert(!writableFiltered.html.includes(d4Link));
  const nonempty = await responseView(await f.get(f.urls.shared, token));
  assert.equal(nonempty.status, 200);
  assert.match(nonempty.html, /补充说明：真实等待请求/u);
  assert(!nonempty.html.includes(d4Link));

  const canceled = await f.commands!.seed('empty', 'D4：仅有的已取消请求');
  await f.sdk.tasks.cancel(canceled.id, 'D4：取消');
  const { tasks } = await f.sdk.tasks.list({ channel: id, state: 'all' });
  assert.deepEqual(tasks.map(({ message }) => [message.id, message.task?.state]), [[canceled.id, 'canceled']]);
  const canceledOnly = await responseView(await f.get(f.urls.empty, token));
  assert.equal(canceledOnly.status, 200);
  assert(canceledOnly.html.includes(canceled.path));
  assert(!canceledOnly.html.includes(d4Link));
  assert.doesNotMatch(canceledOnly.html, d4Form);
});

test('D4 K.routes: held original-cookie publication cannot revive an old empty-Space offer', async (t) => {
  for (const change of ['handler key', 'create right', 'read right', 'team membership', 'new witness', 'unavailable'] as const) {
    await t.test(change, async (t) => {
      const f = await deskLoopback(t, { commands: 'local-compose', create: true });
      const { id } = f.spaces.empty;
      const { empty, reader, reviewer } = f.tokens;
      const token = change === 'team membership' ? reader : reviewer;
      const path = f.urls.empty;
      const baseline = await responseView(await f.get(path, token));
      assert.equal(baseline.status, 200);
      d4Panel(baseline.html, true);
      const generic = await responseView(await f.get('/spaces/absent', token));
      const ordinal = f.requests.find((request) => request.path === path)!.auth.length;
      assert.equal(ordinal, 2);
      const publication = f.currentPublication();
      // For this subcase the genuine fixture reader reports its normal unavailable classification.
      if (change === 'unavailable') f.changeFault('unavailable');
      const hold = f.pauseRequestLookup((request) => request.method === 'GET' && request.path === path, ordinal);
      const pending = f.get(path, token);
      try {
        await entered(hold);
        const trace = await hold.entered;
        assert.deepEqual(trace.auth.at(-1), { token, stores: ['primary:before'] });
        if (change === 'handler key') {
          f.setCommandRegistration('exact');
          assert.equal(f.currentPublication(), publication);
          d4Panel((await responseView(await f.get(path, empty))).html, true);
        } else if (change === 'create right') {
          f.revokeReply(id);
          d4Panel((await responseView(await f.get(path, empty))).html, false);
        } else if (change === 'read right') {
          f.revokeSourceRead(id);
          assert.deepEqual(await responseView(await f.get(path, token)), generic);
        } else if (change === 'team membership') {
          assert.equal(generic.status, 404);
          f.removeReaderMembership();
          assert.equal(f.currentPublication(), publication);
          assert(await f.auth.authenticate(token), 'the original cookie still authenticates');
          const fresh = await responseView(await f.get(path, token));
          assert.deepEqual(fresh, generic);
          assert(!fresh.html.includes(d4Empty));
          assert(!fresh.html.includes(d4Link));
          assert.doesNotMatch(fresh.html, d4Form);
        } else if (change === 'new witness') {
          const root = await f.commands!.seed('empty', 'D4：新的确切空间请求');
          const fresh = await responseView(await f.get(path, empty));
          assert.equal(fresh.status, 200);
          assert(fresh.html.includes(root.path));
          assert(!fresh.html.includes(d4Link));
        }
        hold.release();
        const wire = await responseView(await pending);
        if (change === 'handler key') {
          assert.equal(wire.status, 200);
          d4Panel(wire.html, false);
        } else if (change === 'create right' || change === 'read right') {
          assert.notEqual(f.currentPublication(), publication);
          assert.deepEqual(wire, generic);
        } else if (change === 'team membership') {
          assert.deepEqual(wire, generic);
          assert(!wire.html.includes(d4Empty));
          const unaffected = await responseView(await f.get(path, empty));
          assert.equal(unaffected.status, 200);
          d4Panel(unaffected.html, true);
          assert.deepEqual((await f.sdk.tasks.list({ channel: id, state: 'all' })).tasks, []);
          assert.deepEqual(f.writeCalls, []);
        } else {
          assert.equal(wire.status, 503);
          assert(wire.html.includes(change === 'new witness' ? '暂时无法确认最新内容' : '暂时无法读取'));
          assert(!wire.html.includes(d4Empty));
        }
        assert(!wire.html.includes(d4Link));
        assert.doesNotMatch(wire.html, d4Form);
        assert.deepEqual(trace.auth.map(({ token, operation }) => [token, operation]), [[token, undefined], [token, undefined]]);
        assert.equal(trace.command, undefined);
        assert.equal(trace.commandOps, undefined);
      } finally { hold.release(); await pending; }
    });
  }
});

test('LC.create K.routes: Home grants are stable and independent of filters; witnesses preserve exact stored order', async (t) => {
  const f = await deskLoopback(t, { commands: 'local-compose', create: true });
  const { root, other, restricted, denied, createPaths: paths } = f.commands!;
  const token = f.tokens.reviewer;
  const a = f.spaces.shared.id, b = f.spaces.restricted.id;
  const needs = [root.id, restricted.id, other.id];
  const first = await responseView(await f.get('/', token));
  checkRenderedScripts(first.html, 3);
  assert.deepEqual(await responseView(await f.get('/?', token)), first);
  assert.deepEqual(await responseView(await f.get('/?assistant=no-match&view=list', token)),
    await responseView(await f.get('/?view=list&assistant=~none', token)));
  assert.match(first.html, /id="desk-create"[^>]*hidden inert/u);
  assert(!first.html.includes(`value="${denied.id}" data-space=`));
  const path = paths!.shared;
  const grant = await f.createGrant(path, token);
  assert.equal(grant.csrf, await f.auth.csrfToken(token, 'create'));
  const emptyGrant = await f.createGrant(paths!.empty, token);
  assert.notEqual(emptyGrant.context, grant.context);
  assert.equal(emptyGrant.csrf, grant.csrf);
  const intent = { text: '  真正新请求🙂\n下一行  ', noSync: false, needs };
  const prepare = { phase: 'prepare', intent } as const;
  const post = async (input: CommandPhase, kind: string) =>
    createWire(await f.postCommand(path, token, grant, input), kind, f.requests.at(-1)!, path, grant.context);
  const replyGrant = await f.replyGrant(other.path, token);
  const fixed = await responseView(await f.postCommand(path, token, { ...grant, csrf: replyGrant.csrf }, prepare));
  assert.equal(fixed.status, 404);
  const { submissionId } = await post(prepare, 'prepared');
  assert(submissionId);
  const check = { phase: 'reconcile', submissionId } as const;
  const send = { phase: 'send', submissionId, intent } as const;
  for (const rejected of [
    () => f.postCommand(paths!.empty, token, emptyGrant, check),
    () => f.postReply(other.path, token, replyGrant, check),
    () => f.postCommand(path, token, grant, { ...check, submissionId: '11111111-1111-1111-1111-111111111111' }),
    () => f.postCommand(path, token, grant, { ...prepare, intent: { ...intent, needs: [denied.id] } }),
  ]) {
    assert.deepEqual(await responseView(await rejected()), fixed);
    assert.equal(f.requests.at(-1)?.commandOps, undefined);
  }
  const foreign = await f.createGrant(path, f.tokens.otherReviewer);
  assert.deepEqual(await responseView(await f.postCommand(path, f.tokens.otherReviewer, foreign, check)), fixed);
  assert.deepEqual(f.requests.at(-1)?.operations, []);
  for (const changed of [[...needs].reverse(), [root.id, '999999', other.id]]) {
    await post({ ...send, intent: { ...intent, needs: changed } }, 'changed');
    const trace = f.requests.at(-1)!;
    assert.equal(trace.commandOps, undefined);
    for (const id of needs) assert.equal(trace.operations.filter((op) => op.kind === 'detail' && op.rootId === id).length, 1);
    assert.deepEqual(trace.operations.filter((op) => op.kind === 'tasks' && !op.cursor).map((op) => op.channel), [a, b]);
    assert(!trace.operations.some(({ rootId }) => rootId === '999999'));
  }
  await post(check, 'idle-dispatchable');
  assert.equal(f.requests.at(-1)?.commandOps, undefined);
  f.changeCommandFault(({ kind }) => { if (kind === 'create') throw new Error('lost actual ACK'); });
  await post(send, 'unsettled');
  assert.deepEqual(f.requests.at(-1)?.commandOps?.filter(({ kind }) => kind === 'target').map(({ id }) => id), needs);
  f.changeCommandFault();
  const confirmed = await post(check, 'confirmed');
  const landed = await f.sdk.posted(submissionId);
  assert.deepEqual(f.requests.at(-1)?.commandOps, [{ kind: 'me' }, { kind: 'posted', id: submissionId },
    { kind: 'receipt', id: landed.id, after: undefined, limit: 1 }]);
  assert.deepEqual([confirmed.id, landed.text, landed.noSync, landed.channel,
    landed.task?.needs, landed.task?.owner], [landed.id, intent.text, false, a, needs, (await f.sdk.me()).actor]);
  assert.deepEqual(f.writeCalls, ['createTask']);
  const empty = await responseView(await f.get('/', f.tokens.empty));
  assert.match(empty.html, /还没有请求/u);
  assert.match(empty.html, /id="desk-create"/u);
  assert(!empty.html.includes(`data-path="${path}"`));
});

test('LC4d create Home closes mint/final-auth race and preserves only genuinely granted form data', async (t) => {
  const f = await deskLoopback(t, { commands: 'local-compose', create: true });
  const { other, createPaths } = f.commands!;
  const token = f.tokens.reader;
  const grant = await f.createGrant(createPaths!.shared, token);
  const baseline = f.requests.at(-1)!;
  assert.deepEqual(baseline.auth.slice(-2).map(({ operation, action }) => [operation, action]), [
    ['csrf', 'create'], ['mutation', 'create'],
  ]);
  for (const index of [baseline.auth.length - 1, baseline.auth.length]) {
    const held = f.pauseRequestLookup(({ method, path }) => method === 'GET' && path === '/', index);
    const old = f.get('/', token);
    try {
      await entered(held);
      assert.deepEqual((await held.entered).auth.at(-1)?.stores, ['primary:before']);
      await f.replyGrant(other.path, token);
      held.release();
      const stale = await responseView(await old);
      assert.equal(stale.status, 503);
      assert.doesNotMatch(stale.html, /<form id="desk-create"|data-csrf="|同空间另一请求/u);
    } finally { held.release(); await old; }
  }
  assert.deepEqual(await f.createGrant(createPaths!.shared, token), grant);
  f.revokeCreate();
  const ready = await responseView(await f.get('/', token));
  assert.equal(ready.status, 200);
  assert.match(ready.html, /同空间另一请求/u);
  assert.doesNotMatch(ready.html, /id="desk-create"|data-csrf=|<script data-desk-command/u);
  assert.ok(await f.replyGrant(other.path, token));
});

test('LC4c create session rotation during the actual final check fences only the captured old cookie', async (t) => {
  const f = await deskLoopback(t, { commands: 'local-compose', create: true });
  const path = f.commands!.createPaths!.shared;
  const token = f.tokens.reader;
  const grant = await f.createGrant(path, token);
  const intent = { text: 'Original ID, not a new draft', noSync: true, needs: [] };
  const prepare = { phase: 'prepare', intent } as const;
  const { submissionId } = await createWire(await f.postCommand(path, token, grant, prepare), 'prepared',
    f.requests.at(-1)!, path, grant.context);
  assert(submissionId);
  const check = { phase: 'reconcile', submissionId } as const;
  await createWire(await f.postCommand(path, token, grant, check), 'idle-dispatchable', f.requests.at(-1)!, path, grant.context);
  const ordinal = f.requests.at(-1)!.auth.length;
  const held = f.pauseRequestLookup(({ command, path: url }) => url === path && command?.submissionId === submissionId, ordinal);
  const old = f.postCommand(path, token, grant, check);
  try {
    await entered(held);
    assert.deepEqual((await held.entered).auth.at(-1), { token, operation: 'mutation', action: 'create', stores: ['primary:before'] });
    const replacement = await f.auth.rotateSession(token);
    assert(replacement);
    held.release();
    await assertCommandWire(await old, 404, { kind: 'denied' });
    const next = await f.createGrant(path, replacement.token);
    assert.notDeepEqual(next, grant);
    await createWire(await f.postCommand(path, replacement.token, next, check), 'idle-dispatchable',
      f.requests.at(-1)!, path, next.context);
    assert.deepEqual(f.writeCalls, []);
  } finally { held.release(); await old; }
});

test('LC4f exact late admitted create prerequisite loss wins over failed auth and stale opening witnesses', async (t) => {
  for (const loss of ['deleted', 'canceled', 'exact Board error', 'generic rejection', 'live'] as const) {
    const exact = loss === 'deleted' || loss === 'canceled' || loss === 'exact Board error';
    const closing = exact ? ['auth', 'witness', 'both'] as const : ['none'] as const;
    for (const interference of closing) await t.test(`${loss}/${interference}`, async (t) => {
      const f = await deskLoopback(t, { commands: 'local-compose', create: true });
      const { root, other, createPaths } = f.commands!;
      const path = createPaths!.shared, token = f.tokens.reader;
      const grant = await f.createGrant(path, token);
      const intent = { text: '  held create, private 🙂  ', noSync: false, needs: [other.id] };
      const prepare = { phase: 'prepare', intent } as const;
      const fixed = await responseView(await f.postCommand(path, token, { ...grant, csrf: 'forged' }, prepare));
      const { submissionId } = await createWire(await f.postCommand(path, token, grant, prepare), 'prepared',
        f.requests.at(-1)!, path, grant.context);
      assert(submissionId);
      const select = ({ command }: { command?: { submissionId?: string | undefined } }) => command?.submissionId === submissionId;
      const raw = f.pauseCommand('target', select, 'before');
      const pending = f.postCommand(path, token, grant, { phase: 'send', submissionId, intent });
      let final: ReturnType<typeof f.pauseRequestLookup> | undefined;
      try {
        await entered(raw);
        const trace = await raw.entered;
        assert.deepEqual(trace.commandOps, [{ kind: 'target', id: other.id, after: undefined, limit: 1 }]);
        if (loss === 'deleted') await f.sdk.delete(other.id);
        if (loss === 'canceled') await f.sdk.tasks.cancel(other.id, 'not a prerequisite now');
        if (loss === 'generic rejection' || loss === 'exact Board error') f.changeCommandFault((op, owner) => {
          if (owner !== trace || op.kind !== 'target' || op.id !== other.id) return;
          throw loss === 'exact Board error'
            ? new BoardError('message_not_found', 'exact operand', 404, { origin: 'board' }) : new Error('inconclusive target');
        });
        if (interference !== 'none' && interference !== 'auth') assert.equal((await f.get(root.path, token)).status, 200);
        if (interference === 'auth' || interference === 'both')
          final = f.pauseRequestLookup((request) => request === trace, trace.auth.length + 2, true);
        const offset = f.writeCalls.length;
        raw.release();
        if (final) {
          await entered(final);
          assert.deepEqual(trace.auth.at(-1)?.stores, ['primary:before']);
          final.release();
        }
        const response = await pending;
        if (loss === 'live') {
          const confirmed = await createWire(response, 'confirmed', trace, path, grant.context);
          assert.equal((await f.sdk.posted(submissionId)).id, confirmed.id);
        } else if (exact) assert.deepEqual(await responseView(response), fixed);
        else await assertCommandWire(response, 503, { kind: 'unavailable' });
        assert.deepEqual(f.writeCalls.slice(offset), loss === 'live' ? ['createTask'] : []);
      } finally { final?.release(); raw.release(); await pending; }
    });
  }
});

test('LC4e/g B-only witness supersession and B rights publication retirement at both last-await fences', async (t) => {
  for (const fence of ['effect', 'http'] as const) for (const change of ['none', 'A witness', 'B witness', 'B rights', 'policy'] as const) {
    await t.test(`${fence}/${change}`, async (t) => {
      const f = await deskLoopback(t, { commands: 'local-compose', create: true });
      const { root, other, restricted, createPaths } = f.commands!;
      const token = f.tokens.reviewer, path = createPaths!.shared;
      const grant = await f.createGrant(path, token);
      const intent = { text: 'A1, then B1, then A2', noSync: true, needs: [root.id, restricted.id, other.id] };
      const prepare = { phase: 'prepare', intent } as const;
      const fixed = await responseView(await f.postCommand(path, token, { ...grant, csrf: 'forged' }, prepare));
      const { submissionId } = await createWire(await f.postCommand(path, token, grant, prepare), 'prepared',
        f.requests.at(-1)!, path, grant.context);
      assert(submissionId);
      const acquired = f.pauseCommand(fence === 'effect' ? 'me' : 'receipt',
        ({ path: route, command }) => route === path && command?.phase === 'send' && command.submissionId === submissionId);
      const pending = f.postCommand(path, token, grant, { phase: 'send', submissionId, intent });
      let final: ReturnType<typeof f.pauseRequestLookup> | undefined;
      try {
        await entered(acquired);
        const trace = await acquired.entered;
        final = f.pauseRequestLookup((request) => request === trace, trace.auth.length + (fence === 'effect' ? 1 : 2));
        acquired.release();
        await entered(final);
        assert.deepEqual(trace.auth.at(-1), { token, operation: 'mutation', action: 'create', stores: ['primary:before'] });
        assert.deepEqual(trace.commandOps?.map(({ kind }) => kind), fence === 'effect' ?
          ['target', 'target', 'target', 'me'] : ['target', 'target', 'target', 'me', 'create', 'posted', 'receipt']);
        const before = f.currentPublication();
        if (change === 'A witness' || change === 'B witness') {
          const sibling = await f.get(change === 'A witness' ? other.path : restricted.path, token);
          assert.equal(sibling.status, 200);
          await sibling.text();
          assert.equal(f.currentPublication(), before);
          assert(f.requests.at(-1)?.operations.every(({ channel }) => channel ===
            (change === 'A witness' ? f.spaces.shared.id : f.spaces.restricted.id)));
        }
        if (change === 'B rights') f.revokeSourceRead(f.spaces.restricted.id);
        if (change === 'policy') f.republishCommandPolicy();
        final.release();
        const response = await pending;
        if (change === 'none') {
          const confirmed = await createWire(response, 'confirmed', trace, path, grant.context);
          assert.equal((await f.sdk.posted(submissionId)).id, confirmed.id);
        } else if (change === 'A witness' || change === 'B witness')
          await assertCommandWire(response, 503, { kind: 'unavailable' });
        else assert.deepEqual(await responseView(response), fixed);
        assert.deepEqual(f.writeCalls, fence === 'http' || change === 'none' ? ['createTask'] : []);
        if (change !== 'B rights' && change !== 'policy') return;
        const fresh = await f.createGrant(path, token);
        assert.notEqual(fresh.context, grant.context);
        assert.deepEqual(await responseView(await f.postCommand(path, token, fresh, { phase: 'reconcile', submissionId })), fixed);
        assert.deepEqual(f.requests.at(-1)?.operations, []);
        const independent = { ...intent, needs: [root.id, other.id] };
        for (const next of [independent, intent]) {
          const response = await f.postCommand(path, token, fresh, { phase: 'prepare', intent: next });
          if (next === intent && change === 'B rights') {
            assert.deepEqual(await responseView(response), fixed);
            assert.equal(f.requests.at(-1)?.commandOps, undefined);
            continue;
          }
          const prepared = await createWire(response, 'prepared', f.requests.at(-1)!, path, fresh.context);
          assert(prepared.submissionId && prepared.submissionId !== submissionId);
          const confirmed = await createWire(await f.postCommand(path, token, fresh,
            { phase: 'send', submissionId: prepared.submissionId, intent: next }), 'confirmed',
          f.requests.at(-1)!, path, fresh.context);
          assert.equal((await f.sdk.posted(prepared.submissionId)).id, confirmed.id);
        }
      } finally { final?.release(); acquired.release(); await pending; }
    });
  }
});

test('LC3/LC5 K.routes: first-send reservation, terminal writer loss and qualified original create receipt', async (t) => {
  const f = await deskLoopback(t, { commands: 'local-compose', create: true });
  const paths = f.commands!.createPaths!;
  const path = paths.shared, token = f.tokens.reviewer;
  const grant = await f.createGrant(path, token);
  const emptyGrant = await f.createGrant(paths.empty, token);
  const replyPath = f.commands!.other.path;
  const replyGrant = await f.replyGrant(replyPath, token);
  const foreign = f.tokens.otherReviewer;
  const foreignGrant = await f.createGrant(path, foreign);
  const otherSubject = f.tokens.reader;
  const otherSubjectGrant = await f.createGrant(path, otherSubject);
  const intent = { text: 'One genuine reserved create', noSync: true, needs: [] };
  const post = (input: CommandPhase) => f.postCommand(path, token, grant, input);
  const live = async (input: CommandPhase, kind: string) =>
    createWire(await post(input), kind, f.requests.at(-1)!, path, grant.context);
  async function deniedMatrix(id: string) {
    const pairs = [
      { path, token, grant, id: '00000000-0000-4000-8000-000000000000' },
      { path, token: foreign, grant: foreignGrant, id },
      { path, token: otherSubject, grant: otherSubjectGrant, id },
      { path: paths.empty, token, grant: emptyGrant, id },
      { path: `${replyPath}/replies`, token, grant: replyGrant, id },
      { path, token, grant: { ...grant, csrf: replyGrant.csrf }, id },
      { path: `${replyPath}/replies`, token, grant: { ...replyGrant, csrf: grant.csrf }, id },
      { path, token, grant: { ...grant, csrf: 'invalid' }, id },
    ];
    for (const phase of ['send', 'reconcile'] as const) for (const pair of pairs) {
      // Reply has a distinct schema. Use that valid schema when checking cross-operation binding.
      const input: CommandPhase = phase === 'send' ? { phase, submissionId: pair.id,
        intent: pair.path === `${replyPath}/replies` ? { text: intent.text, noSync: intent.noSync } : intent }
        : { phase, submissionId: pair.id };
      await assertCommandWire(await f.postCommand(pair.path, pair.token, pair.grant, input), 404, { kind: 'denied' });
      const trace = f.requests.at(-1)!;
      assert.deepEqual([trace.command?.phase, trace.operations, trace.commandOps], [phase, [], undefined]);
    }
    for (const phase of ['send', 'reconcile'] as const) {
      await assertCommandWire(await fetch(f.origin + path, {
        method: 'POST', headers: { cookie: `${deskSessionCookie}=${token}`, origin: f.origin, 'content-type': 'application/json' },
        body: JSON.stringify({ version: 1, phase, flight: 'a'.repeat(32), context: grant.context, submissionId: id,
          ...(phase === 'send' && intent) }),
      }), 404, { kind: 'denied' });
      const trace = f.requests.at(-1)!;
      assert.deepEqual([trace.command, trace.operations, trace.commandOps], [undefined, [], undefined]);
    }
  }
  const prepare = async () => {
    const { submissionId } = await live({ phase: 'prepare', intent }, 'prepared');
    assert(submissionId);
    return { send: { phase: 'send', submissionId, intent } as const, check: { phase: 'reconcile', submissionId } as const };
  };
  const { send, check } = await prepare();
  const id = send.submissionId;
  await deniedMatrix(id);
  await live({ ...send, intent: { ...intent, text: 'Different, not dispatchable' } }, 'changed');
  assert.equal(f.requests.at(-1)?.commandOps, undefined);
  await deniedMatrix(id);
  const ingress = f.pauseIngress((r) => r.method === 'POST' && r.path === path);
  const delayed = post(send);
  const recorded = f.holdPage((r) => r.path === path && r.command?.phase === 'reconcile' && r.command.submissionId === id, 'headers');
  const receipt = f.pauseCommand('receipt', (r) => r.path === path && r.command?.phase === 'send');
  let snapshot: Promise<Response> | undefined;
  let obsolete: Promise<Response> | undefined;
  let final: { release(): void } | undefined;
  let explicit: Promise<Response> | undefined;
  try {
    await entered(ingress);
    const original = await ingress.entered;
    assert.equal(original.command, undefined);
    snapshot = post(check);
    await entered(recorded);
    const heldSnapshot = await recorded.entered;
    assert.equal(heldSnapshot.wire.status, 200);
    assert.deepEqual(JSON.parse(heldSnapshot.wire.bytes.toString()).result, { kind: 'idle-dispatchable' });
    assert.equal(heldSnapshot.request.commandOps, undefined);
    assert.deepEqual(f.writeCalls, []);
    // This second check reaches the final auth lookup but has not emitted any wire.
    const heldFinal = final = f.pauseRequestLookup((r) => r.path === path && r.command?.phase === 'reconcile' &&
      r.command.submissionId === id, heldSnapshot.request.auth.length);
    obsolete = post(check);
    await entered(heldFinal);
    const preEmission = await heldFinal.entered;
    assert.deepEqual(preEmission.auth.at(-1), { token, operation: 'mutation', action: 'create', stores: ['primary:before'] });
    assert.equal(preEmission.forwarding, undefined);
    assert.equal(preEmission.commandOps, undefined);
    assert.deepEqual(f.writeCalls, []);
    // Race the explicit first-send against the original still at ingress. Keep the winner's reservation held.
    explicit = post(send);
    await entered(receipt);
    heldFinal.release();
    await assertCommandWire(await obsolete, 503, { kind: 'unavailable' });
    ingress.release();
    await createWire(await delayed, 'busy', original, path, grant.context);
    assert.equal(original.commandOps, undefined);
    recorded.release();
    await createWire(await snapshot, 'idle-dispatchable', heldSnapshot.request, path, grant.context);
    await deniedMatrix(id);
    for (const input of [send, check]) {
      const competitor = await post(input);
      await createWire(competitor, 'busy', f.requests.at(-1)!, path, grant.context);
      assert.equal(f.requests.at(-1)?.commandOps, undefined);
    }
    receipt.release();
    // The competitor refreshed the shared witness after the winner entered.
    await assertCommandWire(await explicit, 503, { kind: 'unavailable' });
    const winner = await receipt.entered;
    const landed = await f.sdk.posted(id);
    const receiptCalls = [{ kind: 'me' }, { kind: 'posted', id },
      { kind: 'receipt', id: landed.id, after: undefined, limit: 1 }];
    assert.deepEqual(winner.commandOps, [{ kind: 'me' }, { kind: 'create', id, channel: f.spaces.shared.id, needs: [] },
      ...receiptCalls.slice(1)]);
    assert.deepEqual(f.writeCalls, ['createTask']);
    await live(send, 'unsettled');
    assert.equal(f.requests.at(-1)?.commandOps, undefined);
    f.changeCommandFault(({ kind }) => {
      if (kind === 'posted') throw new BoardError('post_not_found', 'lookup refused', 404, { origin: 'board' });
    });
    await live(check, 'unsettled');
    assert.deepEqual(f.requests.at(-1)?.commandOps, receiptCalls.slice(0, 2));
    f.changeCommandFault();
    assert.equal((await live(check, 'confirmed')).id, landed.id);
    assert.deepEqual(f.requests.at(-1)?.commandOps, receiptCalls);
    await deniedMatrix(id);
    await live(send, 'unsettled');
    assert.equal(f.requests.at(-1)?.commandOps, undefined);
    f.changeCommandFault(({ kind, id: root }) => {
      if (kind === 'receipt' && root === landed.id)
        throw new BoardError('message_not_found', 'contradictory receipt root', 404, { origin: 'board' });
    });
    await live(check, 'terminal-receipt-contradiction');
    assert.deepEqual(f.requests.at(-1)?.commandOps, receiptCalls);
    f.changeCommandFault();
    await deniedMatrix(id);
    for (const input of [send, check]) {
      await live(input, 'terminal-receipt-contradiction');
      assert.equal(f.requests.at(-1)?.commandOps, undefined);
    }
    const stopped = await prepare();
    f.changeCommandFault(({ kind }) => { if (kind === 'me') throw new Error('writer unavailable before entry'); });
    await live(stopped.send, 'terminal-not-entered');
    assert.deepEqual(f.requests.at(-1)?.commandOps, [{ kind: 'me' }]);
    f.changeCommandFault();
    await deniedMatrix(stopped.send.submissionId);
    for (const input of [stopped.send, stopped.check]) {
      await live(input, 'terminal-not-entered');
      assert.equal(f.requests.at(-1)?.commandOps, undefined);
    }
    f.replaceCommandOwner();
    const successor = await f.createGrant(path, token);
    assert.notEqual(successor.context, grant.context);
    for (const input of [send, check, stopped.send, stopped.check]) {
      await assertCommandWire(await f.postCommand(path, token, successor, input), 404, { kind: 'denied' });
      const trace = f.requests.at(-1)!;
      assert.deepEqual([trace.command?.phase, trace.operations, trace.commandOps], [input.phase, [], undefined]);
    }
    const fresh = await createWire(await f.postCommand(path, token, successor, { phase: 'prepare', intent }), 'prepared',
      f.requests.at(-1)!, path, successor.context);
    assert.notEqual(fresh.submissionId, id);
    assert.equal((await f.sdk.posted(id)).id, landed.id);
    assert.deepEqual(f.writeCalls, ['createTask']);
  } finally {
    ingress.release(); final?.release(); recorded.release(); receipt.release();
    await Promise.allSettled([delayed, snapshot, obsolete, explicit]);
  }
});

test('LC1 K.routes: over-limit and canceled prerequisite prepare never enter the writer', async (t) => {
    const f = await deskLoopback(t, { commands: 'local-compose', create: true });
  const path = f.commands!.createPaths!.empty, token = f.tokens.empty;
  const grant = await f.createGrant(path, token);
  const atLimit = '🙂'.repeat(5000);
  const post = (input: Parameters<typeof f.postCommand>[3]) => f.postCommand(path, token, grant, input);
  const intent = { text: atLimit, noSync: true, needs: [] as string[] };
  const live = async (input: CommandPhase, kind: string) =>
    createWire(await post(input), kind, f.requests.at(-1)!, path, grant.context);
  await live({ phase: 'prepare', intent: { ...intent, text: atLimit + 'x' } }, 'invalid');
  assert.equal(f.requests.at(-1)?.commandOps, undefined);
  const canceled = await f.commands!.seed('empty', 'Not a current eligible prerequisite');
  await f.sdk.tasks.cancel(canceled.id, 'fixture canceled');
  const response = await post({ phase: 'prepare', intent: { ...intent, needs: [canceled.id] } });
  await assertCommandWire(response, 404, { kind: 'denied' });
  assert.equal(f.requests.at(-1)?.commandOps, undefined);
  const offset = f.writeCalls.length;
  const prepared = await live({ phase: 'prepare', intent }, 'prepared');
  assert(prepared.submissionId);
  const confirmed = await live({ phase: 'send', intent, submissionId: prepared.submissionId }, 'confirmed');
  assert.equal((await f.sdk.posted(prepared.submissionId)).id, confirmed.id);
  assert.deepEqual(f.writeCalls.slice(offset), ['createTask']);
});

test('LC4f K.routes: exact opening cancellation wins over an unrelated failed space only while its witness is current', async (t) => {
  for (const fault of ['unavailable', 'throttled'] as const) await t.test(fault, async (t) => {
    const f = await deskLoopback(t, { commands: 'local-compose', create: true });
    const { createPaths, restricted } = f.commands!;
    const path = createPaths!.shared, token = f.tokens.reviewer;
    const grant = await f.createGrant(path, token);
    const prepare = { phase: 'prepare', intent: { text: 'Opening prerequisite', noSync: true, needs: [restricted.id] } } as const;
    const live = await f.postCommand(path, token, grant, prepare);
    await createWire(live, 'prepared', f.requests.at(-1)!, path, grant.context);
    assert.deepEqual(f.requests.at(-1)?.commandOps, [{ kind: 'me' }]);
    await f.sdk.tasks.cancel(restricted.id, 'Definitive opening cancellation');
    f.setOperationFault(({ kind, channel }, request) => {
      if (kind === 'poll' && request?.command && channel === f.spaces.shared.id)
        throw fault === 'throttled' ? new BoardError('rate_limited', 'unrelated space', 429, { retryAfter: 30 })
          : new BoardError('backend_unavailable', 'unrelated space', 503);
    });
    const canceled = await f.postCommand(path, token, grant, prepare);
    await assertCommandWire(canceled, 404, { kind: 'denied' });
    const trace = f.requests.at(-1)!;
    assert(trace.operations.some((op) => op.kind === 'poll' && op.channel === f.spaces.shared.id));
    assert(trace.operations.some((op) => op.kind === 'detail' && op.rootId === restricted.id));
    assert.equal(trace.commandOps, undefined);
    const unresolved = await f.postCommand(path, token, grant,
      { ...prepare, intent: { ...prepare.intent, needs: ['999999'] } });
    await assertCommandWire(unresolved, fault === 'throttled' ? 429 : 503, { kind: fault });
    assert.equal(f.requests.at(-1)?.commandOps, undefined);

    await assertCommandWire(await f.postCommand(path, token, grant, prepare), 404, { kind: 'denied' });
    const final = f.pauseRequestLookup((r) => r.path === path && r.command?.phase === 'prepare',
      f.requests.at(-1)!.auth.length);
    const pending = f.postCommand(path, token, grant, prepare);
    try {
      await entered(final);
      const raced = await final.entered;
      assert.deepEqual(raced.auth.at(-1), { token, operation: 'mutation', action: 'create', stores: ['primary:before'] });
      assert(raced.operations.some((op) => op.kind === 'detail' && op.rootId === restricted.id));
      const newer = await f.get(restricted.path, token);
      assert.equal(newer.status, 200);
      await newer.text();
      final.release();
      await assertCommandWire(await pending, fault === 'throttled' ? 429 : 503, { kind: fault });
      assert.equal(raced.commandOps, undefined);
    } finally { final.release(); await pending; }
    assert.deepEqual(f.writeCalls, ['cancelTask']); // Only the fixture's prerequisite cancellation.
  });
});

test('LC4b K.routes: actual create final mutation authorization fences every phase and failed work', async (t) => {
  const cases = [
    ['prepare', 'fulfilled'], ['prepare', 'rejected'], ['prepare', 'unavailable'], ['prepare', 'throttled'],
    ['send', 'fulfilled'], ['send', 'rejected'], ['reconcile', 'fulfilled'], ['reconcile', 'rejected'],
  ] as const;
  for (const [phase, outcome] of cases) await t.test(`${phase}/${outcome}`, async (t) => {
    const f = await deskLoopback(t, { commands: 'local-compose', create: true });
    const paths = f.commands!.createPaths!;
    const path = paths.shared, token = f.tokens.reader;
    const grant = await f.createGrant(path, token);
    const intent = { text: 'Final authorization private create', noSync: false, needs: [] };
    const prepare = { phase: 'prepare', intent } as const;
    const post = (input: CommandPhase) => f.postCommand(path, token, grant, input);
    const prepareOriginal = async () => {
      const { submissionId } = await createWire(await post(prepare), 'prepared', f.requests.at(-1)!, path, grant.context);
      assert(submissionId);
      return submissionId;
    };
    const id = phase === 'prepare' ? undefined : await prepareOriginal();
    const controlId = phase === 'send' ? await prepareOriginal() : id;
    if (phase === 'reconcile') {
      const sent = await createWire(await post({ phase: 'send', submissionId: id!, intent }), 'confirmed',
        f.requests.at(-1)!, path, grant.context);
      assert.equal((await f.sdk.posted(id!)).id, sent.id);
      await f.createGrant(path, token);
    }
    const input = (submissionId?: string): CommandPhase => phase === 'prepare' ? prepare :
      phase === 'send' ? { phase, submissionId: submissionId!, intent } : { phase, submissionId: submissionId! };
    const rejected = phase === 'prepare' ? 'me' : phase === 'send' ? 'create' : 'posted';
    if (outcome === 'rejected') f.changeCommandFault(({ kind }) => {
      if (kind === rejected) throw new Error('genuine acquired result rejected');
    });
    const readFailed = outcome === 'unavailable' || outcome === 'throttled';
    const controlPath = readFailed ? paths.empty : path;
    const controlGrant = readFailed ? await f.createGrant(controlPath, token) : grant;
    if (readFailed) f.setOperationFault(({ kind }, trace) => {
      if (kind === 'poll' && trace?.command)
        throw outcome === 'throttled' ? new BoardError('rate_limited', 'final read throttle', 429, { retryAfter: 30 })
          : new BoardError('backend_unavailable', 'final read unavailable', 503);
    });
    const control = await f.postCommand(controlPath, token, controlGrant, input(controlId));
    const sampled = f.requests.at(-1)!;
    if (readFailed || (outcome === 'rejected' && phase === 'prepare')) {
      const status = outcome === 'throttled' ? 429 : 503;
      await assertCommandWire(control, status, { kind: status === 429 ? 'throttled' : 'unavailable' });
    } else {
      const kind = outcome === 'rejected' ? 'unsettled' : phase === 'prepare' ? 'prepared' : 'confirmed';
      const wire = await createWire(control, kind, sampled, controlPath, controlGrant.context);
      if (kind === 'confirmed') assert.equal((await f.sdk.posted(controlId!)).id, wire.id);
    }
    if (phase === 'send') await f.createGrant(path, token);
    assert.deepEqual(sampled.auth.at(-1), { token, operation: 'mutation', action: 'create', stores: ['primary:before', 'primary:present'] });
    const selected = (r: CommandIngress) => r.path === path && r.command?.phase === phase &&
      r.command.submissionId === id;
    // Send's control adds a root, so its opening traversal need not have the raced send's lookup count.
    const acquired = phase === 'send' ? f.pauseCommand(outcome === 'rejected' ? 'create' : 'receipt', selected) : undefined;
    let ordinal = sampled.auth.length;
    let hold = acquired ? undefined : f.pauseRequestLookup(selected, ordinal);
    const publication = f.currentPublication();
    const pending = post(input(id));
    try {
      if (acquired) {
        await entered(acquired);
        const trace = await acquired.entered;
        // After the last SDK acquisition, owner settlement and then HTTP publication each authenticate.
        ordinal = trace.auth.length + 2;
        hold = f.pauseRequestLookup((r) => r === trace, ordinal);
        acquired.release();
      }
      assert(hold);
      await entered(hold);
      const trace = await hold.entered;
      assert.deepEqual(trace.auth.at(-1), { token, operation: 'mutation', action: 'create', stores: ['primary:before'] });
      const expected = readFailed ? undefined : phase === 'prepare' ? ['me'] :
        phase === 'send' ? (outcome === 'rejected' ? ['me', 'create'] : ['me', 'create', 'posted', 'receipt']) :
          (outcome === 'rejected' ? ['me', 'posted'] : ['me', 'posted', 'receipt']);
      assert.deepEqual(trace.commandOps?.map(({ kind }) => kind), expected);
      if (readFailed) assert.deepEqual(trace.operations.map(({ kind, channel }) => [kind, channel]), [['poll', f.spaces.shared.id]]);
      assert.equal((await f.get('/absent', f.tokens.reviewer)).status, 404);
      f.removeReaderMembership();
      assert.equal(f.currentPublication(), publication);
      hold.release();
      await assertCommandWire(await pending, 404, { kind: 'denied' });
      assert.equal(trace.auth.length, ordinal);
      assert.deepEqual(f.writeCalls, Array<string>(phase === 'send' ? 2 : phase === 'reconcile' ? 1 : 0).fill('createTask'));
      if (phase === 'send') for (const submissionId of [controlId!, id!])
        assert.equal((await f.sdk.posted(submissionId)).text, intent.text);
      t.diagnostic(`${phase}/${outcome}: final create mutation lookup ${ordinal}`);
    } finally { hold?.release(); acquired?.release(); await pending; }
  });
});

for (const stage of ['target', 'reply'] as const) {
  test(`D20 K.routes: irreversible source/owner replacement across held ${stage}`, async (t) => {
    const f = await deskLoopback(t, { commands: 'local-compose' });
    const { other } = f.commands!;
    const token = f.tokens.reader;
    const grant = await f.replyGrant(other.path, token);
    const intent = { text: 'owner-local original', noSync: false };
    const prepare = { phase: 'prepare', intent } as const;
    const fixed = await responseView(await f.postReply(other.path, token, { ...grant, csrf: 'invalid' }, prepare));
    const { submissionId } = await replyWire(await f.postReply(other.path, token, grant, prepare), 'prepared');
    assert(submissionId);
    const send = { phase: 'send', submissionId, intent } as const;
    const check = { phase: 'reconcile', submissionId } as const;
    const old = f.currentPublication()!;
    const hold = f.pauseCommand(stage, ({ command }) => command?.submissionId === submissionId && command.phase === 'send');
    const pending = f.postReply(other.path, token, grant, send);
    try {
      await entered(hold);
      const trace = await hold.entered;
      const expected = stage === 'target' ? ['target'] : ['target', 'me', 'reply'];
      assert.deepEqual(trace.commandOps?.map(({ kind }) => kind), expected);
      f.replaceDeliveryOwner();
      const successor = f.currentPublication()!;
      f.selectPublication(old);
      assert.deepEqual(await responseView(await f.postReply(other.path, token, grant, check)), fixed);
      assert.deepEqual(f.requests.at(-1)?.operations, []);
      hold.release();
      assert.deepEqual(await responseView(await pending), fixed);
      assert.deepEqual(trace.commandOps?.map(({ kind }) => kind), expected);
      assert.deepEqual(f.writeCalls, stage === 'target' ? [] : ['post']);
      if (stage === 'reply') assert.equal((await f.sdk.posted(submissionId)).text, intent.text);
      f.selectPublication(successor);
      const fresh = await f.replyGrant(other.path, token);
      assert.notEqual(fresh.context, grant.context);
      for (const input of [send, check]) {
        assert.deepEqual(await responseView(await f.postReply(other.path, token, fresh, input)), fixed);
        assert.deepEqual(f.requests.at(-1)?.operations, []);
        assert.equal(f.requests.at(-1)?.commandOps, undefined);
      }
      await replyWire(await f.postReply(other.path, token, fresh, prepare), 'prepared');
    } finally { hold.release(); await pending; }
  });
}

test('D20 K.routes: receipt reservation, foreign-state matrix, superseded confirmation and sticky contradiction', async (t) => {
    const f = await deskLoopback(t, { commands: 'local-compose' });
  const { other, root, restricted } = f.commands!;
  const token = f.tokens.reviewer;
  const grant = await f.replyGrant(other.path, token);
  const foreign = f.tokens.otherReviewer;
  const siblings = await Promise.all([root, restricted].map(async ({ path }) => ({
    path, grant: await f.replyGrant(path, token),
  })));
  const intent = { text: 'bind the original receipt', noSync: true };
  const prepare = { phase: 'prepare', intent } as const;
  const post = (input: Parameters<typeof f.postReply>[3]) => f.postReply(other.path, token, grant, input);
  const fixed = await responseView(await f.postReply(other.path, token, { ...grant, csrf: 'invalid' }, prepare));
  const { submissionId } = await replyWire(await post(prepare), 'prepared');
  assert(submissionId);
  const send = { phase: 'send', submissionId, intent } as const;
  const check = { phase: 'reconcile', submissionId } as const;
  await replyWire(await post(send), 'confirmed', submissionId);
  await f.replyGrant(other.path, token); // Consume the write's feed advance before measuring the steady-state check.
  const confirm = await replyWire(await post(check), 'confirmed', submissionId);
  const confirmOrdinal = f.requests.at(-1)!.auth.length;
  const exactReceipt = [{ kind: 'me' }, { kind: 'posted', id: submissionId },
    { kind: 'receipt', id: other.id, after: other.id, limit: 32 }];
  assert.deepEqual(f.requests.at(-1)?.commandOps, exactReceipt);
  const foreignGrant = await f.replyGrant(other.path, foreign);
  async function deniedMatrix() {
    for (const input of [check, { ...send, intent: { ...intent, text: 'changed' } }]) {
      for (const denied of [
        { path: other.path, token, grant, id: '00000000-0000-4000-8000-000000000000' },
        { path: other.path, token: foreign, grant: foreignGrant, id: submissionId! },
        ...siblings.map((sibling) => ({ ...sibling, token, id: submissionId! })),
      ]) {
        const response = await f.postReply(denied.path, denied.token, denied.grant, { ...input, submissionId: denied.id });
        assert.deepEqual(await responseView(response), fixed);
        assert.deepEqual(f.requests.at(-1)?.operations, []);
        assert.equal(f.requests.at(-1)?.commandOps, undefined);
      }
    }
  }
  await deniedMatrix();
  const selected = ({ path, command }: typeof f.requests[number]) =>
    path === `${other.path}/replies` && command?.phase === 'reconcile' && command.submissionId === submissionId;
  const supersede = f.pauseRequestLookup(selected, confirmOrdinal);
  const old = post(check);
  try {
    await entered(supersede);
    const trace = await supersede.entered;
    assert.deepEqual(trace.commandOps, exactReceipt);
    assert.deepEqual(trace.auth.at(-1)?.stores, ['primary:before']);
    f.changeCommandFault(({ kind }) => { if (kind === 'posted') throw new Error('previous receipt no longer observable'); });
    const unavailable = await replyWire(await post(check), 'unsettled', submissionId);
    assert.equal(unavailable.result.id, undefined);
    assert.deepEqual(f.requests.at(-1)?.commandOps, exactReceipt.slice(0, 2));
    supersede.release();
    const obsolete = await responseView(await old);
    assert.equal(obsolete.status, 503);
    assert.deepEqual(JSON.parse(obsolete.html), { kind: 'unavailable', complete: 'desk-command:v1' });
    assert.equal(trace.auth.length, confirmOrdinal);
  } finally { supersede.release(); await old; f.changeCommandFault(); }
  const recovered = await replyWire(await post(check), 'confirmed', submissionId);
  assert.equal(recovered.result.id, confirm.result.id);
  const held = f.pauseCommand('receipt', selected);
  const winner = post(check);
  try {
    await entered(held);
    const trace = await held.entered;
    await deniedMatrix();
    for (const input of [check, send]) {
      await replyWire(await post(input), 'busy', submissionId);
      assert.equal(f.requests.at(-1)?.commandOps, undefined);
    }
    f.changeCommandFault(({ kind }, request) => {
      if (kind === 'receipt' && request === trace) throw new BoardError('message_not_found', 'bound detail unavailable', 404, { origin: 'board' });
    });
    held.release();
    // The exact missing root takes precedence over the projection superseded by the admitted busy competitors.
    assert.deepEqual(await responseView(await winner), fixed);
    assert.deepEqual(trace.commandOps, exactReceipt);
  } finally { held.release(); await winner; f.changeCommandFault(); }
  await deniedMatrix();
  for (const input of [check, send]) {
    await replyWire(await post(input), 'terminal-receipt-contradiction', submissionId);
    assert.equal(f.requests.at(-1)?.commandOps, undefined);
  }
  assert.equal((await f.sdk.posted(submissionId)).id, confirm.result.id, 'receipt contradiction does not undo the original effect');
  assert.deepEqual(f.writeCalls, ['post']);
});

test('D20 K.routes: elapsed, incomplete and aborted bounded ingress never admit a command', { timeout: 20_000 }, async (t) => {
  const f = await deskLoopback(t, { commands: 'local-compose' });
  const { other } = f.commands!;
  const token = f.tokens.reader;
  const grant = await f.replyGrant(other.path, token);
  const path = `${other.path}/replies`;
  const prepare = { phase: 'prepare', intent: { text: 'bounded body', noSync: true } } as const;
  const fixed = await responseView(await f.postReply(other.path, token, { ...grant, csrf: 'invalid' }, prepare));
  const body = JSON.stringify({ version: 1, phase: 'prepare', flight: 'a'.repeat(32), context: grant.context, ...prepare.intent });
  for (const mode of ['elapsed', 'incomplete', 'aborted'] as const) {
    const ingress = f.pauseIngress((trace) => trace.path === path && trace.method === 'POST');
    const client = request(f.origin + path, { method: 'POST', agent: false, headers: {
      cookie: `${deskSessionCookie}=${token}`, origin: f.origin, 'x-desk-csrf': grant.csrf,
      'content-type': 'application/json', 'content-length': Buffer.byteLength(body),
    } });
    const result = Promise.withResolvers<{ status: number | undefined; body: string } | undefined>();
    const closed = Promise.withResolvers<void>();
    client.on('error', () => result.resolve(undefined));
    client.once('close', closed.resolve);
    client.once('response', (response) => {
      let data = '';
      response.setEncoding('utf8').on('data', (chunk: string) => { data += chunk; });
      response.once('end', () => result.resolve({ status: response.statusCode, body: data }));
    });
    client.write(body.slice(0, -1));
    try {
      await entered(ingress);
      const trace = await ingress.entered;
      const start = performance.now();
      ingress.release();
      await turn();
      if (mode === 'incomplete') client.socket!.end();
      if (mode === 'aborted') client.destroy();
      if (mode === 'elapsed') {
        assert.deepEqual(await result.promise, { status: fixed.status, body: fixed.html });
        assert(performance.now() - start >= 9950, 'actual ingress deadline did not elapse');
      } else await closed.promise;
      await f.joinCommands();
      await f.joinPages();
      if (mode !== 'elapsed') assert.equal(trace.forwarding, 'closed-without-forward');
      assert.deepEqual([trace.command, trace.commandOps, trace.auth, trace.operations], [undefined, undefined, [], []]);
      assert.deepEqual(f.writeCalls, []);
    } finally { ingress.release(); client.destroy(); }
  }
  await replyWire(await f.postReply(other.path, token, grant, prepare), 'prepared');
});

function binaryFixture(size: number, last = 0xfe, name = 'same.bin', dataMime = 'application/octet-stream'): FixtureFile {
  const bytes = Buffer.alloc(size);
  bytes[0] = 0xff;
  bytes[size - 1] = last;
  return { name, dataMime, size, bytes };
}

async function fileWire(response: Response, kind: string, expected?: string) {
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(response.status, 200, bytes.toString('utf8'));
  const wire = JSON.parse(bytes.toString('utf8')) as {
    submissionId: string; phase: string;
    result: { kind: string; id?: string; messageState: string; fileEffects: { slot: number; state: string;
      attachment?: { id: string; name: string; type: string; size: number } }[] };
  };
  assert.equal(Object.keys(wire).length, 11);
  assert.equal(Number(response.headers.get('content-length')), bytes.length);
  assert(bytes.toString('utf8').endsWith(',"complete":"desk-command:v1"}\n'));
  assert.match(wire.submissionId, /^[0-9a-f-]{36}$/u);
  if (expected) assert.equal(wire.submissionId, expected);
  assert.equal(wire.result.kind, kind);
  assert.deepEqual(Object.keys(wire.result).sort(), ['fileEffects', ...(kind === 'confirmed' ? ['id'] : []), 'kind', 'messageState']);
  return wire;
}

test('LAF1/LAF2/LAF4 K.routes: complete bounded native frames, early representation admission and original-byte comparison', async (t) => {
  const f = await deskLoopback(t, { commands: 'local-compose', create: true });
  const { root, other, restricted, createPaths } = f.commands!;
  const token = f.tokens.reviewer, path = createPaths!.shared;
  const grant = await f.createGrant(path, token);
  const needs = [root.id, restricted.id, other.id];
  const intent = { text: '🙂'.repeat(5_000), noSync: false, needs };
  const prepare = { phase: 'prepare', intent } as const;
  const original = [binaryFixture(4_194_303, 1), binaryFixture(4_194_304, 2),
    ...Array.from({ length: 8 }, (_, i) => binaryFixture(1, i, ` ${i}.txt `, 'image/png'))];
  const frame = commandFrame(grant.context, prepare, original);
  const incoming = Promise.withResolvers<Response>();
  const req = request(f.origin + path, { method: 'POST', headers: { origin: f.origin, 'x-desk-csrf': grant.csrf,
    cookie: `${deskSessionCookie}=${token}`, 'content-type': 'application/octet-stream' } }, (res) => {
    const chunks: Buffer[] = [];
    res.on('data', (chunk: Buffer) => chunks.push(chunk));
    res.on('end', () => incoming.resolve(new Response(Buffer.concat(chunks), { status: res.statusCode!, headers: res.headers as HeadersInit })));
    res.on('error', incoming.reject);
  });
  req.on('error', incoming.reject);
  try {
    const metadataEnd = 4 + frame.readUInt32BE(0);
    let prior = 0, boundary = metadataEnd;
    const cuts = [1, 3, 4, 17, metadataEnd - 1];
    for (const { size } of original) {
      boundary += size;
      cuts.push(boundary - 1, boundary);
    }
    for (const end of cuts) {
      if (end <= prior) continue;
      if (!req.write(frame.subarray(prior, end))) await once(req, 'drain');
      prior = end;
      await turn();
    }
    req.end();
    const { submissionId } = await fileWire(await incoming.promise, 'prepared');
    await f.joinCommands();
    const admitted = f.requests.at(-1)!;
    assert.deepEqual(admitted.ownership?.map(({ event }) => event), ['lane', 'reserved', 'allocated', 'captured', 'installed', 'settled']);
    assert.deepEqual(f.writeCalls, []);
    const send = { phase: 'send', submissionId, intent } as const;
    const reconcile = { phase: 'reconcile', submissionId } as const;
    const noWork = () => {
      assert.deepEqual(f.requests.at(-1)?.operations, []);
      assert.equal(f.requests.at(-1)?.commandOps, undefined);
    };
    await assertCommandWire(await f.postCommand(path, token, grant, send), 404, { kind: 'denied' });
    noWork();
    await fileWire(await f.postCommand(path, token, grant, reconcile), 'idle-dispatchable', submissionId);
    for (const [files, otherIntent] of [
      [[binaryFixture(original[0]!.size, 9), ...original.slice(1)], intent],
      [[original[1]!, original[0]!, ...original.slice(2)], intent],
      [original, { ...intent, noSync: true }],
    ] as const) {
      await fileWire(await f.postFileCommand(path, token, grant, { ...send, intent: otherIntent }, files), 'changed', submissionId);
      assert.deepEqual(f.requests.at(-1)?.commandOps, [{ kind: 'me' }], 'only the protected result writer was observed');
    }
    const malformed = [
      commandFrame(grant.context, send, original).subarray(0, -1),
      Buffer.concat([commandFrame(grant.context, send, original), Buffer.from([0])]),
      commandFrame(grant.context, send, [binaryFixture(1), binaryFixture(4_194_305)]),
      commandFrame(grant.context, send, [...original, binaryFixture(1)]),
      commandFrame(grant.context, { ...send, intent: { ...intent, text: intent.text + 'x' } }, [binaryFixture(1)]),
    ];
    for (const body of malformed) {
      await assertCommandWire(await f.postFileCommand(path, token, grant, send, original, { body }), 503, { kind: 'unavailable' }, { unreadFrame: true });
      assert.equal(f.requests.at(-1)?.command, undefined);
      assert(!f.requests.at(-1)?.ownership?.some(({ event }) => event === 'allocated'));
      noWork();
    }
    const foreign = await f.createGrant(path, f.tokens.otherReviewer);
    await assertCommandWire(await f.postFileCommand(path, f.tokens.otherReviewer, foreign, send, original), 404, { kind: 'denied' });
    noWork();
    assert.deepEqual(f.writeCalls, []);
    const carrying = await fileWire(await f.postFileCommand(path, token, grant, send, original), 'confirmed', submissionId);
    const message = (await f.sdk.thread(carrying.result.id!)).message;
    assert.deepEqual([message.text, message.noSync, message.task?.needs], [intent.text, intent.noSync, needs]);
    assert.deepEqual(message.attachments, carrying.result.fileEffects.map(({ attachment }) => attachment));
    for (const [i, file] of original.entries()) {
      const attached = message.attachments![i]!;
      assert.deepEqual(Buffer.from(await (await f.sdk.download(attached.id)).arrayBuffer()), file.bytes);
      if (i >= 2) assert.deepEqual([attached.name, attached.type], [file.name.trim(), 'image/png']);
    }
    const text = await createWire(await f.postCommand(path, token, grant, prepare), 'prepared', f.requests.at(-1)!, path, grant.context);
    const opposite = { ...send, submissionId: text.submissionId! };
    await assertCommandWire(await f.postFileCommand(path, token, grant, opposite, [binaryFixture(1)]), 503, { kind: 'unavailable' });
    assert(f.requests.at(-1)?.ownership?.some(({ event }) => event === 'captured'));
    noWork();
    assert.deepEqual(f.writeCalls, [...Array<string>(10).fill('upload'), 'createTask']);
    t.diagnostic(JSON.stringify({ bytes: original.map(({ size }) => size), carrying: message.id, ingress: admitted.ownership }));
  } finally { req.destroy(); }
});

test('LAF3/LAF5 K.routes: entered upload uncertainty invalidates a held JSON candidate without a new witness', async (t) => {
  const f = await deskLoopback(t, { commands: 'local-compose' });
  const { other } = f.commands!;
  const token = f.tokens.reader, path = `${other.path}/replies`, grant = await f.replyGrant(other.path);
  const intent = { text: 'Unknown slot, no message', noSync: true };
  const files = [binaryFixture(3, 1), binaryFixture(3, 2), binaryFixture(3, 3)];
  const { submissionId } = await fileWire(await f.postFileCommand(path, token, grant, { phase: 'prepare', intent }, files), 'prepared');
  const send = { phase: 'send', submissionId, intent } as const;
  const reconcile = { phase: 'reconcile', submissionId } as const;
  const enteredUpload = f.pauseCommand('upload', (trace) => trace.commandOps?.filter(({ kind }) => kind === 'upload').length === 2);
  f.changeCommandFault(({ kind }, trace) => {
    if (kind === 'upload' && trace.commandOps?.filter((op) => op.kind === 'upload').length === 2)
      throw new Error('Lost real second upload ACK');
  });
  const winner = f.postFileCommand(path, token, grant, send, files);
  const staging = f.holdFileResult(({ command }) => command?.phase === 'reconcile');
  let check: Promise<Response> | undefined;
  try {
    const sending = await entered(enteredUpload);
    await assertCommandWire(await f.postFileCommand(path, token, grant, send, files), 503, { kind: 'unavailable' }, { unreadFrame: true });
    assert.equal(f.requests.at(-1)?.command, undefined);
    await assertCommandWire(await f.postCommand(path, token, grant, send), 404, { kind: 'denied' });
    assert.deepEqual(f.requests.at(-1)?.operations, []);
    check = f.postCommand(path, token, grant, reconcile);
    const { wire, request: checking } = await entered(staging);
    const busy = JSON.parse(wire.bytes.toString('utf8')).result;
    assert.equal(busy.kind, 'busy');
    assert.deepEqual(busy.fileEffects.map(({ state }: { state: string }) => state), ['acknowledged', 'invoked', 'not-invoked']);
    assert.equal(checking.nativeCommitted, undefined);
    enteredUpload.release();
    // Reconcile superseded the send witness, even though the real entered upload settled.
    await assertCommandWire(await winner, 503, { kind: 'unavailable' });
    staging.release();
    await assertCommandWire(await check, 503, { kind: 'unavailable' });
    assert.equal(checking.nativeCommitted, undefined);
    assert.deepEqual(sending.commandOps?.filter(({ kind }) => kind === 'upload').length, 2);
    f.changeCommandFault();
    for (const response of [() => f.postCommand(path, token, grant, reconcile), () => f.postFileCommand(path, token, grant, send, files)]) {
      const settled = await fileWire(await response(), 'files-unresolved', submissionId);
      assert.deepEqual(settled.result.fileEffects.map(({ state }) => state), ['acknowledged', 'uncertain', 'not-invoked']);
      assert.deepEqual(settled.result.fileEffects[1], { slot: 1, state: 'uncertain' });
    }
    assert.deepEqual(f.writeCalls, ['upload', 'upload']);
  } finally { enteredUpload.release(); staging.release(); await Promise.allSettled([winner, check]); }
});

for (const bound of ['count', 'bytes'] as const) {
  test(`LAF8 D21 K.routes: ${bound} saturation retains originals and joins separate old-owner result borrowers`, async (t) => {
    const f = await deskLoopback(t, { commands: 'local-compose' });
    const { other, root } = f.commands!;
    const token = f.tokens.reader, path = `${other.path}/replies`;
    const grant = await f.replyGrant(other.path), rootGrant = await f.replyGrant(root.path);
    const intent = { text: 'One original against the fixed pool', noSync: true };
    const prepare = { phase: 'prepare', intent } as const;
    const files = bound === 'count' ? [binaryFixture(1)] : Array.from({ length: 10 }, () => binaryFixture(4_194_304));
    const count = bound === 'count' ? 8 : 2;
    const size = files.reduce((sum, file) => sum + file.size, 0);
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
      const endpoint = i === 1 ? `${root.path}/replies` : path;
      ids.push((await fileWire(await f.postFileCommand(endpoint, token, i === 1 ? rootGrant : grant, prepare, files), 'prepared')).submissionId);
      await f.joinCommands();
    }
    const full = { event: 'installed', size, count, bytes: count * size };
    assert.deepEqual(f.requests.at(-1)?.ownership?.find(({ event }) => event === 'installed'), full);
    const refused = async (next: typeof grant) => {
      await assertCommandWire(await f.postFileCommand(path, token, next, prepare, [binaryFixture(1)]), 503, { kind: 'unavailable' }, { unreadFrame: true });
      await turn();
      const trace = f.requests.at(-1)!;
      assert.deepEqual(trace.ownership?.map(({ event }) => event), ['lane', 'settled']);
      assert.equal(trace.command, undefined);
      assert.deepEqual(trace.operations, []);
    };
    await refused(grant);
    const send = { phase: 'send', submissionId: ids[0]!, intent } as const;
    const changed = [...files];
    changed[0] = binaryFixture(files[0]!.size, 3);
    await fileWire(await f.postFileCommand(path, token, grant, send, changed), 'changed', ids[0]);
    await fileWire(await f.postFileCommand(path, token, grant, send, files), 'confirmed', ids[0]);
    assert.equal(f.requests.at(-1)?.ownership?.find(({ event }) => event === 'lane')?.count, count);
    assert(!f.requests.at(-1)?.ownership?.some(({ event }) => event === 'reserved'));
    await refused(grant);
    const first = f.holdFileResult(({ command }) => command?.phase === 'reconcile' && command.submissionId === ids[0]);
    const second = f.holdFileResult(({ command }) => command?.phase === 'reconcile' && command.submissionId === ids[1]);
    const p = f.postCommand(path, token, grant, { phase: 'reconcile', submissionId: ids[0]! });
    const q = f.postCommand(`${root.path}/replies`, token, rootGrant, { phase: 'reconcile', submissionId: ids[1]! });
    try {
      const a = await entered(first), b = await entered(second);
      assert.deepEqual([a.request.nativeCommitted, b.request.nativeCommitted], [undefined, undefined]);
      assert.match(a.wire.bytes.toString(), /"kind":"confirmed"/u);
      assert.match(b.wire.bytes.toString(), /"kind":"idle-dispatchable"/u);
      f.replaceCommandOwner();
      const next = await f.replyGrant(other.path);
      assert(!a.res.destroyed && !b.res.destroyed);
      await refused(next);
      const [initial, final] = bound === 'count' ? [first, second] : [second, first];
      initial.release();
      await assertCommandWire(await (bound === 'count' ? p : q), 404, { kind: 'denied' });
      await refused(next);
      final.release();
      await assertCommandWire(await (bound === 'count' ? q : p), 404, { kind: 'denied' });
      await f.joinCommands();
      assert.deepEqual([a.request.nativeCommitted, b.request.nativeCommitted], [undefined, undefined]);
      const prepared = await fileWire(await f.postFileCommand(path, token, next, prepare, [binaryFixture(1)]), 'prepared');
      assert.notEqual(prepared.submissionId, ids[0]);
      assert.deepEqual(f.requests.at(-1)?.ownership?.find(({ event }) => event === 'installed'),
        { event: 'installed', size: 1, count: 1, bytes: 1 });
      await assertCommandWire(await f.postCommand(path, token, next, { phase: 'reconcile', submissionId: ids[0]! }), 404, { kind: 'denied' });
    } finally { first.release(); second.release(); await Promise.allSettled([p, q]); }
    t.diagnostic(JSON.stringify(full));
  });
}

test('LAF8 K.routes: opening auth, last pre-insertion stop, and an installed but undelivered original', async (t) => {
  const f = await deskLoopback(t, { commands: 'local-compose' });
  const { other } = f.commands!;
  const token = f.tokens.reader, path = `${other.path}/replies`, grant = await f.replyGrant(other.path);
  const prepare = { phase: 'prepare', intent: { text: 'Track precise insertion, not browser receipt', noSync: true } } as const;
  const files = [binaryFixture(128)];
  const staged = f.holdFileResult(({ command }) => command?.phase === 'prepare');
  const initial = f.postFileCommand(path, token, grant, prepare, files);
  let insertionOrdinal = 0;
  try {
    const { request: trace } = await entered(staged);
    insertionOrdinal = trace.auth.length;
    assert(trace.ownership?.some(({ event }) => event === 'installed'));
    assert.equal(trace.nativeCommitted, undefined);
  } finally { staged.release(); await fileWire(await initial, 'prepared'); await f.joinCommands(); }
  for (const [stage, ordinal] of [['opening', 1], ['last insertion lookup', insertionOrdinal]] as const) {
    const hold = f.pauseRequestLookup(({ path: url, method }) => url === path && method === 'POST', ordinal);
    const transport = f.nextCommandTransport();
    const stopping = f.postFileCommand(path, token, grant, prepare, files).then(() => false, () => true);
    try {
      const trace = await entered(hold);
      assert.deepEqual(trace.auth.at(-1)?.stores, ['primary:before']);
      if (stage === 'opening') {
        assert.equal(trace.ownership, undefined);
        assert.equal(trace.command, undefined);
      } else {
        assert.deepEqual(trace.ownership?.map(({ event }) => event), ['lane', 'reserved', 'allocated', 'captured']);
      }
      const res = await transport;
      const close = once(res, 'close');
      res.destroy();
      await close;
      assert(await stopping);
      hold.release();
      await f.joinCommands();
      assert(!trace.ownership?.some(({ event }) => event === 'installed'));
      const releases = trace.ownership?.filter(({ event }) => event === 'released');
      assert.deepEqual(releases, stage === 'opening' ? [] : [{ event: 'released', size: 128, count: 1, bytes: 128 }]);
    } finally { hold.release(); await stopping; }
  }
  const orphan = f.holdFileResult(({ command }) => command?.phase === 'prepare');
  const lost = f.postFileCommand(path, token, grant, prepare, files).then(() => false, () => true);
  try {
    const { request: trace, res } = await entered(orphan);
    assert.deepEqual(trace.ownership?.find(({ event }) => event === 'installed'), { event: 'installed', count: 2, size: 128, bytes: 256 });
    const close = once(res, 'close');
    res.destroy();
    await close;
    assert(await lost);
    const refused = await f.postFileCommand(path, token, grant, prepare, files);
    await assertCommandWire(refused, 503, { kind: 'unavailable' }, { unreadFrame: true });
    orphan.release();
    await f.joinCommands();
    assert.equal(trace.nativeCommitted, undefined);
    assert.deepEqual(trace.ownership?.at(-1), { event: 'settled', count: 2, size: 0, bytes: 256 });
    await fileWire(await f.postFileCommand(path, token, grant, prepare, files), 'prepared');
    assert.deepEqual(f.requests.at(-1)?.ownership?.find(({ event }) => event === 'installed'),
      { event: 'installed', count: 3, size: 128, bytes: 384 });
  } finally { orphan.release(); await lost; }
  assert.deepEqual(f.writeCalls, []);
});

for (const letter of ['acknowledged', 'rejected'] as const) {
  test(`LAF8 K.routes: retired old ${letter} upload owns the sole framed lane until actual foreground settlement`, async (t) => {
    const f = await deskLoopback(t, { commands: 'local-compose' });
    const { other } = f.commands!;
    const token = f.tokens.reader, path = `${other.path}/replies`, grant = await f.replyGrant(other.path);
    const intent = { text: 'The entered old upload remains owned', noSync: true };
    const prepare = { phase: 'prepare', intent } as const;
    const files = [binaryFixture(2), binaryFixture(3)];
    const { submissionId } = await fileWire(await f.postFileCommand(path, token, grant, prepare, files), 'prepared');
    const hold = f.pauseCommand('upload', ({ command }) => command?.submissionId === submissionId);
    if (letter === 'rejected') f.changeCommandFault(({ kind }) => { if (kind === 'upload') throw new Error('Lost entered storage ACK'); });
    const transport = f.nextCommandTransport();
    const winner = f.postFileCommand(path, token, grant, { phase: 'send', submissionId, intent }, files).then(() => false, () => true);
    try {
      const trace = await entered(hold);
      const res = await transport;
      const closed = once(res, 'close');
      res.destroy();
      await closed;
      assert(await winner);
      f.replaceCommandOwner();
      const next = await f.replyGrant(other.path);
      await assertCommandWire(await f.postFileCommand(path, token, next, prepare, files), 503, { kind: 'unavailable' }, { unreadFrame: true });
      assert.deepEqual(f.requests.at(-1)?.ownership?.map(({ event }) => event), ['settled']);
      assert.deepEqual(f.writeCalls, ['upload']);
      hold.release();
      await f.joinCommands();
      assert.equal(trace.nativeCommitted, undefined);
      assert(!trace.commandOps?.some(({ kind }) => kind === 'reply' || kind === 'posted'));
      assert.equal(trace.commandOps?.filter(({ kind }) => kind === 'upload').length, 1);
      await fileWire(await f.postFileCommand(path, token, next, prepare, files), 'prepared');
      assert.deepEqual(f.requests.at(-1)?.ownership?.find(({ event }) => event === 'installed'),
        { event: 'installed', count: 1, size: 5, bytes: 5 });
    } finally { hold.release(); await winner; }
  });
}

test('LAF8 D21 K.routes: actual successor installs with old JSON borrower and headroom; old join returns only old credit', async (t) => {
  const f = await deskLoopback(t, { commands: 'local-compose' });
  const { other } = f.commands!;
  const path = `${other.path}/replies`, token = f.tokens.reader, grant = await f.replyGrant(other.path);
  const intent = { text: 'Headroom is shared while an old file result drains', noSync: true };
  const prepare = { phase: 'prepare', intent } as const;
  const [first, second, replacement] = [1_048_576, 2_097_152, 4_194_304].map((size) => [binaryFixture(size)]);
  const original = await fileWire(await f.postFileCommand(path, token, grant, prepare, first!), 'prepared');
  await fileWire(await f.postFileCommand(path, token, grant, prepare, second!), 'prepared');
  await fileWire(await f.postFileCommand(path, token, grant, { phase: 'send', submissionId: original.submissionId, intent }, first!),
    'confirmed', original.submissionId);
  const hold = f.holdFileResult(({ command }) => command?.phase === 'reconcile');
  const check = f.postCommand(path, token, grant, { phase: 'reconcile', submissionId: original.submissionId });
  try {
    const { request: old } = await entered(hold);
    assert.equal(old.commandOps?.at(-1)?.kind, 'receipt');
    f.replaceCommandOwner();
    const next = await f.replyGrant(other.path);
    const prepared = await fileWire(await f.postFileCommand(path, token, next, prepare, replacement!), 'prepared');
    assert.deepEqual(f.requests.at(-1)?.ownership?.find(({ event }) => event === 'installed'),
      { event: 'installed', size: 4_194_304, count: 3, bytes: 7_340_032 });
    hold.release();
    await assertCommandWire(await check, 404, { kind: 'denied' });
    await f.joinCommands();
    assert.equal(old.nativeCommitted, undefined);
    const releases = f.requests.flatMap(({ ownership }) => ownership?.filter(({ event }) => event === 'released') ?? []);
    assert.deepEqual(releases, [{ event: 'released', size: 1_048_576, count: 2, bytes: 6_291_456 },
      { event: 'released', size: 2_097_152, count: 1, bytes: 4_194_304 }]);
    f.publishConnect();
    const still = await f.replyGrant(other.path);
    assert.deepEqual(still, next);
    await fileWire(await f.postCommand(path, token, still, { phase: 'reconcile', submissionId: prepared.submissionId }),
      'idle-dispatchable', prepared.submissionId);
    await fileWire(await f.postFileCommand(path, token, still, { phase: 'send', submissionId: prepared.submissionId, intent }, replacement!),
      'confirmed', prepared.submissionId);
    assert.deepEqual(f.requests.at(-1)?.ownership?.at(-1), { event: 'settled', size: 0, count: 1, bytes: 4_194_304 });
  } finally { hold.release(); await check; }
});

async function nameGrant(response: Response) {
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-security-policy') ?? '', /connect-src 'self';.*form-action 'none'/u);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const html = await response.text();
  const match = /data-csrf="([^"]+)" data-settings-id="([^"]+)" data-revision="([1-9]\d*)"/u.exec(html);
  assert(match);
  return { csrf: match[1]!, settingsId: match[2]!, revision: match[3]! };
}

type RenameFixture = Awaited<ReturnType<typeof deskLoopback>>;
function postName(f: RenameFixture, path: string, { csrf, settingsId, revision }: Awaited<ReturnType<typeof nameGrant>>,
  displayName: string, token = f.tokens.reviewer, init?: RequestInit) {
  return f.get(path, token, { method: 'POST', body: JSON.stringify({ settingsId, revision, displayName }), ...init,
    headers: { origin: f.origin, 'x-desk-csrf': csrf, 'content-type': 'application/json',
      ...Object.fromEntries(new Headers(init?.headers)) } });
}

async function nameWire(response: Response, status: number, kind: string) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(await response.text(), JSON.stringify({ kind, complete: 'desk-space-name:v1' }) + '\n');
}

test('D-3.a K.routes: warm projection keeps canonical paths, Board facts and create/reply grants', async (t) => {
  const f = await deskLoopback(t, { rename: true, commands: 'local-compose', create: true, connect: true, agents: true });
  const s = f.settings!;
  const { reader, reviewer, audience } = f.tokens;
  const { shared, empty, restricted } = f.spaces;
  const path = `${f.urls.shared}/settings`;
  const missing = await responseView(await f.get('/absent', reviewer));
  const root = s.root;
  const facts = () => f.sdk.thread(root.id, { after: root.id });
  const beforeBoard = await facts();
  const before = await s.read(shared.id);
  const sibling = await s.read(restricted.id, reviewer);
  assert(before.kind === 'present' && sibling.kind === 'present');
  assert(before.value.template && sibling.value.template === null);
  const originalPublication = f.currentPublication();
  const html = async (path: string, token = reader) => {
    const response = await f.get(path, token);
    assert.equal(response.status, 200, path);
    return response.text();
  };
  for (const p of ['/', f.urls.shared, root.path]) assert((await html(p)).includes(shared.title));
  assert.match(await html(f.urls.shared, reviewer), /href="\/spaces\/work\/settings">空间设置/u);
  assert.doesNotMatch(await html(f.urls.shared), /\/settings|空间设置/u);
  const grant = await nameGrant(await f.get(path, reviewer));
  const next = '  协作 <测试> & "双引号"  ';
  const escaped = '  协作 &lt;测试&gt; &amp; &quot;双引号&quot;  ';
  await nameWire(await postName(f, path, grant, next), 200, 'saved');
  const after = await s.read(shared.id);
  assert(after.kind === 'present');
  assert.deepEqual(after.value, { ...before.value, displayName: next, revision: before.value.revision + 1n });
  const peer = await s.read(restricted.id, reviewer);
  assert(peer.kind === 'present');
  assert.deepEqual(peer.value, sibling.value);
  assert.deepEqual(await facts(), beforeBoard);
  assert.deepEqual(f.writeCalls, []);
  assert.equal(f.currentPublication(), originalPublication);

  const home = await html('/?space=work');
  assert.match(home, /<title>首页 · Board Desk<\/title>/u);
  assert(home.includes(`<option value="work" selected>${escaped}</option>`));
  assert(home.includes(`href="${root.path}"`));
  assert(home.includes(`${escaped} · 补充说明：真实等待请求`), 'create prerequisite keeps root label and new space title');
  assert(home.includes(`>${escaped}</option>`));
  assert(home.includes('data-space="work"') && home.includes('data-path="/spaces/work/requests"'));
  assert(home.includes(`<p class="meta">${escaped} · `), 'warm Board cards use the configured name');
  assert.doesNotMatch(home, /产品请求|受限盘点空间|<测试>/u);
  const space = await html(f.urls.shared);
  assert(space.includes(`<h1 tabindex="-1">${escaped}</h1>`) && space.includes(`<p class="meta">${escaped} · `));
  const detail = await html(root.path);
  assert(detail.includes(`<h1>补充说明：真实等待请求</h1>`));
  assert(detail.includes(`href="${f.urls.shared}">返回${escaped}</a>`));
  assert(detail.includes(`<dd>${escaped}</dd>`));
  assert.equal((await f.replyGrant(root.path)).context.length, 64);
  assert((await html(f.urls.sharing, audience)).includes(`对应空间：${escaped}`));
  assert.deepEqual(await responseView(await f.get(f.urls.sharing, reviewer)), missing);
  const agents = f.agents!;
  assert((await html(agents.urls.assistants, agents.tokens.list)).includes(`${escaped} · local supplied observation`));
  assert.deepEqual(await responseView(await f.get(agents.urls.assistants, agents.tokens.technical)), missing);
  assert.deepEqual(await responseView(await f.get(`/spaces/${encodeURIComponent(next)}`, reader)), missing);
  assert((await html(f.urls.empty)).includes(`<h1 tabindex="-1">${empty.id}</h1>`));
  assert.deepEqual(await responseView(await f.get(`${f.urls.empty}/settings`, reviewer)), missing);
  assert.deepEqual(await responseView(await f.get(`${path}?saved=1`, reviewer)), missing);
});

test('D-3.a K.routes: activated navigation only names exact Board-witnessed channels', async (t) => {
  const f = await deskLoopback(t, { rename: true });
  const s = f.settings!;
  const { reviewer } = f.tokens;
  const { shared, restricted } = f.spaces;
  const missing = await responseView(await f.get('/absent', reviewer));
  const settings = `${f.urls.shared}/settings`;
  const sibling = await s.read(restricted.id, reviewer);
  assert(sibling.kind === 'present');
  const pages = ['/?space=work', f.urls.shared, settings, s.root.path];
  for (const path of pages) {
    const page = await responseView(await f.get(path, reviewer));
    assert.equal(page.status, 200, path);
    assert(page.html.includes(sibling.value.displayName), path);
  }
  const detail = f.requests.at(-1)!;
  assert.equal(detail.operations[0]?.channel, shared.id);
  assert(detail.operations.some(({ kind, channel }) => kind === 'poll' && channel === restricted.id));
  assert(detail.operations.some(({ kind, rootId }) => kind === 'detail' && rootId === s.root.id));
  assert.equal(detail.operations.filter(({ kind, rootId }) => kind === 'detail' && rootId === s.root.id).length, 1);
  assert.doesNotMatch((await f.get(f.urls.shared, reviewer).then((r) => r.text())), new RegExp(f.urls.secret, 'u'));
  f.denyChannel(restricted.id);
  for (const path of pages) {
    const page = await responseView(await f.get(path, reviewer));
    assert.equal(page.status, 200, path);
    assert(page.html.includes(shared.title), path);
    assert(!page.html.includes(sibling.value.displayName) && !page.html.includes(f.urls.restricted), path);
  }
  assert.deepEqual(await responseView(await f.get(f.urls.restricted, reviewer)), missing);
  assert(f.requests.at(-1)!.operations.every(({ channel }) => channel === restricted.id));
  f.denyChannel(undefined);
  f.setSummaryReader((query) => query?.channel === restricted.id
    ? Promise.reject(new Error('private sibling read fault')) : f.sdk.threads(query));
  for (const path of pages) {
    const page = await responseView(await f.get(path, reviewer));
    assert.equal(page.status, 503, path);
    assert(!page.html.includes(shared.title) && !page.html.includes(sibling.value.displayName), path);
    assert.doesNotMatch(page.html, /private sibling read fault|主导航/u);
  }
});

test('D-3.a K.routes: a held Board read distinguishes refreshed settings admission from actual withdrawal', async (t) => {
  const f = await deskLoopback(t, { rename: true });
  const { reader } = f.tokens;
  const { shared } = f.spaces;
  const missing = await responseView(await f.get('/absent', reader));
  const row = await f.settings!.read(shared.id);
  assert(row.kind === 'present');
  for (const [path, withdraw] of [[f.urls.shared, false], ['/', false], [f.urls.shared, true]] as const) {
    const hold = f.pauseRead(shared.id, (trace) => trace.path === path);
    const pending = f.get(path, reader);
    try {
      await entered(hold);
      if (withdraw) f.revokeReaderAudience(shared.id);
      else f.publishConnect();
    } finally { hold.release(); }
    const response = await responseView(await pending);
    const { operations } = f.requests.at(-1)!;
    assert(operations.some(({ kind }) => kind === 'poll'));
    assert(operations.every(({ channel }) => channel === shared.id), 'old read must stop before the next channel');
    if (withdraw) assert.deepEqual(response, missing);
    else {
      assert.equal(response.status, 503);
      assert.match(response.html, /暂时无法读取/u);
      assert(!response.html.includes(row.value.displayName));
      assert.doesNotMatch(response.html, /主导航|data-context|data-csrf|desk-home-complete/u);
    }
    const fresh = await responseView(await f.get(path, reader));
    if (withdraw) assert.deepEqual(fresh, missing);
    else { assert.equal(fresh.status, 200); assert(fresh.html.includes(row.value.displayName)); }
  }
});

test('D-3.a K.routes: a rename stops before Board entry when its authenticated opening is superseded', async (t) => {
  const f = await deskLoopback(t, { rename: true });
  const s = f.settings!;
  const { reader, reviewer } = f.tokens;
  const id = f.spaces.shared.id;
  const path = `${f.urls.shared}/settings`;
  const missing = await responseView(await f.get('/absent', reviewer));
  const initial = await s.read(id, reader);
  assert(initial.kind === 'present');
  for (const withdraw of [false, true]) {
    const grant = await nameGrant(await f.get(path, reviewer));
    const hold = f.pauseRequestLookup((trace) => trace.path === path && trace.method === 'POST', 2);
    const pending = postName(f, path, grant, '未写入的新名称');
    try {
      await entered(hold);
      if (withdraw) s.demoteAdmin();
      else f.publishConnect();
    } finally { hold.release(); }
    if (withdraw) assert.deepEqual(await responseView(await pending), missing);
    else await nameWire(await pending, 503, 'unavailable');
    const trace = await hold.entered;
    assert.deepEqual(trace.auth.map(({ token }) => token), [reviewer, reviewer]);
    assert.deepEqual(trace.operations, [], 'a stale opening cannot reacquire with the successor');
    const after = await s.read(id, reader);
    assert(after.kind === 'present');
    assert.deepEqual(after.value, initial.value);
    const fresh = await f.get(path, reviewer);
    if (withdraw) assert.deepEqual(await responseView(fresh), missing);
    else assert.deepEqual(await nameGrant(fresh), grant);
  }
  assert.deepEqual(f.writeCalls, []);
});

test('D-3.a K.routes: retry reacquisition cannot outlive the original cookie or publication', async (t) => {
  for (const change of ['session', 'publication'] as const) {
    const f = await deskLoopback(t, { rename: true });
    const s = f.settings!;
    const { reader, reviewer } = f.tokens;
    const id = f.spaces.shared.id;
    const path = `${f.urls.shared}/settings`;
    const initial = await s.read(id);
    assert(initial.kind === 'present');
    const missing = await responseView(await f.get('/absent', reviewer));
    const grant = await nameGrant(await f.get(path, reviewer));
    const board = f.pauseRead(id, (trace) => trace.path === s.root.path);
    const detail = f.get(s.root.path, reader);
    const waiting = s.observeOpeningPost();
    let pending: Promise<Response>;
    try {
      await entered(board);
      pending = postName(f, path, grant, '等待其他读取时已撤回');
      await entered({ entered: waiting });
      const trace = await waiting;
      assert.deepEqual(trace.operations, []);
      if (change === 'session') await f.auth.revokeSession(reviewer);
      else f.publishConnect(); // same policy and settings snapshot, different Board publication
    } finally { board.release(); }
    const result = await pending;
    if (change === 'session') assert.deepEqual(await responseView(result), missing);
    else await nameWire(result, 503, 'unavailable');
    assert.equal((await detail).status, change === 'session' ? 200 : 503);
    const trace = await waiting;
    assert.deepEqual(trace.operations, [], 'old rename must not start a new Board acquisition');
    assert.deepEqual(trace.auth.map(({ token }) => token), [reviewer, reviewer, reviewer]);
    const readBack = await s.read(id);
    assert(readBack.kind === 'present');
    assert.deepEqual(readBack.value, initial.value);
    assert.deepEqual(f.writeCalls, []);
  }
});

test('D-3.a K.routes: actual CAS conflict with a superseded Board witness is opaque no-effect', async (t) => {
  const f = await deskLoopback(t, { rename: true });
  const s = f.settings!;
  const id = f.spaces.shared.id;
  const path = `${f.urls.shared}/settings`;
  const grant = await nameGrant(await f.get(path, f.tokens.reviewer));
  const row = await s.read(id);
  assert(row.kind === 'present');
  const hold = s.pause('before', 'edit');
  const pending = postName(f, path, grant, '不可覆盖独立的变更');
  const displayName = '独立设置编辑';
  try {
    await entered(hold);
    assert.equal((await s.edit(id, row.value, { schemaVersion: 1, displayName, template: row.value.template })).kind, 'edited');
    const refreshed = await responseView(await f.get(f.urls.shared, f.tokens.reader));
    assert.equal(refreshed.status, 200);
    assert(refreshed.html.includes(displayName));
  } finally { hold.release(); }
  await nameWire(await pending, 503, 'unavailable');
  const after = await s.read(id);
  assert(after.kind === 'present');
  assert.deepEqual(after.value, { ...row.value, displayName, revision: row.value.revision + 1n });
  assert.deepEqual(f.writeCalls, []);
});

test('D-3.a K.routes: same-revision forms race on real CAS; foreign and remove/reinsert refs stay retired', async (t) => {
  const f = await deskLoopback(t, { rename: true });
  const { reviewer } = f.tokens;
  const s = f.settings!;
  const { shared, restricted } = f.spaces;
  const path = `${f.urls.shared}/settings`;
  const other = `${f.urls.restricted}/settings`;
  const a = await nameGrant(await f.get(path, reviewer));
  const b = await nameGrant(await f.get(path, reviewer));
  assert.deepEqual(a, b);
  const opening = f.pauseRead(shared.id);
  let winning: Promise<Response>;
  const hold = s.pause('before', 'edit');
  const slow = postName(f, path, a, '不能覆盖后来的保存');
  try {
    await entered(opening);
    const waiting = s.observeOpeningPost();
    winning = postName(f, path, b, '真实赢家');
    await entered({ entered: waiting });
    assert.deepEqual((await waiting).operations, [], 'both forms share the current Board witness');
    opening.release();
    await entered(hold);
    await nameWire(await winning, 200, 'saved');
  } finally { opening.release(); hold.release(); }
  await nameWire(await slow, 409, 'conflict');
  const winner = await s.read(shared.id);
  assert(winner.kind === 'present');
  assert.equal(winner.value.displayName, '真实赢家');
  assert.equal(winner.value.revision, BigInt(a.revision) + 1n);
  const foreign = await nameGrant(await f.get(other, reviewer));
  await nameWire(await postName(f, path, foreign, '外部引用不可覆盖'), 409, 'conflict');
  const target = await s.read(restricted.id, reviewer);
  assert(target.kind === 'present' && target.value.template === null);
  assert.equal((await s.remove(restricted.id, target.value)).kind, 'removed');
  await nameWire(await postName(f, other, foreign, '不插入'), 409, 'conflict');
  assert.equal((await s.read(restricted.id, reviewer)).kind, 'absent');
  await s.insert([{ id: restricted.id, value: { displayName: restricted.title, schemaVersion: 1, template: null } }]);
  const fresh = await nameGrant(await f.get(other, reviewer));
  assert.equal(fresh.revision, foreign.revision);
  const independent = await deskLoopback(t, { rename: true });
  const instance = await nameGrant(await independent.get(`${independent.urls.restricted}/settings`, independent.tokens.reviewer));
  assert.equal(instance.revision, fresh.revision);
  assert.notEqual(instance.settingsId, fresh.settingsId);
  await nameWire(await postName(f, other, { ...fresh, settingsId: instance.settingsId }, '外部实例不可覆盖'), 409, 'conflict');
  assert.notEqual(fresh.settingsId, foreign.settingsId);
  await nameWire(await postName(f, other, foreign, 'ABA 不可覆盖'), 409, 'conflict');
  await nameWire(await postName(f, other, fresh, '重建后的新名称'), 200, 'saved');
  const after = await s.read(restricted.id, reviewer);
  assert(after.kind === 'present');
  assert.deepEqual(after.value, { ...target.value, settingsId: fresh.settingsId, revision: 2n, displayName: '重建后的新名称' });
  assert.deepEqual(f.writeCalls, []);
});

test('D-3.a K.routes: private ingress, wrong CSRF and realm never disclose conflict or write', async (t) => {
  const quiet = await deskLoopback(t);
  assert.doesNotMatch(await (await quiet.get(quiet.urls.shared, quiet.tokens.reviewer)).text(), /空间设置/u);
  assert.equal((await quiet.get(`${quiet.urls.shared}/settings`, quiet.tokens.reviewer)).status, 404);
  const f = await deskLoopback(t, { rename: true });
  const { reader, reviewer, otherIssuer } = f.tokens;
  const s = f.settings!;
  const id = f.spaces.shared.id;
  const path = `${f.urls.shared}/settings`;
  const grant = await nameGrant(await f.get(path, reviewer));
  const missing = await responseView(await f.get('/absent', reviewer));
  const before = await s.read(id);
  assert(before.kind === 'present');
  const readOnlyCsrf = await f.auth.csrfToken(reader, 'space.configure');
  const replyCsrf = await f.auth.csrfToken(reviewer, 'reply');
  assert(readOnlyCsrf && replyCsrf);
  for (const token of [reader, otherIssuer, f.wrongScopeToken, undefined])
    assert.deepEqual(await responseView(await f.get(path, token)), missing);
  const stale = { ...grant, revision: '9' };
  for (const [token, csrf, headers] of [
    [reader, readOnlyCsrf, {}], [reviewer, replyCsrf, {}], [otherIssuer, grant.csrf, {}],
    [f.wrongScopeToken!, grant.csrf, {}], [reviewer, grant.csrf, { origin: 'http://localhost' }],
    [reviewer, grant.csrf, { 'content-type': 'text/plain' }], [reviewer, grant.csrf, { 'content-encoding': 'gzip' }],
    [reviewer, grant.csrf, { 'x-desk-csrf': `${grant.csrf}, ${grant.csrf}` }],
  ] as const) assert.deepEqual(await responseView(await postName(f, path, { ...stale, csrf }, '禁止的修改', token, { headers })), missing);
  const valid = { settingsId: grant.settingsId, revision: grant.revision, displayName: '合法的名称' };
  for (const body of [
    JSON.stringify({ ...valid, actor: 'reviewer' }), JSON.stringify({ ...valid, template: null }),
    JSON.stringify({ ...valid, revision: 1 }), JSON.stringify({ ...valid, revision: '01' }),
    JSON.stringify({ ...valid, revision: '9223372036854775808' }),
    ...['', '\n', 'name\rhere', '\0', '\uD800', 'x'.repeat(20_000)].map((displayName) => JSON.stringify({ ...valid, displayName })),
    JSON.stringify(valid).replace('{', '{"display\\u004eame":1,'), JSON.stringify(valid).slice(0, -1),
    Buffer.from([0xc0, 0xaf]),
  ]) await nameWire(await postName(f, path, grant, '不写入', reviewer, { body }), 400, 'invalid');
  const after = await s.read(id);
  assert(after.kind === 'present');
  assert.deepEqual(after.value, before.value);
  assert.throws(() => s.bindToWrongSource(), /Mismatched Desk settings source/u);
  assert.deepEqual(await nameGrant(await f.get(path, reviewer)), grant);
  f.replaceDeliveryOwner();
  assert.deepEqual(await responseView(await f.get(path, reviewer)), missing);
  assert.deepEqual(await responseView(await postName(f, path, grant, '不得带到新来源')), missing);
});

test('D-3.a K.routes: precommit failure versus lost ACK and superseded receipt', async (t) => {
  const f = await deskLoopback(t, { rename: true });
  const { reviewer } = f.tokens;
  const s = f.settings!;
  const id = f.spaces.shared.id;
  const path = `${f.urls.shared}/settings`;
  const start = await s.read(id);
  assert(start.kind === 'present');
  for (const phase of ['before', 'after'] as const) {
    const grant = await nameGrant(await f.get(path, reviewer));
    const hold = s.pause(phase, 'edit', { fail: true });
    const pending = postName(f, path, grant, `审阅者变更：${phase}`);
    try { await entered(hold); } finally { hold.release(); }
    await nameWire(await pending, 503, phase === 'before' ? 'unavailable' : 'unknown');
    const readBack = await s.read(id);
    assert(readBack.kind === 'present');
    assert.deepEqual(readBack.value, phase === 'before' ? start.value : {
      ...start.value, displayName: '审阅者变更：after', revision: start.value.revision + 1n,
    });
  }
  const grant = await nameGrant(await f.get(path, reviewer));
  const committed = s.pause('after', 'edit');
  const post = postName(f, path, grant, '已经提交但读取凭据会过期');
  await entered(committed);
  const receipt = s.pause('after', 'read', { select: ({ method }) => method === 'POST' });
  committed.release();
  try {
    await entered(receipt);
    const sibling = await s.read(f.spaces.restricted.id, reviewer);
    assert(sibling.kind === 'present');
    assert.equal((await s.edit(sibling.value.spaceId, sibling.value,
      { schemaVersion: 1, displayName: '兄弟空间独立变更', template: null })).kind, 'edited');
  } finally { receipt.release(); }
  await nameWire(await post, 503, 'unknown');
  const end = await s.read(id);
  assert(end.kind === 'present');
  assert.equal(end.value.displayName, '已经提交但读取凭据会过期');
  assert.equal(end.value.revision, start.value.revision + 2n);
  assert.deepEqual(f.writeCalls, []);
});

test('D-3.a K.routes: withdrawal during real transitions separates no effect from committed-withheld', async (t) => {
  const cases = [
    ['session', 'before'], ['eligibility', 'before'], ['admin', 'before'], ['audience', 'before'], ['rights', 'before'],
    ['session', 'after'], ['eligibility', 'after'], ['admin', 'after'], ['audience', 'after'], ['rights', 'after'],
    ['handler', 'before'], ['handler', 'after'], ['publication', 'before'], ['publication', 'after'],
  ] as const;
  for (const [change, phase] of cases) {
    const f = await deskLoopback(t, { rename: true });
    const { reviewer } = f.tokens;
    const s = f.settings!;
    const id = f.spaces.shared.id;
    const path = `${f.urls.shared}/settings`;
    const missing = await responseView(await f.get('/absent', reviewer));
    const initial = await s.read(id);
    assert(initial.kind === 'present');
    const grant = await nameGrant(await f.get(path, reviewer));
    const hold = s.pause(phase, 'edit');
    const name = `撤回：${change} ${phase}`;
    const pending = postName(f, path, grant, name);
    try {
      await entered(hold);
      if (change === 'session') await f.auth.revokeSession(reviewer);
      else if (change === 'eligibility') s.removeAdminMembership();
      else if (change === 'admin') s.demoteAdmin();
      else if (change === 'audience') s.revokeAdminAudience(id);
      else if (change === 'handler') s.replaceHandler();
      else if (change === 'publication') f.publishConnect();
      else {
        f.revokeSourceRead(id);
        assert.deepEqual(await responseView(await f.get(f.urls.shared, f.tokens.reader)), missing);
      }
    } finally { hold.release(); }
    if (change === 'publication') await nameWire(await pending, 503, phase === 'before' ? 'unavailable' : 'unknown');
    else assert.deepEqual(await responseView(await pending), missing, `${change}/${phase}`);
    if (change === 'rights') f.renewBoardWithoutDisplay(); // a new owned rights publication, only after settlement
    const current = await s.read(id);
    assert(current.kind === 'present');
    assert.deepEqual(current.value, phase === 'before' ? initial.value : {
      ...initial.value, displayName: name, revision: initial.value.revision + 1n,
    });
    if (change === 'handler' || change === 'publication') {
      const next = await nameGrant(await f.get(path, reviewer));
      assert.equal(next.settingsId, initial.value.settingsId);
      assert.equal(next.revision, String(current.value.revision));
    }
    assert.deepEqual(f.writeCalls, []);
  }
});

test('D-3.a K.routes: held settings GET never publishes a superseded target/sibling or a withdrawn reader', async (t) => {
  const f = await deskLoopback(t, { rename: true });
  const { reader, reviewer } = f.tokens;
  const s = f.settings!;
  const missing = await responseView(await f.get('/absent', reader));
  for (const space of [f.spaces.shared, f.spaces.restricted]) {
    const row = await s.read(space.id, reviewer);
    assert(row.kind === 'present');
    const hold = s.pause('after', 'read', { select: ({ path }) => path === '/' });
    const pending = f.get('/', reader);
    const name = `新名称 ${space.id}`;
    try {
      await entered(hold);
      assert.equal((await s.edit(space.id, row.value, { schemaVersion: 1, displayName: name, template: row.value.template })).kind,
        'edited');
    } finally { hold.release(); }
    const blocked = await responseView(await pending);
    assert.equal(blocked.status, 503);
    assert.doesNotMatch(blocked.html, /主导航|产品请求|受限盘点空间|新名称|data-context|settings-id|真实等待请求/u);
    const refreshed = await responseView(await f.get('/', reader));
    assert.equal(refreshed.status, 200);
    assert.equal(refreshed.html.includes(name), space === f.spaces.shared);
  }
  const hold = s.pause('after', 'read', { select: ({ path }) => path === f.urls.shared });
  const pending = f.get(f.urls.shared, reader);
  try {
    await entered(hold);
    f.removeReaderMembership();
  } finally { hold.release(); }
  assert.deepEqual(await responseView(await pending), missing);
});

type DependencyFixture = Awaited<ReturnType<typeof deskLoopback>>;
const dependencyCaveat = '仅显示本次成功读取且获准显示的前置请求；未显示不代表没有依赖。状态来自本次 Board 读取，不表示请求已重新排队。';
const dependencyEmpty = '本次没有可显示的前置请求。';
const escapeDependency = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

function dependencyList(html: string) {
  const list = /<section[^>]+aria-labelledby="dependency-heading">([\s\S]*?)<\/section>/u.exec(html)?.[1];
  assert(list);
  assert.match(list, /<h2 id="dependency-heading">前置请求<\/h2>/u);
  assert(list.includes(dependencyCaveat));
  return list;
}

function dependencyRows(html: string) {
  const section = dependencyList(html);
  const rows = Array.from(section.matchAll(
    /<li><a data-read href="([^"]+)">([^<]*)<\/a>\s*<details><summary>([^<]+)<\/summary><p>Board 状态：([^<]+)<\/p><\/details><\/li>/gu),
  ([, path, title, label, state]) => ({ path, title, label, state }));
  assert.equal((section.match(/<li\b/gu) ?? []).length, rows.length);
  assert.doesNotMatch(section, /<ol\b|aria-posinset|aria-setsize|data-(?:count|index|needs)|还有|全部完成/u);
  assert.equal(section.includes(dependencyEmpty), rows.length === 0);
  return rows;
}

async function dependencyRead(f: DependencyFixture, path: string, token = f.tokens.reader) {
  const wire = await responseView(await f.get(path, token));
  assert.equal(wire.status, 200, path);
  assert.match(wire.html, /<title>请求详情 · Board Desk<\/title>[\s\S]*id="protected-surface"/u);
  return wire;
}

function dependencyOpaque(wire: RecoveryWire) {
  assert.equal(wire.status, 503);
  assert.doesNotMatch(wire.html, /主导航|dependency-heading|desk-reply|data-csrf|private upstream/u);
}

const dependencyLabels: Readonly<Record<string, string>> = {
  ready: '待接单', waiting: '排队中', completed: '已完成', failed: '没做成', canceled: '已取消',
};

function dependencyFacts(f: DependencyFixture, { id }: { id: string }) {
  return f.sdk.thread(id, { after: id });
}

async function expectedDependencies(f: DependencyFixture, roots: readonly { id: string; path: string }[]) {
  return Promise.all(roots.map(async (root) => {
    const { message } = await dependencyFacts(f, root);
    assert(!message.deleted && message.task);
    const state = message.task.state;
    return { path: root.path, title: escapeDependency(message.text), label: dependencyLabels[state], state };
  }));
}

test('C-8.a K.routes: ordered readable same- and cross-space links', async (t) => {
  const f = await deskLoopback(t, { dependencies: true });
  const d = f.dependencies!;
  const roots = [d.sameB, d.crossA, d.sameC];
  const before = await dependencyFacts(f, d.ordered);
  assert.deepEqual(before.message.task?.needs, roots.map(({ id }) => id));
  assert.deepEqual(before.replies.map(({ text }) => text), ['依赖请求的第一条历史', '依赖请求的第二条历史']);
  const expected = await expectedDependencies(f, roots);
  assert.deepEqual(expected.map(({ state }) => state), ['completed', 'ready', 'ready']);
  const missing = await responseView(await f.get('/absent', f.tokens.reader));
  for (const token of [f.tokens.reader, f.tokens.reviewer]) {
    const target = await dependencyRead(f, d.ordered.path, token);
    const actual = dependencyRows(target.html);
    assert.deepEqual(actual, expected);
    assert.match(target.html, /依赖请求的第一条历史[\s\S]*依赖请求的第二条历史/u);
    assert(!target.html.includes(d.crossA.title));
    for (const [i, { path, title, label }] of actual.entries()) {
      assert(path && title && label);
      const { html } = await dependencyRead(f, path, token);
      assert(html.includes(`<h1>${title}</h1><span class="chip">${label}</span>`));
      assert.match(html, /需求/u);
      assert(html.includes(`<p class="copy">${title}</p>`));
      assert.equal(path, roots[i]!.path);
    }
    assert.deepEqual(await responseView(await f.get(`${f.urls.shared}/requests/${d.crossA.id}`, token)), missing);
  }
  assert.deepEqual(await dependencyFacts(f, d.ordered), before);
  assert.deepEqual(f.writeCalls, []);
});

test('C-8.a K.routes: concealed sibling reveals no gaps or diagnostics', async (t) => {
  const f = await deskLoopback(t, { dependencies: true });
  const d = f.dependencies!;
  const { restricted } = f.spaces;
  const visible = await expectedDependencies(f, [d.sameB, d.sameC]);
  const all = await expectedDependencies(f, [d.sameB, d.secret, d.sameC]);
  const missing = await responseView(await f.get('/absent', f.tokens.reader));
  function concealed(html: string) {
    assert.deepEqual(dependencyRows(html), visible);
    for (const value of [d.secret.title, d.secret.path, `>${d.secret.id}<`, `"${d.secret.id}"`, '不得泄露的受限需求正文'])
      assert(!html.includes(value), value);
  }
  const review = await dependencyRead(f, d.concealed.path, f.tokens.reviewer);
  assert.deepEqual(dependencyRows(review.html), all);
  assert(!review.html.includes('不得泄露的受限需求正文'));
  const secretPath = dependencyRows(review.html)[1]!.path!;
  assert.match((await dependencyRead(f, secretPath, f.tokens.reviewer)).html, /不得泄露的受限需求正文/u);
  concealed((await dependencyRead(f, d.concealed.path)).html);
  assert(!f.requests.at(-1)!.operations.some(({ channel }) => channel === restricted.id));
  assert.deepEqual(await responseView(await f.get(secretPath, f.tokens.reader)), missing);
  f.denyChannel(restricted.id);
  concealed((await dependencyRead(f, d.concealed.path, f.tokens.reviewer)).html);
  assert.deepEqual(f.requests.at(-1)!.operations.filter(({ channel }) => channel === restricted.id).map(({ kind }) => kind), ['poll']);
  assert.deepEqual(await responseView(await f.get(secretPath, f.tokens.reviewer)), missing);
  f.denyChannel(undefined);
  f.revokeSourceRead(restricted.id);
  concealed((await dependencyRead(f, d.concealed.path, f.tokens.reviewer)).html);
  assert(!f.requests.at(-1)!.operations.some(({ channel }) => channel === restricted.id));
  assert.deepEqual(f.writeCalls, []);
});

test('C-8.a K.routes: state facts never clear or requeue work', async (t) => {
  const f = await deskLoopback(t, { dependencies: true });
  const d = f.dependencies!;
  const samples = [d.states, d.completedOnly, d.hiddenOnly, d.none];
  const before = await Promise.all(samples.map((root) => dependencyFacts(f, root)));
  const states = await expectedDependencies(f, [d.sameB, d.failed, d.canceled, d.sameC]);
  assert.deepEqual(states.map(({ state }) => state), ['completed', 'failed', 'canceled', 'ready']);
  const pages = [];
  for (const [i, root] of samples.entries()) {
    const { html } = await dependencyRead(f, root.path);
    const label = dependencyLabels[before[i]!.message.task!.state];
    assert(html.includes(`<h1>${root.title}</h1><span class="chip">${label}</span>`));
    assert.doesNotMatch(dependencyList(html), /仅在目的页|已清除|全部完成/u);
    pages.push(html);
  }
  assert.deepEqual(dependencyRows(pages[0]!), states);
  assert.deepEqual(dependencyRows(pages[1]!), states.slice(0, 1));
  assert.deepEqual(dependencyRows(pages[2]!), []);
  assert.equal(dependencyList(pages[2]!), dependencyList(pages[3]!));
  assert.deepEqual(await Promise.all(samples.map((root) => dependencyFacts(f, root))), before);
  assert.deepEqual(f.writeCalls, []);

  // Fault injection: an unfamiliar observed state is not a pinned backend state.
  const editedTitle = '处理此前的确认';
  await f.sdk.edit(d.sameC.id, editedTitle);
  const unknown = (message: MessageView): MessageView => message.id === d.sameC.id && message.task ?
    { ...message, task: { ...message.task, state: 'pending' as typeof message.task.state } } : message;
  const row = <T extends { message: MessageView; last: MessageView | null }>(r: T): T =>
    ({ ...r, message: unknown(r.message), last: r.last && unknown(r.last) });
  f.setSummaryReader(async (query) => {
    const page = await f.sdk.threads(query);
    return { ...page, threads: page.threads.map(row) };
  });
  f.setDependencyTaskReader(async (query) => {
    const page = await f.sdk.tasks.list(query);
    return { ...page, tasks: page.tasks.map(row) };
  });
  f.setDetailResult((page) => ({ ...page, message: unknown(page.message) }));
  const injected = await dependencyRead(f, d.local.path);
  assert.deepEqual(dependencyRows(injected.html), [{ ...states[3], title: editedTitle, state: 'pending', label: '未知状态' }]);
});

test('C-8.a K.routes: selected failure versus optional discovery', async (t) => {
  const f = await deskLoopback(t, { dependencies: true, commands: 'local-compose' });
  const d = f.dependencies!;
  const token = f.tokens.reviewer;
  const { shared, empty, restricted } = f.spaces;
  const missing = await responseView(await f.get('/absent', token));
  const all = await expectedDependencies(f, [d.sameB, d.secret, d.crossA]);
  assert.deepEqual(dependencyRows((await dependencyRead(f, d.combined.path, token)).html), all);
  f.setOperationFault(({ kind, channel, cursor }) => {
    if (kind === 'tasks' && channel === empty.id && cursor !== undefined)
      throw new BoardError('denied', 'private upstream continuation', 403);
  });
  const degraded = await dependencyRead(f, d.combined.path, token);
  assert.deepEqual(dependencyRows(degraded.html), all.slice(0, 1));
  assert.match(new Headers(degraded.headers).get('content-security-policy') ?? '', /connect-src 'self'/u);
  assert.match(degraded.html, /<form id="desk-reply"[^>]*hidden inert/u);
  assert.doesNotMatch(degraded.html, /private upstream|隐私：限审阅前置|跨空间/u);
  const trace = f.requests.at(-1)!;
  assert(trace.operations.some(({ channel, rootId }) => channel === restricted.id && rootId === d.secret.id));
  assert(trace.operations.some(({ kind, channel, cursor }) => kind === 'tasks' && channel === empty.id && cursor !== undefined));
  f.setOperationFault();
  // A contradictory association is a fault, not a winning predecessor fact.
  f.setDetailResult((page, id) => id === d.crossA.id ? { ...page, message: { ...page.message, channel: shared.id } } : page);
  assert.deepEqual(dependencyRows((await dependencyRead(f, d.combined.path, token)).html), all.slice(0, 1));
  // Malformed selected needs must fail before optional or required siblings.
  f.setDetailResult((page, id) => id === d.combined.id && page.message.task ?
    { ...page, message: { ...page.message, task: { ...page.message.task, needs: [''] } } } : page);
  dependencyOpaque(await responseView(await f.get(d.combined.path, token)));
  assert(f.requests.at(-1)!.operations.every(({ channel }) => channel === shared.id));
  f.setDetailResult();
  f.denyDetail(d.sameC.id);
  dependencyOpaque(await responseView(await f.get(d.combined.path, token)));
  f.denyDetail(d.combined.id);
  assert.deepEqual(await responseView(await f.get(d.combined.path, token)), missing);
  f.denyDetail(undefined);
  assert.deepEqual(dependencyRows((await dependencyRead(f, d.combined.path, token)).html), all);
  assert.deepEqual(f.writeCalls, []);

  // Conflicting channel association, injected as a negative only. The other
  // real rows still admit, but the selected live root cannot win as a fallback.
  const extra = (await f.sdk.tasks.create(empty.id, '用于别名拒绝的墓碑')).task;
  await f.sdk.delete(extra.id);
  const { message: deletedAlias } = await dependencyFacts(f, extra);
  assert(deletedAlias.deleted);
  const conflict = { ...deletedAlias, id: d.sameB.id, thread: 'fixture-conflicting-thread' };
  let acquiring: string | undefined;
  f.setDependencyTaskReader(async (query) => {
    acquiring = query?.channel;
    const page = await f.sdk.tasks.list(query);
    return acquiring === empty.id && query?.after === undefined ?
      { ...page, tasks: [...page.tasks, { message: conflict, replies: 0, last: null }] } : page;
  });
  f.setDetailResult((page, id) => acquiring === empty.id && id === d.sameB.id ?
    { ...page, message: conflict, replies: [] } : page);
  assert.deepEqual(dependencyRows((await dependencyRead(f, d.combined.path, token)).html), all.slice(1));
  f.setDetailResult();
  f.setDependencyTaskReader();
  assert.deepEqual(dependencyRows((await dependencyRead(f, d.combined.path, token)).html), all);
  assert.deepEqual(f.writeCalls, ['createTask', 'delete']);

  // With required settings navigation, preserve selection membership captured
  // before deletion, but let the real newer tombstone win during acquisition.
  const named = await deskLoopback(t, { dependencies: true, rename: true });
  const target = named.dependencies!.combined;
  const selected = await named.sdk.tasks.list({ channel: shared.id, state: 'all', limit: 50 });
  assert(selected.tasks.some(({ message }) => message.id === target.id));
  await named.sdk.delete(target.id);
  const { message: tombstone } = await dependencyFacts(named, target);
  assert(tombstone.deleted);
  const selectedWithDeletion = { ...selected, tasks: selected.tasks.map((row) =>
    row.message.id === target.id ? { ...row, message: tombstone } : row) };
  named.setDependencyTaskReader((query) => query?.channel === shared.id && query.after === undefined ?
    Promise.resolve(selectedWithDeletion) : named.sdk.tasks.list(query));
  assert.deepEqual(await responseView(await named.get(target.path, named.tokens.reviewer)), missing);
  const deleted = named.requests.at(-1)!;
  assert(deleted.operations.some(({ kind, rootId }) => kind === 'detail' && rootId === target.id));
  assert(deleted.operations.every(({ channel }) => channel === shared.id));
  assert.deepEqual(named.writeCalls, ['delete']);
});

test('C-8.a K.routes: source and chronological refresh fences', async (t) => {
  const f = await deskLoopback(t, { dependencies: true });
  const d = f.dependencies!;
  const reviewer = f.tokens.reviewer;
  const { restricted } = f.spaces;
  const path = d.combined.path;
  const get = async () => responseView(await f.get(path, reviewer));
  await dependencyRead(f, path, reviewer);
  const crossing = f.pauseAfterDetail((request) => request.path === path, d.combined.id);
  const crossed = get();
  try {
    await entered(crossing);
    await f.sdk.edit(d.combined.id, '跨越关闭扫描后的请求标题');
  } finally { crossing.release(); }
  dependencyOpaque(await crossed);
  const crossedTrace = await crossing.entered;
  assert(crossedTrace.polls.length >= 2 && Number(crossedTrace.polls[1]?.cursor) > Number(crossedTrace.polls[0]?.cursor));
  assert(!crossedTrace.operations.some(({ channel }) => channel === restricted.id));
  assert.match((await dependencyRead(f, path, reviewer)).html, /跨越关闭扫描后的请求标题/u);

  for (const negative of [false, true]) {
    f.denyChannel(negative ? restricted.id : undefined);
    const warm = await dependencyRead(f, path, reviewer);
    assert.equal(dependencyRows(warm.html).some(({ path }) => path === d.secret.path), !negative);
    const ordinal = f.requests.at(-1)!.auth.length;
    const hold = f.pauseRequestLookup((request) => request.path === path, ordinal);
    const old = get();
    try {
      await entered(hold);
      if (negative) f.denyChannel(undefined);
      else await f.sdk.edit(d.secret.id, '复读后的受限前置标题');
      await dependencyRead(f, d.secret.path, reviewer);
    } finally { hold.release(); }
    dependencyOpaque(await old);
    assert.match((await dependencyRead(f, path, reviewer)).html, /复读后的受限前置标题/u);
  }

  const hold = f.pauseRequestLookup((request) => request.path === path, f.requests.at(-1)!.auth.length);
  const old = get();
  try {
    await entered(hold);
    f.renewBoardWithoutDisplay();
    await dependencyRead(f, path, reviewer);
  } finally { hold.release(); }
  dependencyOpaque(await old);
  const sourceHold = f.pauseRequestLookup((request) => request.path === path, f.requests.at(-1)!.auth.length);
  const oldSource = get();
  try {
    await entered(sourceHold);
    f.replaceDeliveryOwner();
    assert.match((await dependencyRead(f, path, reviewer)).html, /复读后的受限前置标题/u);
  } finally { sourceHold.release(); }
  assert.deepEqual(await oldSource, await responseView(await f.get('/absent', reviewer)));
  assert.deepEqual(f.writeCalls, ['edit', 'edit']);
});

test('C-8.a K.routes: last-await auth and destination reauthorize', async (t) => {
  const f = await deskLoopback(t, { dependencies: true, commands: 'local-compose' });
  const d = f.dependencies!;
  const token = f.tokens.reviewer;
  const get = async () => responseView(await f.get(d.concealed.path, token));
  const warm = await dependencyRead(f, d.concealed.path, token);
  const issued = dependencyRows(warm.html)[1]!.path!;
  const missing = await responseView(await f.get('/absent', token));
  const trace = f.requests.at(-2)!;
  const ordinal = trace.auth.length;
  assert.equal(trace.auth.at(-1)?.operation, 'mutation');
  // All four cases retain the original cookie and all read rights. Only the live reply
  // action distinguishes definitive withdrawal from otherwise admissible republication.
  for (const rejectLookup of [false, true]) for (const withdrawReply of [false, true]) {
    const hold = f.pauseRequestLookup(({ path }) => path === d.concealed.path, ordinal, rejectLookup);
    const pending = get();
    try {
      await entered(hold);
      assert.deepEqual((await hold.entered).auth.at(-1),
        { token, operation: 'mutation', action: 'reply', stores: ['primary:before'] });
      if (withdrawReply) f.revokeReply(f.spaces.shared.id);
      else f.republishCommandPolicy();
    } finally { hold.release(); }
    const held = await pending;
    if (withdrawReply) assert.deepEqual(held, missing);
    else dependencyOpaque(held);
    const fresh = await dependencyRead(f, d.concealed.path, token);
    assert.deepEqual(dependencyRows(fresh.html), dependencyRows(warm.html));
    assert.equal(fresh.html.includes('<form id="desk-reply"'), !withdrawReply);
    if (withdrawReply) f.restoreCreate();
  }
  for (const effect of ['unchanged', 'refused', 'lookup fails', 'withdrawn'] as const) {
    const hold = f.pauseRequestLookup(({ path }) => path === d.concealed.path, ordinal, effect === 'lookup fails');
    const pending = get();
    try {
      await entered(hold);
      const { auth } = await hold.entered;
      assert.deepEqual(auth.at(-1), { token, operation: 'mutation', action: 'reply', stores: ['primary:before'] });
      if (effect === 'refused') {
        f.denyDetail(d.secret.id);
        assert.deepEqual(await responseView(await f.get(issued, token)), missing);
        f.denyDetail(undefined);
      }
      if (effect === 'withdrawn') f.revokeRestricted();
    } finally { hold.release(); }
    const settled = await pending;
    if (effect === 'unchanged') {
      assert.equal(settled.status, 200);
      assert.deepEqual(dependencyRows(settled.html), dependencyRows(warm.html));
      assert.match(settled.html, /<form id="desk-reply"/u);
    } else if (effect === 'withdrawn') {
      assert.deepEqual(settled, missing);
      assert.deepEqual(await responseView(await f.get(issued, token)), missing);
      assert(!dependencyRows((await dependencyRead(f, d.concealed.path, token)).html).some(({ path }) => path === issued));
    } else dependencyOpaque(settled);
  }
  assert.deepEqual(f.writeCalls, []);
});

test('C-8.a K.routes: bounded discovery is policy-owned', async (t) => {
  const f = await deskLoopback(t, { dependencies: true, commands: 'local-compose' });
  const d = f.dependencies!;
  const { shared, empty, restricted } = f.spaces;
  f.setOperationFault(({ channel }) => { if (channel !== shared.id) throw new Error('private upstream optional fault'); });
  for (const root of [d.none, d.local]) {
    const page = await dependencyRead(f, root.path);
    assert.match(page.html, /id="desk-reply"/u);
    assert.deepEqual(dependencyRows(page.html).map(({ path }) => path), root === d.none ? [] : [d.sameC.path]);
    assert(f.requests.at(-1)!.operations.every(({ channel }) => channel === shared.id));
  }
  f.setOperationFault();
  for (let i = 0; i < 51; i++) await f.sdk.reply(d.crossA.id, `跨空间分页 ${i}`);
  const full = await dependencyRead(f, d.ordered.path);
  const actual = dependencyRows(full.html);
  assert.deepEqual(actual, await expectedDependencies(f, [d.sameB, d.crossA, d.sameC]));
  assert(f.requests.at(-1)!.operations.some(({ kind, channel, cursor, rootId }) =>
    kind === 'detail' && channel === empty.id && rootId === d.crossA.id && cursor !== rootId));
  assert(!f.requests.at(-1)!.operations.some(({ channel }) => channel === restricted.id));

  // A dispatched SDK page settles, but a disconnected GET cannot start its next page.
  const abort = new AbortController();
  const hold = f.pauseAfterDetail(({ path }) => path === d.ordered.path, d.crossA.id);
  const broken = f.get(d.ordered.path, f.tokens.reader, { signal: abort.signal });
  try {
    await entered(hold);
    const trace = await hold.entered;
    const operations = trace.operations.length;
    let joined = false;
    const original = f.joinPages().then(() => { joined = true; });
    abort.abort();
    await assert.rejects(broken, { name: 'AbortError' });
    for (let i = 0; i < 100 && !trace.closed; i++) await turn();
    assert(trace.closed, 'server observed the disconnected response');
    await turn();
    assert.equal(joined, false, 'transport close did not settle the held SDK read');
    hold.release();
    await Promise.race([original,
      once(AbortSignal.timeout(3000), 'abort').then(() => assert.fail('disconnected dependency read did not settle'))]);
    assert.equal(trace.operations.length, operations);
    const independent = await f.get(f.urls.empty, f.tokens.reader);
    assert.equal(independent.status, 200);
    await independent.text();
  } finally { abort.abort(); hold.release(); await Promise.allSettled([broken]); }

  for (let i = 0; i < 128; i++) {
    await f.sdk.tasks.create(empty.id, `预算测试任务 ${i}`);
    // Keep feed windows in range; the cap under test is detail dispatches, not replay lag.
    if (i % 32 === 31) {
      await dependencyRead(f, d.none.path);
      assert.equal((await f.get(f.urls.empty, f.tokens.reader)).status, 200);
    }
  }
  const writes = f.writeCalls.slice();
  const capped = await dependencyRead(f, d.ordered.path);
  assert.deepEqual(dependencyRows(capped.html), [actual[0], actual[2]]);
  assert.match(capped.html, /id="desk-reply"/u);
  assert.doesNotMatch(capped.html, /跨空间|预算测试任务/u);
  assert.equal(f.requests.at(-1)!.operations.filter(({ channel }) => channel === empty.id).length, 128);
  // The same large channel remains an uncapped baseline when directly selected.
  assert.match((await dependencyRead(f, d.crossA.path)).html, /跨空间分页 50/u);
  assert(f.requests.at(-1)!.operations.length > 128);
  const missing = await responseView(await f.get('/absent', f.tokens.reader));
  f.denyChannel(shared.id);
  assert.deepEqual(await responseView(await f.get(d.ordered.path, f.tokens.reader)), missing);
  assert.deepEqual(f.requests.at(-1)!.operations.map(({ channel }) => channel), [shared.id]);
  assert.deepEqual(f.writeCalls, writes);
});

test('C-8.a K.routes: detail coexists with existing consumers', async (t) => {
  const f = await deskLoopback(t, { dependencies: true, rename: true });
  const d = f.dependencies!;
  const s = f.settings!;
  const token = f.tokens.reviewer;
  const { shared, restricted } = f.spaces;
  const original = await s.read(restricted.id, token);
  assert(original.kind === 'present');
  const name = '审阅空间新名';
  assert.equal((await s.edit(restricted.id, original.value,
    { schemaVersion: 1, displayName: name, template: original.value.template })).kind, 'edited');
  const detail = await dependencyRead(f, d.concealed.path, token);
  assert.deepEqual(dependencyRows(detail.html), await expectedDependencies(f, [d.sameB, d.secret, d.sameC]));
  assert(detail.html.includes(`href="${f.urls.restricted}">${name}</a>`));
  assert(!dependencyList(detail.html).includes(name));
  const detailTrace = f.requests.at(-1)!;
  assert.deepEqual([...new Set(detailTrace.operations.map(({ channel }) => channel))], [shared.id, restricted.id, f.spaces.empty.id]);
  assert.equal(detailTrace.operations.filter(({ rootId, kind }) => kind === 'detail' && rootId === d.secret.id).length, 1);
  const home = await responseView(await f.get('/?view=list&state=open', f.tokens.reader));
  assert.equal(home.status, 200);
  assert(home.html.includes(`href="${d.local.path}"`));
  assert(home.html.includes(`排在「${d.sameC.title}」之后`));
  assert.match(home.html, /id="inbox-title">等你处理/u);
  assert.doesNotMatch(home.html, /dependency-heading/u);
  const completed = await dependencyRead(f, d.sameB.path);
  assert.match(completed.html, /<h2>结果<\/h2><p class="copy">仅在目的页的前置结果/u);
  const ordered = await dependencyRead(f, d.ordered.path);
  assert.match(ordered.html, /依赖请求的第一条历史[\s\S]*依赖请求的第二条历史/u);
  assert.doesNotMatch((await dependencyRead(f, d.local.path)).html, /排在「/u);
  f.setOperationFault(({ channel }) => { if (channel === restricted.id) throw new Error('private upstream navigation fault'); });
  dependencyOpaque(await responseView(await f.get(d.concealed.path, token)));
  assert.deepEqual(f.writeCalls, []);
});

test('TE3 K.routes: normalized eligibility protects existing read and command consumers', async (t) => {
  const f = await deskLoopback(t, { entry: true, rename: true, environment: 'full' });
  const admin = f.tokens.reviewer, c = f.entry!;
  const get = async (path: string) => responseView(await f.get(path, admin));
  const missing = await get('/absent');
  assert.equal(missing.status, 404);
  const env = `${f.urls.shared}/environment`;
  const paths = ['/', f.urls.shared, f.urls.finished, `${f.urls.shared}/settings`, env];
  for (const path of paths) assert.equal((await get(path)).status, 200, path);
  c.teamResult('reviewer', () => ({ state: 'unavailable' }));
  for (const path of paths) {
    assert.deepEqual(await get(path), missing, path);
    const trace = f.requests.at(-1)!;
    assert.deepEqual(trace.operations, []);
    assert.equal(trace.environmentMe, undefined);
    assert.equal(trace.environmentSettings, undefined);
  }
  c.teamResult('reviewer', () => { throw new Error('private upstream failure'); });
  const unavailable = await get(f.urls.shared);
  assert.equal(unavailable.status, 503);
  assert.doesNotMatch(unavailable.html, /private upstream|<nav\b/u);
  c.teamResult('reviewer');
  const hold = f.environment!.pauseMe();
  const held = get(env);
  try {
    await entered(hold);
    assert((await hold.entered).operations.some(({ channel }) => channel === f.spaces.shared.id));
    c.teamResult('reviewer', () => Promise.resolve(true));
  } finally { hold.release(); }
  assert.deepEqual(await held, missing);
  c.teamResult('reviewer');
  assert.equal((await get(env)).status, 200);

  const g = await deskLoopback(t, { entry: true, commands: 'local-compose' });
  const path = g.commands!.other.path, token = g.tokens.reader;
  const grant = await g.replyGrant(path, token);
  const prepare = { phase: 'prepare', intent: { text: '团队资格验证', noSync: true } } as const;
  const post = () => g.postReply(path, token, grant, prepare);
  const fixed = await responseView(await g.postReply(path, token, { ...grant, csrf: 'invalid' }, prepare));
  assert.equal(fixed.status, 404);
  assert.deepEqual(JSON.parse(fixed.html), { kind: 'denied', complete: 'desk-command:v1' });
  await replyWire(await post(), 'prepared');
  assert.deepEqual(g.requests.at(-1)!.commandOps?.map(({ kind }) => kind), ['me']);
  const decision = Promise.withResolvers<boolean>();
  let used = 0;
  g.entry!.teamResult('reader', (trace) => {
    if (trace?.method !== 'POST' || trace.path !== `${path}/replies` || trace.command?.phase !== 'prepare' ||
        trace.auth.length !== 1) return true;
    const [auth] = trace.auth;
    assert(auth?.token === token && auth.operation === 'mutation' && auth.action === 'reply');
    assert.deepEqual(auth.stores, ['primary:before', 'primary:present']);
    used++;
    return decision.promise;
  });
  const response = post().then(responseView);
  try {
    await entered({ entered: response });
    assert.deepEqual(await response, fixed);
    assert.equal(used, 1);
    const trace = g.requests.at(-1)!;
    assert.equal(trace.auth.length, 3);
    assert(trace.auth.every((a) => a.token === token && a.operation === 'mutation' && a.action === 'reply'));
    assert.deepEqual(trace.operations, []);
    assert.equal(trace.commandOps, undefined);
  } finally {
    if (used) decision.reject(new Error('late owner eligibility'));
    else decision.resolve(false);
    await response;
    await turn();
  }
  g.entry!.teamResult('reader');
  await replyWire(await post(), 'prepared');
  assert.deepEqual(g.requests.at(-1)!.commandOps?.map(({ kind }) => kind), ['me']);
  assert.deepEqual(g.writeCalls, []);
});
