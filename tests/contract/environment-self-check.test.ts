import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { BoardError } from '@vercel/board';
import { compileAccess } from '@vercel/board/access';
import { deskLoopback, connectFixture } from '../support/desk-loopback.js';

const permissions = ['read', 'post', 'label', 'manage'] as const;
const title = '环境自检（本地）';
type Fixture = Awaited<ReturnType<typeof deskLoopback>>;

async function wire(response: Response) {
  const headers = new Headers(response.headers);
  headers.delete('date');
  return { status: response.status, headers: [...headers], html: await response.text() };
}

function rows(html: string) {
  return [...html.matchAll(/<div data-permission="([a-z]+)"><dt>[^<]+<\/dt><dd>([^<]+)<\/dd>/gu)]
    .map(([, key, state]) => [key, state]);
}

async function oracle(f: Fixture, id: string, expected: readonly boolean[], html?: string) {
  const { writer } = f.environment!;
  const [me, self] = await Promise.all([writer.me(), writer.explain(id)]);
  const compiled = compileAccess(me.can);
  assert.equal(self.channel, id);
  assert.deepEqual(permissions.map((key) => self.can.includes(key)), expected);
  assert.deepEqual(permissions.map((key) => compiled.can(key, id)), expected);
  if (html !== undefined) {
    assert.deepEqual(rows(html), permissions.map((key, i) => [key, expected[i] ? '本次报告允许' : '本次报告不允许']));
    for (const value of [me.name, me.actor, me.principal, me.profile ?? '未设置']) assert(html.includes(value));
  }
  return me;
}

function readOnly(f: Fixture) {
  assert.deepEqual(f.writeCalls, []);
  assert.deepEqual(f.byteCalls, []);
  for (const request of f.requests) {
    assert.equal(request.command, undefined);
    assert.equal(request.commandOps, undefined);
    assert(request.auth.every(({ operation }) => operation === undefined || operation === 'read'));
  }
}

function entered<T>(value: Promise<T>) {
  return Promise.race([value, delay(3000, undefined, { ref: false }).then(() => assert.fail('route did not enter its held boundary'))]);
}

