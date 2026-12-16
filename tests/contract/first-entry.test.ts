import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, request, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { setImmediate as turn, setTimeout as delay } from 'node:timers/promises';
import { BoardError, HttpError } from '@vercel/board';
import { createDeskReadHandler, deskSessionCookie } from '../../src/server/desk-routes.js';
import { deskLoopback } from '../support/desk-loopback.js';

const entry = '/entry';
const cookie = (token: string) => `${deskSessionCookie}=${token}`;
const selected = ({ path }: { path: string }) => path === entry;
const missing = '找不到这个页面';
const denied = '当前无法进入此 Desk';
const retry = '入口暂时不可用';

interface WireResponse {
  status: number | undefined;
  headers: [string, string][];
  html: string;
}

async function wire(origin: string, path = entry, cookies: readonly string[] = [], method = 'GET'): Promise<WireResponse> {
  const url = new URL(origin);
  const req = request({ hostname: url.hostname, port: url.port, path, method, agent: false,
    headers: ['Host', url.host, 'Connection', 'close', ...cookies.flatMap((value) => ['Cookie', value])] });
  const pending = once(req, 'response');
  req.end();
  const [response] = await pending as [IncomingMessage];
  response.setEncoding('utf8');
  let html = '';
  for await (const chunk of response as AsyncIterable<string>) html += chunk;
  const headers: [string, string][] = [];
  for (let i = 0; i < response.rawHeaders.length; i += 2) {
    const name = response.rawHeaders[i]!.toLowerCase();
    if (name !== 'date') headers.push([name, response.rawHeaders[i + 1]!]);
  }
  return { status: response.statusCode, headers, html };
}

function opaque(result: WireResponse, status: number, heading: string) {
  assert.equal(result.status, status);
  assert(result.html.includes(heading));
  assert(result.headers.some(([name, value]) => name === 'cache-control' && value === 'private, no-store'));
  assert(!result.headers.some(([name]) => name === 'location' || name === 'set-cookie'));
  assert.doesNotMatch(result.html, /<nav\b|id="protected-surface"|<form\b|<button\b|href="\/spaces\/|data-csrf=|local-team|local-installation|board:client|产品请求|受限盘点空间|private upstream/u);
  assert.deepEqual([...result.html.matchAll(/href="([^"]*)"/gu)].map(([, href]) => href), ['#main', entry]);
}

function redirect(result: WireResponse, path: string) {
  assert.equal(result.status, 303);
  assert.deepEqual(result.headers.filter(([name]) => name === 'location'), [['location', path]]);
  assert.match(path, /^\/spaces\/[^/]+(?:\/environment)?$/u);
  assert(result.headers.some(([name, value]) => name === 'cache-control' && value === 'private, no-store'));
  assert(!result.headers.some(([name]) => name === 'set-cookie' || name === 'transfer-encoding'));
  assert.equal(result.html, '');
}

async function entered<T>(promise: Promise<T>) {
  return Promise.race([promise, delay(4000, undefined, { ref: false }).then(() => assert.fail('request never reached held boundary'))]);
}

test('FE1 K.entry: public help is not protected-route discovery', async (t) => {
  const unconfigured = createServer(createDeskReadHandler());
  unconfigured.listen(0, '127.0.0.1');
  await once(unconfigured, 'listening');
  t.after(() => {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    unconfigured.close((error) => error ? reject(error) : resolve());
    return promise;
  });
  const origin = `http://127.0.0.1:${(unconfigured.address() as AddressInfo).port}`;
  const f = await deskLoopback(t, { entry: true });
  f.entry!.selectSpaces([f.spaces.restricted.id]);
  const valid = cookie(f.tokens.reader);
  opaque(await wire(origin), 503, retry);
  assert.equal((await wire(origin, '/', [valid])).status, 404);
  const help = await wire(f.origin);
  opaque(help, 200, 'Desk 访问帮助');
  assert.match(help.html, /未提供托管登录/u);
  assert.doesNotMatch(help.html, /openid|\/login\/start|使用 Vercel 登录/u);
  assert.match(help.html, /登录只确认身份，不会授予访问权限。/u);
  assert.match(help.html, /本地运行时，Board 将写入记在配置的写入身份名下；这不代表已验证部署版的项目身份。部署后，只有在所选空间允许 Desk 项目执行该操作时，才由该项目将你明确请求且 Desk 支持的操作写入 Board。两种署名都不是你的个人签名。/u);
  for (const cookies of [[cookie('malformed')], [cookie('A'.repeat(43))], [`${valid}; ${valid}`], [valid, valid], [valid, 'a=b']])
    assert.deepEqual(await wire(f.origin, entry, cookies), help);
  for (const server of [f.origin, origin]) {
    const method = await wire(server, entry, [valid], 'POST');
    assert.equal(method.status, 405);
    assert.deepEqual(method.headers.filter(([name]) => name === 'allow'), [['allow', 'GET']]);
    const generic = await wire(server, '/absent', [valid]);
    assert.equal(generic.status, 404);
    assert.match(generic.html, new RegExp(missing, 'u'));
    for (const path of ['/entry?', '/entry?next=https://example.invalid', '/entry/', '/%65ntry'])
      assert.deepEqual(await wire(server, path, [valid]), generic, path);
  }
  assert.deepEqual(f.calls, []);
  assert(f.requests.filter(({ path }) => path.includes('entry') && path !== entry).every(({ auth }) => auth.length === 0));
  redirect(await wire(f.origin, entry, [`${valid}; unrelated=pair`]), f.urls.restricted);
  await f.auth.revokeSession(f.tokens.reader);
  assert.deepEqual(await wire(f.origin, entry, [valid]), help);
  f.expireSessions();
  assert.deepEqual(await wire(f.origin, entry, [cookie(f.tokens.reviewer)]), help);
});

test('FE2 K.entry: current member and admin reach their real destinations', async (t) => {
  const f = await deskLoopback(t, { entry: true, environment: 'full' });
  const controls = f.entry!;
  const { shared, restricted } = f.spaces;
  const member = [cookie(f.tokens.reader)], admin = [cookie(f.tokens.reviewer)];
  const env = `${f.urls.restricted}/environment`;
  controls.selectSpaces([restricted.id]);
  assert.equal(f.urls.restricted, '/spaces/work%2Frestricted-case');
  redirect(await wire(f.origin, entry, member), f.urls.restricted);
  const memberPage = await wire(f.origin, f.urls.restricted, member);
  assert.equal(memberPage.status, 200);
  assert(memberPage.html.includes(f.values.secretTitle));
  assert(!memberPage.html.includes(env));
  const generic = await wire(f.origin, '/absent', member);
  assert.deepEqual(await wire(f.origin, env, member), generic);
  redirect(await wire(f.origin, entry, admin), env);
  assert.equal(f.requests.at(-1)?.environmentMe, undefined);
  const destination = await wire(f.origin, env, admin);
  assert.equal(destination.status, 200);
  assert.match(destination.html, /环境自检（本地）/u);
  assert(destination.html.includes((await f.environment!.writer.me()).actor));
  redirect(await wire(f.origin, entry, member), f.urls.restricted);
  controls.observeReader({ eligible: false });
  assert.deepEqual(await wire(f.origin, f.urls.restricted, member), generic);
  controls.observeReader();

  controls.selectSpaces([]);
  const empty = await wire(f.origin, entry, admin);
  assert.equal(empty.status, 200);
  assert.match(empty.html, /id="protected-surface"[\s\S]*href="\/"[\s\S]*当前没有可访问的空间/u);
  assert.doesNotMatch(empty.html, /产品请求|受限盘点空间|环境自检|href="\/spaces\//u);
  assert.deepEqual(await wire(f.origin, entry, member), empty);
  f.environment!.mismatchWriterSource();
  assert.deepEqual(await wire(f.origin, entry, admin), empty);
  controls.selectSpaces([restricted.id]);
  const ordinary = await wire(f.origin, entry, admin);
  assert.equal(ordinary.status, 200);
  assert.match(ordinary.html, /环境自检暂不可用/u);
  assert(ordinary.html.includes(`href="${f.urls.restricted}"`));
  assert(!ordinary.html.includes(env));
  assert.deepEqual(await wire(f.origin, env, admin), generic);
  controls.withoutWriter();
  assert.deepEqual(await wire(f.origin, entry, admin), ordinary);
  controls.selectSpaces([]);
  assert.deepEqual(await wire(f.origin, entry, admin), empty);
  controls.selectSpaces([shared.id, restricted.id]);
  const noWriter = await wire(f.origin, entry, admin);
  assert.equal(noWriter.status, 200);
  assert.match(noWriter.html, /选择空间[\s\S]*环境自检暂不可用/u);
  for (const path of [f.urls.shared, f.urls.restricted]) {
    assert(noWriter.html.includes(`href="${path}"`));
    assert(!noWriter.html.includes(`${path}/environment`));
  }
  f.environment!.replaceHandler();
  const chooser = await wire(f.origin, entry, admin);
  assert.equal(chooser.status, 200);
  for (const path of [f.urls.shared, f.urls.restricted]) assert(chooser.html.includes(`href="${path}/environment"`));
  assert(!chooser.html.includes(f.values.secretTitle));
});

test('FE3 K.entry: independent eligibility expires without changing session or roster', async (t) => {
  const f = await deskLoopback(t, { entry: true });
  const c = f.entry!;
  c.selectSpaces([f.spaces.shared.id]);
  const cookies = [cookie(f.tokens.reader)];
  const get = () => wire(f.origin, entry, cookies);
  const roster = c.roster();
  const identity = await f.auth.authenticate(f.tokens.reader);
  assert(identity);
  redirect(await get(), f.urls.shared);
  c.eligibilityTime(20);
  const refusal = await get();
  opaque(refusal, 403, denied);
  const offset = f.calls.length;
  c.eligibilityTime(9);
  assert.deepEqual(await get(), refusal);
  c.eligibilityTime(10);
  for (const proof of [null, { eligible: false }, { issuer: 'https://wrong.invalid' }, { subject: 'other' },
    { tenantId: 'wrong-team' }, { installationId: 'wrong-installation' }, { source: {} }, { expiresAt: Infinity }]) {
    c.observeReader();
    c.observeReader(proof);
    assert.deepEqual(await get(), refusal, JSON.stringify(proof));
    assert.deepEqual(await f.auth.authenticate(f.tokens.reader), identity);
    assert.strictEqual(c.roster(), roster);
  }
  c.observeReader();
  c.duplicateReader();
  assert.deepEqual(await get(), refusal);
  c.observeReader();
  c.unavailable(true);
  assert.deepEqual(await get(), refusal);
  c.unavailable(false);
  assert.deepEqual(await wire(f.origin, entry, [cookie(f.tokens.otherIssuer)]), refusal);
  assert.deepEqual(await wire(f.origin, entry, [cookie(f.wrongScopeToken!)]), refusal);
  assert.equal(f.calls.length, offset);
  redirect(await get(), f.urls.shared);
});

test('FE4 K.entry: roster audience and Board rights are separate intersections', async (t) => {
  const f = await deskLoopback(t, { entry: true, environment: 'full' });
  const c = f.entry!;
  const { shared, restricted } = f.spaces;
  const get = (token = f.tokens.reader) => wire(f.origin, entry, [cookie(token)]);
  const refusal = await get(c.uninvitedToken);
  opaque(refusal, 403, denied);
  assert.deepEqual(f.calls, []);
  assert((await f.auth.authenticate(c.uninvitedToken)) !== undefined);
  assert((await f.sdk.tasks.list({ channel: restricted.id, state: 'all' })).tasks.some(({ message }) => message.text === f.values.secretTitle));
  c.selectSpaces([shared.id, restricted.id]);
  f.revokeReaderAudience(restricted.id);
  redirect(await get(), f.urls.shared);
  assert(f.requests.at(-1)!.operations.every(({ channel }) => channel === shared.id));
  const admin = await get(f.tokens.reviewer);
  assert.equal(admin.status, 200);
  assert(admin.html.includes(restricted.title));
  f.revokeSourceRead(restricted.id);
  redirect(await get(f.tokens.reviewer), `${f.urls.shared}/environment`);
  assert(f.requests.at(-1)!.operations.every(({ channel }) => channel === shared.id));

  const g = await deskLoopback(t, { entry: true });
  const mounted = g.entry!;
  mounted.selectSpaces([shared.id, restricted.id]);
  const next = () => wire(g.origin, entry, [cookie(g.tokens.reader)]);
  await assert.rejects(mounted.refusalOracle(),
    (error) => (error instanceof BoardError || error instanceof HttpError) && error.status === 404);
  mounted.refuseWithSdk(true);
  redirect(await next(), g.urls.shared);
  const refused = g.requests.at(-1)!;
  assert.deepEqual(refused.operations.filter(({ channel }) => channel === restricted.id).map(({ kind }) => kind), ['poll']);
  assert.equal(refused.auth.length, 4, 'opening, two refresh outcomes and final lookup');
  const publication = g.currentPublication();
  const hold = g.pauseRequestLookup(selected, refused.auth.length);
  const pending = next();
  try {
    await entered(hold.entered);
    mounted.refuseWithSdk(false);
    assert.equal((await wire(g.origin, g.urls.restricted, [cookie(g.tokens.reader)])).status, 200);
    assert.strictEqual(g.currentPublication(), publication);
  } finally { hold.release(); }
  const unavailable = await pending;
  opaque(unavailable, 503, retry);
  const fresh = await next();
  assert.equal(fresh.status, 200);
  for (const { title } of [shared, restricted]) assert(fresh.html.includes(title));

  g.setOperationFault(({ kind, channel, cursor }) => {
    if (kind === 'tasks' && channel === restricted.id && cursor !== undefined)
      throw new BoardError('denied', 'private upstream continuation refusal', 403);
  });
  assert.deepEqual(await next(), unavailable);
  assert(g.requests.at(-1)!.operations.some(({ kind, channel }) => kind === 'detail' && channel === shared.id));
  assert(g.requests.at(-1)!.operations.some(({ kind, channel, cursor }) => kind === 'tasks' && channel === restricted.id && cursor !== undefined));
  g.calls.length = 0;
  await g.selectUnrelatedBoardRevision();
  assert.deepEqual(await next(), unavailable);
  assert.deepEqual(g.calls, []);
});

test('FE5 K.entry: original-cookie publication fences names links and redirects', async (t) => {
  const f = await deskLoopback(t, { entry: true, rename: true, environment: 'full' });
  const c = f.entry!;
  const s = f.settings!;
  const { shared, restricted, empty } = f.spaces;
  const get = (token = f.tokens.reader) => wire(f.origin, entry, [cookie(token)]);
  const refusal = await get(c.uninvitedToken);
  opaque(refusal, 403, denied);
  const openingFailure = f.pauseRequestLookup(selected, 1, true);
  const opening = get();
  try { await entered(openingFailure.entered); } finally { openingFailure.release(); }
  const unavailable = await opening;
  opaque(unavailable, 503, retry);
  c.selectSpaces([shared.id, restricted.id]);
  const baseline = await get();
  assert.equal(baseline.status, 200);
  const finalLookup = f.requests.at(-1)!.auth.length;
  assert(finalLookup > 3);

  for (const situation of ['exact successor', 'rename', 'rejected', 'rejected and team lost', 'role only'] as const) {
    const hold = f.pauseRequestLookup(selected, finalLookup, situation.startsWith('rejected'));
    const pending = get(situation === 'role only' ? f.tokens.reviewer : f.tokens.reader);
    try {
      const trace = await entered(hold.entered);
      assert.equal(trace.auth.at(-1)?.token, situation === 'role only' ? f.tokens.reviewer : f.tokens.reader);
      switch (situation) {
        case 'exact successor': f.replaceCommandOwner(); break;
        case 'rename': {
          const row = await s.read(shared.id, f.tokens.reader);
          assert(row.kind === 'present');
          assert.equal((await s.edit(shared.id, row.value, {
            schemaVersion: 1, template: row.value.template, displayName: '新的授权名称',
          })).kind, 'edited');
          break;
        }
        case 'rejected and team lost': c.observeReader({ eligible: false }); break;
        case 'role only': s.demoteAdmin(); break;
      }
    } finally { hold.release(); }
    assert.deepEqual(await pending, situation === 'rejected and team lost' ? refusal : unavailable, situation);
    c.observeReader();
    const fresh = await get();
    assert.equal(fresh.status, 200);
    if (situation === 'rename') {
      assert(fresh.html.includes('新的授权名称'));
      assert(!fresh.html.includes(shared.title));
    }
  }

  // Only B's settings clock crosses validFrom during the final lookup. The reader,
  // session, policy, settings publication and any retained name for A stay unchanged.
  for (const withShared of [true, false]) {
    c.selectSpaces(withShared ? [shared.id, restricted.id] : [restricted.id]);
    const startProof = c.scheduleSettingsProof(restricted.id, 'starts');
    const original = f.currentPublication();
    const before = await get();
    if (withShared) redirect(before, f.urls.shared);
    else {
      assert.equal(before.status, 200);
      assert.match(before.html, /当前没有可访问的空间/u);
      assert(!before.html.includes('href="/spaces/'));
    }
    const last = f.requests.at(-1)!.auth.length;
    const hold = f.pauseRequestLookup(selected, last);
    const pending = get();
    try {
      const trace = await entered(hold.entered);
      assert.equal(trace.auth.at(-1)?.token, f.tokens.reader);
      assert.deepEqual(trace.environmentSettings ?? [], withShared ? ['read'] : []);
      startProof();
      assert.strictEqual(f.currentPublication(), original);
    } finally { hold.release(); }
    assert.deepEqual(await pending, unavailable);
    assert(f.requests.at(-1)!.operations.every(({ channel }) => channel !== restricted.id));
    const fresh = await get();
    if (withShared) {
      assert.equal(fresh.status, 200);
      assert.deepEqual([...fresh.html.matchAll(/href="(\/spaces\/[^"]+)"/gu)].map(([, href]) => href),
        [f.urls.shared, f.urls.restricted]);
    } else redirect(fresh, f.urls.restricted);
    c.restoreSettingsProof();
  }

  c.selectSpaces([shared.id, restricted.id]);
  for (const [lose, fail] of [[true, false], [true, true], [false, true]] as const) {
    const expire = c.scheduleSettingsProof(shared.id, 'expires');
    const hold = s.pause('before', 'read', { select: selected, fail });
    const pending = get();
    let trace;
    try {
      trace = await entered(hold.entered);
      assert(trace);
      if (lose) expire();
    } finally { hold.release(); }
    assert.deepEqual(await pending, lose ? refusal : unavailable);
    assert(trace.operations.length > 0 && trace.operations.every(({ channel }) => channel === shared.id));
    assert.deepEqual(trace.environmentSettings, ['read']);
    assert(await f.auth.authenticate(f.tokens.reader));
    c.restoreSettingsProof();
  }
  c.scheduleSettingsProof(shared.id, 'expires')();
  redirect(await get(), f.urls.restricted);
  assert(f.requests.at(-1)!.operations.every(({ channel }) => channel === restricted.id));
  c.restoreSettingsProof();
  c.selectSpaces([shared.id, empty.id]);
  const canonical = await get();
  assert.equal(canonical.status, 200);
  assert(canonical.html.includes(`href="${f.urls.empty}">${empty.id}</a>`));
  assert(!canonical.html.includes(empty.title));
  c.selectSpaces([shared.id]);
  const expireAtFinal = c.scheduleSettingsProof(shared.id, 'expires');
  redirect(await get(), f.urls.shared);
  const last = f.requests.at(-1)!.auth.length;
  const failedFinal = f.pauseRequestLookup(selected, last, true);
  const delayed = get();
  try { await entered(failedFinal.entered); expireAtFinal(); } finally { failedFinal.release(); }
  assert.deepEqual(await delayed, refusal);

  for (const loss of ['session', 'roster', 'audience', 'right', 'writer', 'owner', 'foreign'] as const) {
    const g = await deskLoopback(t, { entry: true, environment: 'full' });
    const mounted = g.entry!;
    mounted.selectSpaces([shared.id]);
    const token = loss === 'writer' ? g.tokens.reviewer : g.tokens.reader;
    const next = () => wire(g.origin, entry, [cookie(token)]);
    redirect(await next(), loss === 'writer' ? `${g.urls.shared}/environment` : g.urls.shared);
    const hold = g.pauseRequestLookup(selected, g.requests.at(-1)!.auth.length);
    const pending = next();
    try {
      await entered(hold.entered);
      switch (loss) {
        case 'session': await g.auth.revokeSession(token); break;
        case 'roster': g.removeReader(); break;
        case 'audience': g.revokeReaderAudience(shared.id); break;
        case 'right': g.revokeSourceRead(shared.id); break;
        case 'writer': g.environment!.mismatchWriterSource(); break;
        case 'owner': {
          const original = g.currentPublication();
          mounted.retireOwner();
          assert.strictEqual(g.currentPublication(), original);
          break;
        }
        case 'foreign': g.selectPublication({}); break;
      }
    } finally { hold.release(); }
    assert.deepEqual(await pending, loss === 'writer' || loss === 'foreign' ? unavailable : refusal, loss);
    if (loss === 'writer') {
      const fresh = await next();
      assert.equal(fresh.status, 200);
      assert.match(fresh.html, /环境自检暂不可用/u);
    }
    if (loss === 'owner') {
      const offset = g.calls.length;
      assert.deepEqual(await next(), refusal);
      assert.equal(g.calls.length, offset);
    }
  }
});

test('FE6 K.entry: entry cannot enroll its first visitor or mutate Board', async (t) => {
  const f = await deskLoopback(t, { entry: true, rename: true, environment: 'full' });
  const c = f.entry!;
  const { shared } = f.spaces;
  c.selectSpaces([shared.id]);
  const snapshot = await f.sdk.tasks.list({ channel: shared.id, state: 'all' });
  const grants = await f.environment!.writer.me();
  const row = await f.settings!.read(shared.id, f.tokens.reviewer);
  assert(row.kind === 'present');
  const first = await wire(f.origin, entry, [cookie(f.tokens.reviewer)]);
  redirect(first, `${f.urls.shared}/environment`);
  assert.equal((await wire(f.origin, `${f.urls.shared}/environment`, [cookie(f.tokens.reviewer)])).status, 200);
  const g = await deskLoopback(t, { entry: 'empty-roster', environment: 'full' });
  const unprovisioned = g.entry!;
  assert.deepEqual(unprovisioned.roster(), []);
  const refusal = await wire(g.origin, entry, [cookie(g.tokens.reviewer)]);
  opaque(refusal, 403, denied);
  for (const token of [g.tokens.reader, await unprovisioned.newReaderSession(), await unprovisioned.newAdminSession()]) {
    assert(await g.auth.authenticate(token));
    assert.deepEqual(await wire(g.origin, entry, [cookie(token)]), refusal);
    assert.deepEqual(await wire(g.origin, entry, [cookie(token)]), refusal);
    assert.deepEqual(unprovisioned.roster(), []);
  }
  assert.deepEqual(g.calls, []);
  assert.deepEqual(g.writeCalls, []);
  assert.deepEqual(unprovisioned.lifecycleWrites, []);
  assert.deepEqual(await f.settings!.read(shared.id, f.tokens.reviewer).then((read) =>
    read.kind === 'present' ? read.value : undefined), row.value);
  for (const trace of f.requests.filter(selected)) {
    assert.equal(trace.environmentMe, undefined);
    assert.equal(trace.command, undefined);
    assert(trace.auth.every(({ operation }) => operation === undefined || operation === 'read'));
    assert(trace.environmentSettings?.every((operation) => operation === 'read') ?? true);
  }
  assert.deepEqual(f.writeCalls, []);
  assert.deepEqual(f.byteCalls, []);
  assert.deepEqual(c.lifecycleWrites, []);
  assert.deepEqual(await f.sdk.tasks.list({ channel: shared.id, state: 'all' }), snapshot);
  assert.deepEqual(await f.environment!.writer.me(), grants);
});

test('TE1 K.entry: only synchronous literal true admits an existing session', async (t) => {
  const f = await deskLoopback(t, { entry: true });
  const c = f.entry!;
  const token = f.tokens.reader;
  const get = (viewer = token) => wire(f.origin, entry, [cookie(viewer)]);
  c.selectSpaces([f.spaces.shared.id]);
  const identity = await f.auth.authenticate(token);
  assert(identity);
  const roster = c.roster();
  const boardState = () => f.sdk.tasks.list({ channel: f.spaces.shared.id, state: 'all' });
  const before = await boardState();
  const admin = await get(f.tokens.reviewer);
  assert.equal(admin.status, 200);
  assert(admin.html.includes(`href="${f.urls.shared}"`));
  c.teamResult('reader', () => true);
  redirect(await get(), f.urls.shared);
  c.teamResult('reader', () => false);
  const refusal = await get();
  opaque(refusal, 403, denied);
  let inspected = false;
  for (const read of [() => undefined, () => null, () => 'unknown', () => 1, () => ({ eligible: true }),
    () => ({ get then() { inspected = true; return undefined; } }), () => Promise.resolve(true),
    () => Promise.reject(new Error('team read unavailable'))]) {
    c.teamResult('reader', read);
    assert.deepEqual(await get(), refusal);
    assert.deepEqual(f.requests.at(-1)!.operations, []);
  }
  assert.equal(inspected, false);
  const pending = Promise.withResolvers<boolean>();
  c.teamResult('reader', () => pending.promise);
  const response = get();
  try {
    assert.deepEqual(await entered(response), refusal);
    assert.deepEqual(f.requests.at(-1)!.operations, []);
  } finally {
    pending.reject(new Error('late team result'));
    await response;
    await turn();
  }
  c.teamResult('reader', () => { throw new Error('private upstream failure'); });
  opaque(await get(), 503, retry);
  assert.deepEqual(f.requests.at(-1)!.operations, []);
  assert.deepEqual(await get(f.tokens.reviewer), admin);
  c.teamResult('reader');
  redirect(await get(), f.urls.shared);
  assert.deepEqual(await f.auth.authenticate(token), identity);
  assert.strictEqual(c.roster(), roster);
  assert.deepEqual(c.lifecycleWrites, []);
  assert.deepEqual(f.writeCalls, []);
  assert.deepEqual(await boardState(), before);
});

test('TE2 K.entry: uncertain eligibility at publication withholds names and redirects', async (t) => {
  const f = await deskLoopback(t, { entry: true });
  const c = f.entry!, { shared, restricted } = f.spaces;
  const get = () => wire(f.origin, entry, [cookie(f.tokens.reader)]);
  const refusal = await wire(f.origin, entry, [cookie(c.uninvitedToken)]);
  opaque(refusal, 403, denied);
  for (const ids of [[shared.id], [shared.id, restricted.id]]) {
    c.selectSpaces(ids);
    const ready = await get();
    if (ids.length === 1) redirect(ready, f.urls.shared);
    else {
      assert.equal(ready.status, 200);
      for (const space of [shared, restricted]) assert(ready.html.includes(space.title));
    }
    const final = f.requests.at(-1)!.auth.length;
    for (const [reject, uncertain] of [[false, true], [true, true], [true, false]] as const) {
      const hold = f.pauseRequestLookup(selected, final, reject);
      const response = get();
      try {
        const trace = await entered(hold.entered);
        assert(trace.auth.at(-1)?.token === f.tokens.reader);
        assert.deepEqual(trace.auth.at(-1)?.stores, ['primary:before']);
        assert.deepEqual([...new Set(trace.operations.map(({ channel }) => channel))], ids);
        if (uncertain) c.teamResult('reader', () => Promise.resolve(true));
      } finally { hold.release(); }
      if (uncertain) assert.deepEqual(await response, refusal);
      else opaque(await response, 503, retry);
      c.teamResult('reader');
      assert.deepEqual(await get(), ready);
    }
  }
  const first = f.pauseRead(shared.id, selected);
  const pending = get();
  try {
    await entered(first.entered);
    c.teamResult('reader', () => ({ state: 'unavailable' }));
  } finally { first.release(); }
  assert.deepEqual(await pending, refusal);
  assert.deepEqual([...new Set(f.requests.at(-1)!.operations.map(({ channel }) => channel))], [shared.id]);
  c.teamResult('reader');
  const fresh = await get();
  assert.equal(fresh.status, 200);
  for (const space of [shared, restricted]) assert(fresh.html.includes(space.title));
});