test('K.environment: exact selected Board and current settings witnesses, no sibling acquisition or command work', async (t) => {
  const f = await deskLoopback(t, { environment: 'full', rename: true });
  const { shared, empty, restricted } = f.spaces;
  const s = f.settings!;
  const original = await s.read(shared.id, f.tokens.reviewer);
  assert(original.kind === 'present');
  const renamed = '授权空间 <b>独立</b> & 观察';
  assert.equal((await s.edit(shared.id, original.value, {
    schemaVersion: 1, template: original.value.template, displayName: renamed,
  })).kind, 'edited');
  const sibling = await f.get(f.urls.restricted, f.tokens.reviewer);
  assert.equal(sibling.status, 200);
  const board = await f.get(f.urls.shared, f.tokens.reviewer);
  assert.equal(board.status, 200);
  const boardHtml = await board.text();
  assert.match(boardHtml, /<title>空间看板 · Board Desk<\/title>/u);
  assert.match(boardHtml, /id="protected-surface"/u);
  assert(boardHtml.includes(`href="${f.urls.shared}/environment"`));
  assert(!boardHtml.includes(`${f.urls.restricted}/environment`));
  assert.equal(f.requests.at(-1)?.environmentMe, undefined);
  assert.doesNotMatch(await (await f.get('/', f.tokens.reviewer)).text(), /href="[^" ]+\/environment"/u);

  f.setOperationFault(({ channel }) => {
    if (channel === restricted.id) throw new BoardError('backend_unavailable', 'private sibling fault', 503);
  });
  assert.equal((await f.get(f.urls.shared, f.tokens.reviewer)).status, 503, 'prove the visible sibling actually faults on the ordinary read');
  const path = `${f.urls.shared}/environment`;
  const response = await wire(await f.get(path, f.tokens.reviewer));
  assert.equal(response.status, 200);
  assert(response.headers.some(([name, value]) => name === 'cache-control' && value === 'private, no-store'));
  const { html } = response;
  assert(html.includes(`${title} · Board Desk`) && html.includes('id="protected-surface"'));
  assert(html.includes('授权空间 &lt;b&gt;独立&lt;/b&gt; &amp; 观察'));
  assert.equal([...html.matchAll(/<time datetime="([^"]+)"/gu)].length, 2);
  assert(html.includes(new Date(connectFixture.now).toISOString()));
  assert.match(html, /已完成此空间的 Board 读取/u);
  assert.match(html, /未验证事件监听或端到端延迟/u);
  assert.match(html, /未在此检查中验证在线状态（助手）/u);
  assert.doesNotMatch(html, /交给部署维护者|private sibling fault|<form\b|data-csrf|data-owner-context|connect-src/u);
  for (const hidden of [shared.title, restricted.title, empty.title, f.values.secretTitle, f.tokens.reviewer]) assert(!html.includes(hidden));
  assert.deepEqual([...html.matchAll(/href="([^"]+)"/gu)].map(([, href]) => href), ['#main', f.urls.shared, '/', path]);
  const trace = f.requests.at(-1)!;
  assert.equal(trace.environmentMe, 1);
  assert.deepEqual(trace.environmentSettings, ['read']);
  assert.deepEqual(new Set(trace.operations.map(({ channel }) => channel)), new Set([shared.id]));
  assert.deepEqual(new Set(trace.operations.map(({ kind }) => kind)), new Set(['poll', 'tasks', 'summaries', 'detail']));
  assert(trace.auth.length >= 3 && trace.auth.every(({ token }) => token === f.tokens.reviewer));
  assert(trace.auth.at(-1)!.stores.includes('primary:present'));
  await oracle(f, shared.id, [true, true, true, true], html);

  const absentName = await wire(await f.get(`${f.urls.empty}/environment`, f.tokens.reviewer));
  assert.equal(absentName.status, 200);
  assert(absentName.html.includes(`<strong>${empty.id}</strong>`));
  assert(!absentName.html.includes(empty.title));
  readOnly(f);
});

test('K.environment: registered read-only scope and wildcard exact override match real self-explain', async (t) => {
  for (const mode of ['read-only', 'exact-override'] as const) {
    const f = await deskLoopback(t, { environment: mode });
    const { shared, empty } = f.spaces;
    const path = `${f.urls.shared}/environment`;
    const response = await wire(await f.get(path, f.tokens.reviewer));
    assert.equal(response.status, 200);
    const { html } = response;
    const me = await oracle(f, shared.id, [true, false, false, false], html);
    assert.equal(me.actor, (await f.sdk.me()).actor, 'narrowing did not change actor');
    assert(html.includes(`<strong>${shared.title}</strong>`));
    assert.match(html, /仅为空间 work 保留现有读取并补上 post、label。配置更新后，返回此页重新读取。/u);
    assert.doesNotMatch(html, /environment-private-pattern|<form\b|<button\b|补上[^。]*manage/u);
    assert.equal([...html.matchAll(/请把这条请求发给此 Desk 的部署维护者/gu)].length, 1);
    assert.equal(f.requests.at(-1)?.environmentMe, 1);
    const controlPath = `${f.urls.empty}/environment`;
    if (mode === 'read-only') {
      await oracle(f, empty.id, [false, false, false, false]);
      assert.deepEqual(await wire(await f.get(controlPath, f.tokens.reviewer)),
        await wire(await f.get('/absent', f.tokens.reviewer)));
      assert.equal(f.requests.at(-2)?.environmentMe, undefined);
      assert.deepEqual(f.requests.at(-2)?.operations, []);
    } else {
      assert.deepEqual(me.can[shared.id], ['read']);
      assert(me.can['*']?.includes('manage'));
      assert(me.can['environment-private-pattern']);
      const control = await wire(await f.get(controlPath, f.tokens.reviewer));
      assert.equal(control.status, 200);
      await oracle(f, empty.id, [true, true, true, true], control.html);
      assert.doesNotMatch(control.html, /交给部署维护者|environment-private-pattern/u);
    }
    readOnly(f);
  }
});

test('K.environment: human/installation admission and same-actor wrong writer registration stay opaque', async (t) => {
  const f = await deskLoopback(t, { environment: 'full', rename: true });
  const path = `${f.urls.shared}/environment`;
  const missing = await wire(await f.get('/absent', f.tokens.reviewer));
  assert.equal(missing.status, 404);
  for (const [target, token] of [[path, undefined], [path, f.tokens.reader], [path, f.wrongScopeToken],
    ['/spaces/unknown/environment', f.tokens.reviewer], ['/spaces/work%2frestricted-case/environment', f.tokens.reviewer],
    ['/spaces/work/quiet/environment', f.tokens.reviewer], [`${f.urls.noRights}/environment`, f.tokens.reviewer]] as const) {
    assert.deepEqual(await wire(await f.get(target, token)), missing);
    assert.deepEqual(f.requests.at(-1)?.operations, []);
  }
  const member = await f.get(f.urls.shared, f.tokens.reader);
  assert.equal(member.status, 200);
  assert.doesNotMatch(await member.text(), /href="[^" ]+\/environment"/u);
  assert.equal((await f.get(path, f.tokens.reviewer)).status, 200);
  f.denyChannel(f.spaces.shared.id);
  assert.deepEqual(await wire(await f.get(path, f.tokens.reviewer)), missing);
  assert.equal(f.requests.at(-1)?.environmentMe, undefined);
  f.denyChannel(undefined);
  f.environment!.mismatchWriterSource();
  assert.deepEqual(await wire(await f.get(path, f.tokens.reviewer)), missing);
  assert.deepEqual(f.requests.at(-1)?.operations, []);
  assert.doesNotMatch(await (await f.get(f.urls.shared, f.tokens.reviewer)).text(), /href="[^" ]+\/environment"/u);
  f.environment!.replaceHandler();
  assert.equal((await f.get(path, f.tokens.reviewer)).status, 200);
  assert.equal((await f.get(path, f.tokens.reviewer, { method: 'POST' })).status, 405);
  readOnly(f);
});

test('K.environment: rejected and malformed me never become grants or repair; valid empty summary is distinct', async (t) => {
  const f = await deskLoopback(t, { environment: 'full' });
  const path = `${f.urls.shared}/environment`;
  for (const fault of [() => { throw new Error('private me failure'); }, () => null,
    (me: Awaited<ReturnType<typeof f.source.me>>) => ({ ...me, actor: '' }),
    (me: Awaited<ReturnType<typeof f.source.me>>) => ({ ...me, name: 'x'.repeat(256) }),
    ...['all', ['read'], { [f.spaces.shared.id]: 'all' }, { 'private/**/*': ['read'] },
      { work: ['read', 'private-permission'] }, { work: ['read', 'read'] }, { work: Array(1) }, new Map()].map((can) => (
      me: Awaited<ReturnType<typeof f.source.me>>) => ({ ...me, can })),
  ]) {
    f.environment!.changeMe(fault);
    const result = await wire(await f.get(path, f.tokens.reviewer));
    assert.equal(result.status, 200);
    assert.match(result.html, /已完成此空间的 Board 读取/u);
    assert.equal(f.requests.at(-1)?.environmentMe, 1);
    assert.deepEqual(rows(result.html), permissions.map((key) => [key, '未确认']));
    assert.match(result.html, /写入身份未确认/u);
    assert.doesNotMatch(result.html, /board:client|private me failure|private-permission|交给部署维护者|本次报告不允许/u);
    assert(result.html.includes(`href="${path}">重新读取`));
  }
  f.environment!.changeMe((me) => ({ ...me, can: {} }));
  const empty = await wire(await f.get(path, f.tokens.reviewer));
  assert.deepEqual(rows(empty.html), permissions.map((key) => [key, '本次报告不允许']));
  assert.doesNotMatch(empty.html, /保留现有读取/u, 'a completed Board read is not a current read grant in the writer report');
  assert.match(empty.html, /已完成此空间的 Board 读取/u);
  f.environment!.changeMe();
  const recovered = await wire(await f.get(path, f.tokens.reviewer));
  await oracle(f, f.spaces.shared.id, [true, true, true, true], recovered.html);
  readOnly(f);
});

test('K.environment: held read, me and final original cookie distinguish known loss from superseded evidence', async (t) => {
  for (const scenario of ['session', 'team', 'admin', 'audience', 'rights', 'handler', 'retired', 'publication', 'name', 'batch'] as const) {
    const f = await deskLoopback(t, { environment: 'full', rename: true });
    const { shared } = f.spaces;
    const s = f.settings!;
    const path = `${f.urls.shared}/environment`;
    const token = f.tokens.reviewer;
    const generic = await wire(await f.get('/absent', token));
    const baseline = await wire(await f.get(path, token));
    assert.equal(baseline.status, 200, scenario);
    const row = await s.read(shared.id, token);
    assert.equal(row.kind, 'present');
    const hold = scenario === 'rights' ? f.pauseRead(shared.id, (request) => request.path === path) :
      scenario === 'name' ? f.pauseRequestLookup((request) => request.path === path, f.requests.at(-1)!.auth.length) :
      f.environment!.pauseMe();
    const pending = f.get(path, token);
    void pending.catch(() => {});
    try {
      await entered<unknown>(hold.entered);
      switch (scenario) {
        case 'session': await f.auth.revokeSession(token); break;
        case 'team': s.removeAdminMembership(); break;
        case 'admin': s.demoteAdmin(); break;
        case 'audience': s.revokeAdminAudience(shared.id); break;
        case 'rights': f.revokeSourceRead(shared.id); break;
        case 'handler': f.environment!.replaceHandler(); break;
        case 'retired': f.withdrawDelivery(); break;
        case 'publication': f.replaceCommandOwner(); break;
        case 'name': assert.equal((await s.edit(shared.id, row.value, {
          schemaVersion: 1, template: row.value.template, displayName: '新名称，只能由新 GET 显示',
        })).kind, 'edited'); break;
        case 'batch': assert.equal((await f.get(f.urls.shared, token)).status, 200); break;
      }
    } finally { hold.release(); }
    const result = await wire(await pending);
    if (['publication', 'name', 'batch'].includes(scenario)) {
      assert.equal(result.status, 503, scenario);
      assert.match(result.html, /暂时无法读取/u);
      assert.doesNotMatch(result.html, /产品请求|新名称|board:client|环境自检|交给部署维护者/u);
      const next = await wire(await f.get(path, token));
      assert.equal(next.status, 200);
      if (scenario === 'name') assert.match(next.html, /新名称，只能由新 GET 显示/u);
    } else {
      assert.deepEqual(result, generic, scenario);
      if (scenario === 'handler') assert.equal((await f.get(path, token)).status, 200, 'successor can read; retired handler cannot publish');
    }
    readOnly(f);
    t.diagnostic(`${scenario}: held response ${result.status}; no old fields`);
  }
});

test('K.environment: failed cookie or name lookup cannot override a known withdrawal', async (t) => {
  const f = await deskLoopback(t, { environment: 'full', rename: true });
  const space = f.spaces.shared;
  const path = `${f.urls.shared}/environment`;
  const token = f.tokens.reviewer;
  const selected = (request: { path: string }) => request.path === path;
  const get = () => f.get(path, token).then(wire);
  const missing = await wire(await f.get('/absent', token));
  f.setOperationFault(({ channel }) => {
    if (channel === space.id) throw new BoardError('backend_unavailable', 'private diagnostic', 503);
  });
  const unavailable = await get();
  assert.equal(unavailable.status, 503);
  assert.match(unavailable.html, /暂时无法读取/u);
  assert.doesNotMatch(unavailable.html, /private diagnostic|环境自检|board:client|产品请求/u);
  f.setOperationFault();
  const good = await get();
  assert.equal(good.status, 200);
  assert.match(good.html, /board:client/u);
  const finalLookup = f.requests.at(-1)!.auth.length;
  assert(finalLookup > 2);

  for (const ordinal of [2, finalLookup]) for (const retire of [false, true]) {
    const hold = f.pauseRequestLookup(selected, ordinal, true);
    const pending = get();
    try {
      const trace = await entered(hold.entered);
      assert.deepEqual(trace.auth.at(-1), { token, stores: ['primary:before'] });
      assert.equal(trace.environmentMe ?? 0, ordinal === 2 ? 0 : 1);
      if (retire) f.environment!.replaceHandler(); // same Board and viewer; only the old handler is retired
    } finally { hold.release(); }
    assert.deepEqual(await pending, retire ? missing : unavailable);
    assert.equal((await get()).status, 200);
  }

  f.denyChannel(space.id);
  const deniedRead = f.pauseRequestLookup(selected, 2, true);
  const denied = get();
  try { await entered(deniedRead.entered); } finally { deniedRead.release(); }
  assert.deepEqual(await denied, missing, 'the current selected Board read already returned a definitive denial');
  assert.equal(f.requests.at(-1)?.environmentMe, undefined);
  f.denyChannel(undefined);

  for (const withdraw of [false, true]) {
    const hold = f.settings!.pause('before', 'read', { select: selected, fail: true });
    const pending = get();
    try {
      const trace = await entered(hold.entered);
      assert.equal(trace?.environmentMe, 1);
      if (withdraw) f.settings!.revokeAdminAudience(space.id);
    } finally { hold.release(); }
    assert.deepEqual(await pending, withdraw ? missing : unavailable);
  }
  readOnly(f);
});
