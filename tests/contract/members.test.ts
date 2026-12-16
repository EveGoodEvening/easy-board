import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request, type OutgoingHttpHeaders } from 'node:http';
import test from 'node:test';
import { authorizeSpaceAction } from '../../src/server/access.js';
import type { MembershipRole, SubjectId } from '../../src/server/config.js';
import { deskSessionCookie } from '../../src/server/desk-routes.js';
import { deskLoopback } from '../support/desk-loopback.js';

const profile = { members: true, entry: true, commands: 'local-compose', rename: true } as const;
const removePath = '/members/remove';
const rolePath = '/members/set-role';
type Fixture = Awaited<ReturnType<typeof deskLoopback>>;
type Form = { target: SubjectId; context: string };
type RoleForm = Form & { role: MembershipRole };
const entities: Record<string, string> = { '&quot;': '"', '&#39;': "'", '&lt;': '<', '&gt;': '>', '&amp;': '&' };

async function roster(f: Fixture, token = f.tokens.reviewer) {
  const response = await f.get('/members', token);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.match(response.headers.get('content-security-policy')!, /connect-src 'self'.*form-action 'none'/u);
  const html = await response.text();
  const csrf = /id="desk-members" data-csrf="([A-Za-z0-9_-]+)"/u.exec(html)?.[1];
  assert(csrf);
  const forms = [...html.matchAll(/data-member="([^"]+)"/gu)]
    .map(([, encoded]) => JSON.parse(decodeURIComponent(encoded!)) as Form);
  const value = (escaped: string) => JSON.parse(escaped.replace(/&(?:quot|lt|gt|amp|#39);/gu, key => entities[key]!)) as string;
  const identities = [...html.matchAll(/<li><div[^>]*>签发者 <code>([^<]*)<\/code> · 标识 <code>([^<]*)<\/code>/gu)]
    .map(([, issuer, subject]) => ({ issuer: value(issuer!), subject: value(subject!) }));
  return { csrf, forms, html, identities, form(target: SubjectId) {
    const found = forms.find(({ target: row }) => row.issuer === target.issuer && row.subject === target.subject);
    assert(found, 'target has one server-issued removal form');
    return found;
  } };
}

function remove(f: Fixture, csrf: string, form: Form, token = f.tokens.reviewer, init?: RequestInit) {
  return f.get(removePath, token, { method: 'POST', body: JSON.stringify(form), ...init,
    headers: { origin: f.origin, 'x-desk-csrf': csrf, 'content-type': 'application/json',
      ...Object.fromEntries(new Headers(init?.headers)) } });
}

function setRole(f: Fixture, csrf: string, form: RoleForm, token = f.tokens.reviewer, body = JSON.stringify(form)) {
  return f.get(rolePath, token, { method: 'POST', body,
    headers: { origin: f.origin, 'x-desk-csrf': csrf, 'content-type': 'application/json' } });
}

function sameTarget(a: SubjectId, b: SubjectId) {
  return a.issuer === b.issuer && a.subject === b.subject;
}

async function roleRoster(f: Fixture, token = f.tokens.reviewer) {
  const opening = await roster(f, token);
  const csrf = /<[^>]*\bid="desk-members"[^>]*\bdata-role-csrf="([A-Za-z0-9_-]+)"/u.exec(opening.html)?.[1];
  assert(csrf);
  const rows = [...opening.html.matchAll(/<li><div[^>]*>签发者 <code>([^<]*)<\/code> · 标识 <code>([^<]*)<\/code>([\s\S]*?)<\/li>/gu)];
  assert.equal(rows.length, opening.identities.length);
  function row(target: SubjectId) {
    const matched = rows.find((_, i) => sameTarget(opening.identities[i]!, target));
    assert(matched, 'target has an exact server-rendered identity row');
    return matched[3]!;
  }
  return { ...opening, roleCsrf: csrf, row, roleForm(target: SubjectId, role: MembershipRole) {
    const html = row(target);
    const encoded = /<button\b[^>]*\bdata-member-role="([^"]+)"[^>]*>([^<]+)<\/button>/u.exec(html);
    assert(encoded, 'target has a separate role button');
    assert.equal(encoded[2], role === 'admin' ? '设为管理员' : '设为成员');
    const form = JSON.parse(decodeURIComponent(encoded[1]!)) as RoleForm;
    assert.deepEqual(form, { target, role, context: form.context });
    assert.equal(typeof form.context, 'string');
    return form;
  } };
}

async function assertRosterRoles(f: Fixture, token: string, ...expected: [SubjectId, MembershipRole][]) {
  const current = await roleRoster(f, token);
  for (const [target, role] of expected) {
    assert.match(current.row(target), role === 'admin' ? />Desk 角色：管理员</u : />Desk 角色：成员</u);
    assert.deepEqual(f.members!.config()!.roster.filter(({ identity }) => sameTarget(identity, target)),
      [{ identity: target, role }]);
  }
  return current;
}

async function result(response: Response, status: number, kind: string) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(await response.text(), JSON.stringify({ kind, complete: 'desk-members:v1' }) + '\n');
}

async function generic(f: Fixture) {
  const response = await f.get('/absent');
  assert.equal(response.status, 404);
  return response.text();
}

async function denied(response: Response, missing: string) {
  assert.equal(response.status, 404);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(await response.text(), missing);
}

async function noTarget(f: Fixture, target: SubjectId, token = f.tokens.reviewer) {
  const fresh = await roster(f, token);
  assert(!fresh.identities.some((row) => row.issuer === target.issuer && row.subject === target.subject));
  return fresh;
}

function raw(f: Fixture, path: string, headers: OutgoingHttpHeaders, body: string) {
  const { promise, resolve, reject } = Promise.withResolvers<{ status: number | undefined; body: string }>();
  const fields = Object.entries(headers).flatMap(([name, value]) =>
    (Array.isArray(value) ? value : [value]).flatMap((part) => [name, String(part)]));
  if (headers['transfer-encoding'] === undefined) fields.push('content-length', String(Buffer.byteLength(body)));
  const client = request(f.origin, { path, method: 'POST', headers: fields, agent: false }, (response) => {
    const chunks: Buffer[] = [];
    response.on('data', (chunk: Buffer) => chunks.push(chunk));
    response.once('error', reject);
    response.once('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString() }));
  });
  client.once('error', reject);
  client.end(body);
  return promise;
}

async function command(response: Response, kind: string, original?: string) {
  assert.equal(response.status, 200);
  const wire = await response.json() as { complete: string; submissionId: string; result: { kind: string; id?: string } };
  assert.equal(wire.complete, 'desk-command:v1');
  assert.equal(wire.result.kind, kind);
  assert.match(wire.submissionId, /^[a-f\d-]{36}$/u);
  if (original) assert.equal(wire.submissionId, original);
  return wire;
}

test('RM1 K.members: removal changes one canonical Desk membership', { timeout: 12_000 }, async (t) => {
  const f = await deskLoopback(t, profile);
  const other = await deskLoopback(t, { ...profile, installationId: 'independent-local-installation' });
  const rm = f.members!;
  const root = f.commands!.root;
  const missing = await generic(f);
  const targetTokens = [f.tokens.reader, rm.secondTargetToken];
  assert(targetTokens[0] !== targetTokens[1]);
  for (const token of targetTokens) {
    assert.deepEqual((await f.auth.authenticate(token))?.identity, rm.target);
    assert.equal((await f.get(root.path, token)).status, 200);
    await denied(await f.get('/members', token), missing);
  }
  assert.deepEqual((await other.auth.authenticate(other.tokens.reader))?.identity, rm.target);
  assert.equal((await other.get(other.commands!.root.path, other.tokens.reader)).status, 200);
  assert.equal((await f.get('/entry', f.tokens.otherIssuer)).status, 200);
  const before = await roster(f, rm.secondAdminToken);
  const grants = await Promise.all(targetTokens.map(async token => [token, await f.replyGrant(root.path, token)] as const));
  const sessions = rm.sessionRows();
  const task = (await f.sdk.thread(root.id)).message;
  const calls = f.calls.length;
  assert(rm.teamEligible(rm.target));
  await result(await remove(f, before.csrf, before.form(rm.target), rm.secondAdminToken), 200, 'removed');
  assert.equal(f.calls.length, calls, 'the installation administrator does not use a Board read to remove');
  const after = await noTarget(f, rm.target);
  assert(after.form(rm.namesake));
  assert.deepEqual(rm.sessionRows(), sessions);
  assert.deepEqual(rm.lifecycleWrites, []);
  assert(rm.teamEligible(rm.target));
  const prepare = { phase: 'prepare', intent: { text: 'denied after roster publication', noSync: true } } as const;
  for (const [token, grant] of grants) {
    assert.deepEqual((await f.auth.authenticate(token))?.identity, rm.target);
    const entry = await f.get('/entry', token, { redirect: 'manual' });
    assert.equal(entry.status, 403);
    assert.equal(entry.headers.get('location'), null);
    assert.match(await entry.text(), /当前无法进入此 Desk/u);
    for (const path of ['/', f.urls.shared, root.path]) await denied(await f.get(path, token), missing);
    assert.equal((await f.postReply(root.path, token, grant, prepare)).status, 404);
  }
  assert.equal((await f.get('/entry', f.tokens.otherIssuer)).status, 200, 'other issuer still has installation admission');
  assert.equal((await f.get(root.path, rm.survivorToken)).status, 200);
  assert.equal((await other.get(other.commands!.root.path, other.tokens.reader)).status, 200);
  assert((await roster(other)).form(rm.target));
  assert.deepEqual((await f.sdk.thread(root.id)).message, task);
  assert.deepEqual(f.writeCalls, []);
});

test('RM2 K.members: original session action and form bind the effect', { timeout: 24_000 }, async (t) => {
  const f = await deskLoopback(t, profile);
  const rm = f.members!;
  const missing = await generic(f);
  const opening = await roster(f);
  const form = opening.form(rm.target);
  const token = f.tokens.reviewer;
  const publication = f.currentPublication();
  rm.assertBodyBound();
  assert.equal(f.currentPublication(), publication);
  // The tuple is representable and signed; the unchanged access predicate refuses empty components.
  await result(await remove(f, opening.csrf, opening.form(rm.emptyIdentity)), 409, 'blocked');
  assert((await roster(f)).identities.some(({ issuer, subject }) => issuer === '' && subject === ''));
  const sameActorOtherSession = await rm.newAdminSession();
  const foreignIssuer = await rm.foreignAdminSession();
  for (const invalid of [sameActorOtherSession, foreignIssuer, rm.wrongScopeToken, f.tokens.reader]) {
    const csrf = invalid === sameActorOtherSession ? (await roster(f, invalid)).csrf : opening.csrf;
    await denied(await remove(f, csrf, form, invalid), missing);
  }
  await denied(await remove(f, (await f.auth.csrfToken(token, 'space.configure'))!, form), missing);
  await denied(await remove(f, opening.csrf, { ...form, target: rm.namesake }), missing);
  await denied(await remove(f, opening.csrf, { ...form, context: `9.${form.context.split('.')[1]}` }), missing);
  const body = JSON.stringify(form);
  for (const init of [
    { headers: { origin: `${f.origin}/` } }, { headers: { 'content-encoding': 'gzip' } },
    { headers: { 'content-type': 'text/plain' } }, { body: ' '.repeat(16_385) }, { body: Buffer.from([0xff]) },
    { body: ' '.repeat(16_385) + body }, { body: body.slice(0, -1) }, { body: `${body}[]` },
    { body: JSON.stringify({ ...form, actor: rm.secondAdmin }) },
    { body: body.replace('"issuer":', '"issuer":"foreign","\\u0069ssuer":') },
    { body: body.replace('"context":', '"context":"foreign","context":') },
  ]) await denied(await remove(f, opening.csrf, form, token, init), missing);
  const headers = { cookie: `${deskSessionCookie}=${token}`, origin: f.origin, 'x-desk-csrf': opening.csrf,
    'content-type': 'application/json', host: new URL(f.origin).host };
  const refusal = { status: 404, body: missing };
  for (const header of Object.keys(headers) as (keyof typeof headers)[])
    assert.deepEqual(await raw(f, removePath, { ...headers, [header]: [headers[header], headers[header]] }, body), refusal, header);
  assert.deepEqual(await raw(f, removePath, { ...headers, host: 'foreign.invalid' }, body), refusal);
  assert.deepEqual(await raw(f, removePath, { ...headers, 'transfer-encoding': 'chunked' }, ' '.repeat(16_385)), refusal);
  for (const path of ['/members/remove?x=1', '/members/remove/', '/%6dembers/remove', '/elsewhere/../members/remove', '//members/remove', '/members'])
    assert.deepEqual(await raw(f, path, headers, body), refusal, path);
  await denied(await f.get(removePath, token), missing);
  await denied(await f.get('/members?ignored', token), missing);
  assert.equal(f.currentPublication(), publication);

  const held = rm.pauseLookup(token, 2, 'after');
  const client = request(f.origin + removePath, { method: 'POST', headers, agent: false });
  client.on('error', () => undefined);
  const closed = once(client, 'close').catch(() => undefined);
  client.end(body);
  try {
    await held.entered;
    client.destroy();
    await closed;
    while (!f.requests.at(-1)?.closed) await new Promise<void>((resolve) => setImmediate(resolve));
  } finally { held.release(); client.destroy(); }
  await f.settings!.join();
  assert.equal(f.currentPublication(), publication, 'disconnected before effect');

  for (const supply of [() => undefined, () => 1, async () => true, async () => { throw new Error('unknown'); },
    () => { throw new Error('unavailable'); }]) {
    rm.overrideAdmin(supply);
    await denied(await remove(f, opening.csrf, form), missing);
    await denied(await f.get('/members', token), missing);
  }
  rm.overrideAdmin();
  const literal = opening.form(rm.literal);
  assert.match(opening.html, /&lt;\/code&gt;&lt;script&gt;\\u202e/u);
  await result(await remove(f, opening.csrf, literal), 200, 'removed');
  const fresh = await noTarget(f, rm.literal);
  assert(fresh.form(rm.target));
  assert.deepEqual(f.writeCalls, []);

  for (const scenario of ['revoke', 'rotate', 'replace', 'expiry', 'demote', 'team-expiry', 'team-withdrawal'] as const) {
    await t.test(`captured original handle: ${scenario}`, async (sub) => {
      const f = await deskLoopback(sub, profile);
      const rm = f.members!;
      const now = rm.authTime();
      if (scenario === 'expiry') rm.replaceAdminHandle(now + 1);
      const opening = await roster(f);
      const form = opening.form(rm.target);
      const missing = await generic(f);
      if (scenario === 'team-expiry') rm.setAdminProof({ expiresAt: now + 1 });
      const held = rm.pauseLookup(f.tokens.reviewer, 2, 'after');
      const pending = remove(f, opening.csrf, form);
      try {
        await held.entered;
        switch (scenario) {
          case 'revoke': await rm.revokeAdmin(); break;
          case 'rotate': assert(await rm.rotateAdmin()); break;
          case 'replace': rm.replaceAdminHandle(); break;
          case 'expiry': rm.setAuthTime(now + 1); break;
          case 'demote': rm.demoteAdmin(); break;
          case 'team-expiry': rm.setAuthTime(now + 1); break;
          case 'team-withdrawal': rm.withdrawAdmin(); break;
        }
        held.release();
        await denied(await pending, missing);
        if (scenario === 'expiry' || scenario === 'team-expiry') {
          rm.setAuthTime(now);
          await denied(await f.get('/members', f.tokens.reviewer), missing);
        }
        assert((await roster(f, rm.secondAdminToken)).form(rm.target));
        assert.deepEqual(f.writeCalls, []);
      } finally { held.release(); await pending; }
    });
  }

  for (const source of ['rejected roster lookup', 'current settings read', 'rejected settings lookup'] as const) {
    await t.test(`${source} at expiry fences the original form after clock rewind`, async (sub) => {
      const f = await deskLoopback(sub, profile);
      const rm = f.members!;
      const token = f.tokens.reviewer;
      const start = rm.authTime();
      rm.replaceAdminHandle(start + 1);
      const identity = (await f.auth.authenticate(token))!.identity;
      const opening = await roster(f);
      const form = opening.form(rm.target);
      const missing = await generic(f);
      if (source === 'current settings read') {
        rm.setAuthTime(start + 1);
        const row = await f.settings!.read(f.spaces.shared.id, rm.survivorToken);
        assert.equal(row.kind, 'present');
      } else {
        const settings = source === 'rejected settings lookup';
        const held = rm.pauseLookup(settings ? rm.survivorToken : token, 1, 'before', true);
        const settled = settings ?
          assert.rejects(f.settings!.read(f.spaces.shared.id, rm.survivorToken), /private roster lookup failure/u) :
          remove(f, opening.csrf, form).then(response => denied(response, missing));
        try {
          await held.entered;
          rm.setAuthTime(start + 1);
          held.release();
          await settled;
        } finally { held.release(); await settled; }
      }
      rm.setAuthTime(start);
      assert.deepEqual((await f.auth.authenticate(token))?.identity, identity, 'the unfenced fixture did rewind');
      await denied(await remove(f, opening.csrf, form), missing);
      assert((await roster(f, rm.secondAdminToken)).form(rm.target));
      assert.deepEqual(f.writeCalls, []);
    });
  }

  await t.test('roster reads do not let an unchanged settings right revive after clock rewind', async (sub) => {
    const f = await deskLoopback(sub, profile);
    const rm = f.members!;
    const start = rm.authTime();
    const id = f.spaces.shared.id;
    rm.expireSettingsProof(id, start + 1);
    assert.equal((await f.settings!.read(id, rm.survivorToken)).kind, 'present');
    const proof = rm.settingsProof();
    rm.setAuthTime(start + 1);
    assert((await roster(f)).form(rm.target));
    rm.setAuthTime(start);
    assert.equal(rm.authTime(), start);
    assert.equal(rm.settingsProof(), proof);
    assert.equal((await f.settings!.read(id, rm.survivorToken)).kind, 'denied');
    assert.deepEqual(f.writeCalls, []);
  });

  await t.test('Home without settings fences the captured handle before projection and after the final command lookup', async (sub) => {
    const f = await deskLoopback(sub, { ...profile, rename: false, create: true });
    const rm = f.members!;
    const token = f.tokens.reviewer;
    const missing = await generic(f);
    const home = await f.get('/', token);
    assert.equal(home.status, 200);
    const html = await home.text();
    assert.match(html, /href="\/members">成员与角色/u);
    assert.match(html, /id="desk-create"/u);
    const finalLookup = f.requests.at(-1)!.auth.length + 1; // One extra config read, not a command/ordinary trace.
    for (const ordinal of [2, finalLookup]) {
      const held = rm.pauseLookup(token, ordinal, 'after');
      const read = f.get('/', token);
      try {
        await held.entered;
        rm.replaceAdminHandle();
        held.release();
        await denied(await read, missing);
      } finally { held.release(); await read; }
    }
    assert.match(await (await f.get('/', token)).text(), /href="\/members">成员与角色/u);
    const member = await f.get('/', rm.survivorToken);
    assert.equal(member.status, 200);
    assert.doesNotMatch(await member.text(), /href="\/members"/u);
    const calls = f.calls.length;
    const noSpace = await f.get('/', rm.secondAdminToken);
    assert.equal(noSpace.status, 200);
    assert.match(await noSpace.text(), /href="\/members">成员与角色/u);
    assert.equal(f.calls.length, calls);
  });
});

test('RM3 K.members: stale forms and crossing admins preserve a usable administrator', { timeout: 12_000 }, async (t) => {
  const f = await deskLoopback(t, profile);
  const rm = f.members!;
  const primary = f.tokens.reviewer;
  const actor = (await f.auth.authenticate(primary))!.identity;
  const missing = await generic(f);
  const first = await roster(f);
  assert(!first.forms.some(({ target }) => target.subject === actor.subject && target.issuer === actor.issuer));
  const target = first.form(rm.target);
  await denied(await remove(f, first.csrf, { ...target, target: actor }), missing);
  await result(await remove(f, first.csrf, target), 200, 'removed');
  await result(await remove(f, first.csrf, target), 409, 'conflict');
  await result(await remove(f, first.csrf, first.form(rm.survivor)), 409, 'conflict');
  assert((await noTarget(f, rm.target)).form(rm.survivor));

  const other = await roster(f, rm.secondAdminToken);
  const initial = await roster(f);
  const held = rm.pauseLookup(primary, 2, 'after');
  const crossing = remove(f, initial.csrf, initial.form(rm.secondAdmin));
  try {
    await held.entered;
    await result(await remove(f, other.csrf, other.form(actor), rm.secondAdminToken), 200, 'removed');
    held.release();
    await denied(await crossing, missing);
  } finally { held.release(); await crossing; }
  const remaining = await noTarget(f, actor, rm.secondAdminToken);
  assert.match(remaining.html, /<code>&quot;roster-admin&quot;<\/code>/u);
  assert(!remaining.forms.some(({ target }) => target.subject === rm.secondAdmin.subject));
  const forgedSelf = { ...remaining.form(rm.survivor), target: rm.secondAdmin };
  await denied(await remove(f, remaining.csrf, forgedSelf, rm.secondAdminToken), missing);
  await denied(await f.get('/members', primary), missing);
  assert.deepEqual(f.writeCalls, []);

  const empty = await deskLoopback(t, { members: true, entry: 'empty-roster' });
  const signed = empty.tokens.reviewer;
  assert((await empty.auth.authenticate(signed))?.identity.subject === actor.subject);
  await denied(await empty.get('/members', signed), await generic(empty));
  assert.equal((await empty.get('/entry', signed)).status, 403);
  assert.equal(empty.members!.config()?.roster.length, 0);
});

test('RM4 K.members: held readers and commands lose access without losing sibling attempts', { timeout: 18_000 }, async (t) => {
  const f = await deskLoopback(t, profile);
  const rm = f.members!;
  const { root, other } = f.commands!;
  const target = f.tokens.reader;
  const sibling = rm.survivorToken;
  const missing = await generic(f);
  const opening = await roster(f);
  const targetRoot = await f.replyGrant(root.path, target);
  const targetOther = await f.replyGrant(other.path, target);
  const siblingForm = await f.replyGrant(root.path, sibling);
  async function attempt(path: string, token: string, form: { csrf: string; context: string }, text: string) {
    const intent = { text, noSync: true };
    const { submissionId } = await command(await f.postReply(path, token, form, { phase: 'prepare', intent }), 'prepared');
    return { phase: 'send', submissionId, intent } as const;
  }
  const idle = await attempt(root.path, sibling, siblingForm, '保持未进入的原提交');
  const uncertain = await attempt(root.path, sibling, siblingForm, '已经写入但未收到确认');
  const entered = await attempt(root.path, target, targetRoot, '已进入的目标写入不会撤回');
  const notEntered = await attempt(other.path, target, targetOther, '被移除后不得进入 SDK');
  f.changeCommandFault(({ kind }, trace) => {
    if (kind === 'reply' && trace.command?.submissionId === uncertain.submissionId) throw new Error('lost Board acknowledgement');
  });
  await command(await f.postReply(root.path, sibling, siblingForm, uncertain), 'unsettled', uncertain.submissionId);
  f.changeCommandFault();
  assert.equal((await f.sdk.posted(uncertain.submissionId)).text, uncertain.intent.text);
  const enteredGate = f.pauseCommand('reply', (trace) => trace.command?.submissionId === entered.submissionId);
  const enteredPost = f.postReply(root.path, target, targetRoot, entered);
  await enteredGate.entered;
  assert.equal((await f.sdk.posted(entered.submissionId)).text, entered.intent.text);

  // Park the entry response after its projection, before holding another acquisition on the shared reconciler.
  const admitted = await f.get('/entry', target, { redirect: 'manual' });
  assert.equal(admitted.status, 200);
  const ordinal = f.requests.at(-1)!.auth.length;
  const sessionGate = f.pauseRequestLookup(({ path }) => path === '/entry', ordinal);
  const entry = f.get('/entry', target, { redirect: 'manual' });
  await sessionGate.entered;
  const commandGate = f.pauseCommand('me', (trace) => trace.command?.submissionId === notEntered.submissionId);
  const commandPost = f.postReply(other.path, target, targetOther, notEntered);
  const trace = await commandGate.entered;
  const detailGate = f.pauseAfterDetail(({ path }) => path === root.path, root.id);
  const detail = f.get(root.path, target);
  try {
    await detailGate.entered;
    assert.deepEqual(f.writeCalls, ['post', 'post']);
    await result(await remove(f, opening.csrf, opening.form(rm.target)), 200, 'removed');
    assert.deepEqual(f.writeCalls, ['post', 'post']);
    commandGate.release(); enteredGate.release(); detailGate.release(); sessionGate.release();
    await denied(await detail, missing);
    const refusedEntry = await entry;
    assert.equal(refusedEntry.status, 403);
    assert.equal(refusedEntry.headers.get('location'), null);
    assert.doesNotMatch(await refusedEntry.text(), /产品请求|团队答疑/u);
    for (const response of [await commandPost, await enteredPost]) {
      assert.equal(response.status, 404);
      assert.doesNotMatch(await response.text(), /submissionId|confirmed/u);
    }
    assert(!trace.commandOps?.some(({ kind }) => kind === 'reply'));
    await assert.rejects(f.sdk.posted(notEntered.submissionId));
    assert.equal((await f.sdk.posted(entered.submissionId)).text, entered.intent.text);
    const current = await f.replyGrant(root.path, sibling);
    assert.deepEqual(current, siblingForm, 'the admitted sibling still resolves the same command owner');
    const checked = await command(await f.postReply(root.path, sibling, siblingForm,
      { phase: 'reconcile', submissionId: uncertain.submissionId }), 'confirmed', uncertain.submissionId);
    assert.equal(checked.result.id, (await f.sdk.posted(uncertain.submissionId)).id);
    assert.deepEqual(f.writeCalls, ['post', 'post']);
    await command(await f.postReply(root.path, sibling, siblingForm, idle), 'confirmed', idle.submissionId);
    assert.equal((await f.sdk.posted(idle.submissionId)).text, idle.intent.text);
    assert.deepEqual(f.writeCalls, ['post', 'post', 'post']);
  } finally {
    enteredGate.release(); commandGate.release(); detailGate.release(); sessionGate.release();
    await Promise.all([commandPost, enteredPost, detail, entry]);
  }
});

test('RM4 K.members: removal during a file upload stops the next file and preserves another member’s prepared reply',
  { timeout: 12_000 }, async (t) => {
    const f = await deskLoopback(t, profile);
    const rm = f.members!;
    const { root } = f.commands!;
    const path = `${root.path}/replies`;
    const opening = await roster(f);
    const files = [1, 2].map(n => ({
      name: `part-${n}.bin`, dataMime: 'application/octet-stream', size: 2, bytes: Buffer.from([0xff, n]),
    }));
    async function prepare(token: string, text: string) {
      const grant = await f.replyGrant(root.path, token);
      const intent = { text, noSync: true };
      const receipt = await command(await f.postFileCommand(path, token, grant, { phase: 'prepare', intent }, files), 'prepared');
      const { submissionId } = receipt;
      return { submissionId, grant, send: () => f.postFileCommand(path, token, grant, { phase: 'send', submissionId, intent }, files) };
    }
    const sibling = await prepare(rm.survivorToken, '保留另一位成员的附件');
    const target = await prepare(f.tokens.reader, '移除后不能继续上传');
    const upload = f.pauseCommand('upload', trace => trace.command?.submissionId === target.submissionId);
    const pending = target.send();
    try {
      await upload.entered;
      assert.deepEqual(f.writeCalls, ['upload']);
      await result(await remove(f, opening.csrf, opening.form(rm.target)), 200, 'removed');
      upload.release();
      const denied = await pending;
      assert.equal(denied.status, 404);
      assert.deepEqual(await denied.json(), { kind: 'denied', complete: 'desk-command:v1' });
      await f.joinCommands();
      assert.deepEqual(f.writeCalls, ['upload']);
      await assert.rejects(f.sdk.posted(target.submissionId));
      assert.deepEqual(await f.replyGrant(root.path, rm.survivorToken), sibling.grant);
      await command(await sibling.send(), 'confirmed', sibling.submissionId);
      const posted = await f.sdk.posted(sibling.submissionId);
      assert.equal(posted.re, root.id);
      assert.deepEqual(posted.attachments?.map(file => file.name), files.map(file => file.name));
      assert.deepEqual(f.writeCalls, ['upload', 'upload', 'upload', 'post']);
    } finally { upload.release(); await pending; }
  });

test('RM5 K.members: removal preserves unrelated configuration and disclosures', { timeout: 14_000 }, async (t) => {
  const f = await deskLoopback(t, { ...profile, connect: true, agents: true });
  const rm = f.members!;
  const agents = f.agents!;
  const root = f.commands!.root;
  const missing = await generic(f);
  const boardBefore = (await f.sdk.thread(root.id, { after: root.id })).replies;
  const taskBefore = (await f.sdk.thread(root.id)).message;
  const assertVisible = async (path: string, token: string, marker: RegExp) => {
    const response = await f.get(path, token);
    assert.equal(response.status, 200, path);
    assert.match(await response.text(), marker);
  };
  await assertVisible(f.urls.setup, f.tokens.guide, /Slack/u);
  await assertVisible(f.urls.connections, f.tokens.guide, /Slack/u);
  await assertVisible(agents.urls.assistants, agents.tokens.list, /助手/u);
  await assertVisible(agents.urls.guide, agents.tokens.instruction, /助手/u);
  await assertVisible('/?mine=1', f.tokens.reader, /补充说明：真实等待请求/u);
  f.publishAgents(agents.grants.list);
  const disclosure = f.snapshot('roster-connection-revision');
  f.publishConnect({ ...disclosure, grants: disclosure.grants.map(({ principal, scope, guideRead, audienceRead }) =>
    principal.subject === 'guide-reader' && guideRead?.setup ? { principal, scope, guideRead: { setup: guideRead.setup } } :
      { principal, scope, ...(guideRead && { guideRead }), ...(audienceRead && { audienceRead }) }) });
  await denied(await f.get(agents.urls.guide, agents.tokens.instruction), missing);
  await denied(await f.get(f.urls.connections, f.tokens.guide), missing);
  const settings = f.settings!;
  const read = await settings.read(f.spaces.shared.id, rm.survivorToken);
  assert.equal(read.kind, 'present');
  if (read.kind !== 'present') assert.fail('expected current settings row');
  assert.equal(read.value.template?.exampleText, '保留完整模板。');
  f.members!.expireSettingsProof(f.spaces.restricted.id);
  const refused = await settings.read(f.spaces.restricted.id, f.tokens.reviewer);
  assert.equal(refused.kind, 'denied');
  const proof = rm.settingsProof();
  const old = rm.config()!;
  const revision = rm.boardRevision();
  rm.assertSettingsBindOrder();
  const token = f.currentPublication();
  const opening = await roster(f);
  await result(await remove(f, opening.csrf, opening.form(rm.target)), 200, 'removed');
  await noTarget(f, rm.target);
  assert.notEqual(f.currentPublication(), token);
  assert.equal(rm.boardRevision(), revision, 'removal carries the exact Board data and creator/reply binding');
  assert.equal(rm.settingsProof(), proof, 'independent proofs, windows and withdrawal were not republished');
  const current = rm.config()!;
  const exactTarget = ({ issuer, subject }: SubjectId) => issuer === rm.target.issuer && subject === rm.target.subject;
  assert.deepEqual(current, { ...old, roster: old.roster.filter(({ identity }) => !exactTarget(identity)),
    spaces: old.spaces.map(({ audience, approvers, ...space }) =>
      ({ ...space, audience: audience.filter((identity) => !exactTarget(identity)),
        approvers: approvers.filter((identity) => !exactTarget(identity)) })) });
  const nextRow = await settings.read(f.spaces.shared.id, rm.survivorToken);
  assert.equal(nextRow.kind, 'present');
  if (nextRow.kind !== 'present') assert.fail('expected retained settings row');
  assert.deepEqual(nextRow.value, read.value);
  assert.equal((await settings.read(f.spaces.restricted.id, f.tokens.reviewer)).kind, 'denied');
  await assertVisible(f.urls.setup, f.tokens.guide, /Slack/u);
  await denied(await f.get(f.urls.connections, f.tokens.guide), missing);
  await assertVisible(agents.urls.assistants, agents.tokens.list, /助手/u);
  await denied(await f.get(agents.urls.guide, agents.tokens.instruction), missing);
  await assertVisible(root.path, rm.survivorToken, /等待选择，不在补充说明中处理/u);
  assert.deepEqual((await f.sdk.thread(root.id, { after: root.id })).replies, boardBefore);
  assert.deepEqual((await f.sdk.thread(root.id)).message, taskBefore);
  assert.throws(rm.originalOwner.republish, /Stale Desk read publication/u);
  assert.throws(rm.originalOwner.publish, /Stale Desk roster policy/u);
  assert.throws(rm.originalOwner.registerSeed, /Stale Desk roster config/u);
  await noTarget(f, rm.target);
  assert.deepEqual(f.writeCalls, []);
  const grant = await f.replyGrant(root.path, rm.survivorToken);
  const intent = { text: '保留成员仍能发出说明', noSync: true };
  const { submissionId } = await command(await f.postReply(root.path, rm.survivorToken, grant, { phase: 'prepare', intent }), 'prepared');
  await command(await f.postReply(root.path, rm.survivorToken, grant, { phase: 'send', submissionId, intent }), 'confirmed', submissionId);
  assert.deepEqual(f.writeCalls, ['post']);

  rm.publishOrdinaryPolicy();
  assert.equal(rm.boardRevision(), revision, 'same Board revision alone does not join old settings proofs');
  assert.equal(rm.settingsProof(), proof);
  await denied(await f.get(root.path, rm.survivorToken), missing);
  await noTarget(f, rm.target);
  rm.independentlyBindCurrentProof();
  const rebound = await settings.read(f.spaces.shared.id, rm.survivorToken);
  assert.equal(rebound.kind, 'present');
  if (rebound.kind !== 'present') assert.fail('expected stored row under the newly bound proof');
  assert.deepEqual(rebound.value, read.value);
  assert.equal((await settings.read(f.spaces.restricted.id, f.tokens.reviewer)).kind, 'denied');

  const reboundProof = rm.settingsProof();
  await assertVisible(root.path, rm.survivorToken, /等待选择，不在补充说明中处理/u);
  f.republishCommandPolicy(); // Ordinary registerPolicy with the current config object itself.
  assert.equal(rm.boardRevision(), revision);
  assert.equal(rm.settingsProof(), reboundProof);
  await denied(await f.get(root.path, rm.survivorToken), missing);
  rm.independentlyBindCurrentProof();
  const exactRebind = await settings.read(f.spaces.shared.id, rm.survivorToken);
  if (exactRebind.kind !== 'present') assert.fail('fresh exact proof must admit the existing settings row');
  assert.deepEqual(exactRebind.value, read.value);
  await assertVisible(root.path, rm.survivorToken, /等待选择，不在补充说明中处理/u);
});

test('RM6 K.members: failure and readback never fabricate success', { timeout: 14_000 }, async (t) => {
  const f = await deskLoopback(t, profile);
  const rm = f.members!;
  const token = f.tokens.reviewer;
  const missing = await generic(f);
  const before = await roster(f);
  const grant = before.form(rm.target);
  const snapshot = f.currentPublication();
  const preEffect = rm.pauseLookup(token, 2, 'before', true);
  const failed = remove(f, before.csrf, grant);
  try {
    await preEffect.entered;
    preEffect.release();
    await result(await failed, 503, 'unavailable');
    assert.equal(f.currentPublication(), snapshot);
    assert((await roster(f)).form(rm.target));
  } finally { preEffect.release(); await failed; }

  const abort = new AbortController();
  const wire = f.holdPage(({ path }) => path === removePath, 'headers');
  const sending = remove(f, before.csrf, grant, token, { signal: abort.signal });
  const lost = assert.rejects(sending, { name: 'AbortError' });
  try {
    const sent = await wire.entered;
    assert.equal(sent.wire.status, 200);
    abort.abort();
    await lost;
  } finally { wire.release(); }
  await noTarget(f, rm.target);
  assert.equal(f.requests.filter(({ method, path }) => method === 'POST' && path === removePath).length, 2);

  const opened = await roster(f);
  const receipt = rm.pauseLookup(token, 3, 'before');
  const possible = remove(f, opened.csrf, opened.form(rm.literal));
  try {
    await receipt.entered;
    const other = await noTarget(f, rm.literal, rm.secondAdminToken);
    await result(await remove(f, other.csrf, other.form(rm.survivor), rm.secondAdminToken), 200, 'removed');
    receipt.release();
    await result(await possible, 503, 'unknown');
  } finally { receipt.release(); await possible; }

  const earlier = await roster(f);
  const after = rm.pauseLookup(token, 3, 'after', true);
  const awaiting = remove(f, earlier.csrf, earlier.form(rm.namesake));
  try {
    await after.entered;
    rm.withdrawAdmin();
    after.release();
    await denied(await awaiting, missing);
  } finally { after.release(); await awaiting; }
  const unaffected = await noTarget(f, rm.namesake, rm.secondAdminToken);
  assert.equal(f.requests.filter(({ method, path }) => method === 'POST' && path === removePath).length, 5);
  assert.deepEqual(f.writeCalls, []);

  const oldHandler = rm.pauseLookup(rm.secondAdminToken, 2, 'after');
  const retained = unaffected.forms.find(({ target }) => target.subject === 'empty-reader');
  assert(retained);
  const oldPost = remove(f, unaffected.csrf, retained, rm.secondAdminToken);
  try {
    await oldHandler.entered;
    rm.replaceHandler();
    oldHandler.release();
    await denied(await oldPost, missing);
  } finally { oldHandler.release(); await oldPost; }
  assert((await roster(f, rm.secondAdminToken)).forms.some(({ target }) => target.subject === 'empty-reader'));
  rm.retire();
  await denied(await f.get('/members', rm.secondAdminToken), missing);
  assert.throws(rm.originalOwner.publish, /Stale Desk roster policy/u);
});

test('RM.role K.members: existing cookies gain or lose only the exact Desk role', { timeout: 14_000 }, async (t) => {
  const f = await deskLoopback(t, profile);
  const rm = f.members!;
  const admin = f.tokens.reviewer;
  const targetTokens = [f.tokens.reader, rm.secondTargetToken] as const;
  assert.notEqual(targetTokens[0], targetTokens[1]);
  const { root, restricted } = f.commands!;
  const missing = await generic(f);
  const sessions = rm.sessionRows();
  const cfg = rm.config()!;
  const board = await f.sdk.thread(root.id, { after: root.id });
  const homeLink = /href="\/members">成员与角色<\/a>/u;
  const checkSeats = async (role: MembershipRole) => {
    const current = await assertRosterRoles(f, admin, [rm.target, role], [rm.namesake, 'member']);
    assert.deepEqual(rm.config(), { ...cfg, roster: cfg.roster.map((row) =>
      sameTarget(row.identity, rm.target) ? { ...row, role } : row) });
    assert(rm.teamEligible(rm.target));
    for (const token of targetTokens) {
      assert.deepEqual((await f.auth.authenticate(token))?.identity, rm.target);
      const home = await f.get('/', token);
      assert.equal(home.status, 200);
      const html = await home.text();
      if (role === 'admin') {
        assert.match(html, homeLink);
        const own = await assertRosterRoles(f, token, [rm.target, 'admin'], [rm.namesake, 'member']);
        assert.doesNotMatch(own.row(rm.target), /data-member(?:-role)?=/u);
      } else {
        assert.doesNotMatch(html, homeLink);
        await denied(await f.get('/members', token), missing);
      }
      assert.equal((await f.get('/entry', token)).status, 200);
      assert.equal((await f.get(f.urls.shared, token)).status, 200);
      const reply = await f.replyGrant(root.path, token);
      await command(await f.postReply(root.path, token, reply,
        { phase: 'prepare', intent: { text: '原有补充说明权限', noSync: true } }), 'prepared');
      for (const path of [f.urls.restricted, restricted.path]) await denied(await f.get(path, token), missing);
    }
    // Supply affirmative Board approval rights so the Desk approver facet, not Board's denial, decides.
    const policy = rm.config()!;
    const caller = { ...policy, identity: rm.target, teamMember: true };
    for (const [spaceId, allowed] of [[f.spaces.shared.id, true], [f.spaces.empty.id, false]] as const) {
      assert.equal(authorizeSpaceAction(policy, caller, { spaceId, action: 'approve' },
        { ...policy, spaceId, actions: ['approve'] }).allowed, allowed);
    }
    // The other issuer is eligible for this installation, not for the primary issuer's settings-backed Home.
    assert.equal((await f.get('/entry', f.tokens.otherIssuer)).status, 200);
    await denied(await f.get('/', f.tokens.otherIssuer), missing);
    await denied(await f.get('/members', f.tokens.otherIssuer), missing);
    return current;
  };

  const opening = await checkSeats('member');
  await result(await setRole(f, opening.roleCsrf, opening.roleForm(rm.target, 'admin')), 200, 'role-changed');
  const promoted = await checkSeats('admin');
  await result(await setRole(f, promoted.roleCsrf, promoted.roleForm(rm.target, 'member')), 200, 'role-changed');
  const demoted = await checkSeats('member');
  f.entry!.observeReader(null);
  assert.equal(rm.teamEligible(rm.target), false);
  await result(await setRole(f, demoted.roleCsrf, demoted.roleForm(rm.target, 'admin')), 200, 'role-changed');
  await assertRosterRoles(f, admin, [rm.target, 'admin'], [rm.namesake, 'member']);
  assert.equal(rm.teamEligible(rm.target), false);
  for (const token of targetTokens) {
    assert.deepEqual((await f.auth.authenticate(token))?.identity, rm.target);
    for (const path of ['/', '/members', f.urls.shared, root.path]) await denied(await f.get(path, token), missing);
    assert.equal((await f.get('/entry', token)).status, 403);
  }
  assert.deepEqual(rm.sessionRows(), sessions);
  assert.deepEqual(rm.lifecycleWrites, []);
  assert.deepEqual(await f.sdk.thread(root.id, { after: root.id }), board);
  assert.deepEqual(f.writeCalls, []);
});

test('RM.role K.members: role, action, session, literal ingress and byte limits bind the edit', { timeout: 14_000 }, async (t) => {
  const f = await deskLoopback(t, profile);
  const rm = f.members!;
  const actor = f.tokens.reviewer;
  const identity = (await f.auth.authenticate(actor))!.identity;
  const current = await roleRoster(f);
  const missing = await generic(f);
  const publication = f.currentPublication();
  const form = current.roleForm(rm.literal, 'admin');
  const removal = current.form(rm.literal);
  const body = JSON.stringify(form);
  await denied(await setRole(f, current.csrf, form), missing);
  await denied(await remove(f, current.roleCsrf, removal), missing);
  await denied(await setRole(f, current.roleCsrf, { ...form, context: removal.context }), missing);
  await denied(await remove(f, current.csrf, { ...removal, context: form.context }), missing);
  await denied(await setRole(f, current.roleCsrf, { ...form, role: 'member' }), missing);
  await denied(await setRole(f, current.roleCsrf, { ...form, target: identity }), missing);
  const readerForm = current.roleForm(rm.target, 'admin');
  await denied(await setRole(f, current.roleCsrf, { ...readerForm, target: rm.namesake }), missing);
  await denied(await setRole(f, current.roleCsrf, { ...readerForm, target: { ...rm.target, subject: 'not-rostered' } }), missing);
  const otherSession = await rm.newAdminSession();
  const other = await roleRoster(f, otherSession);
  await denied(await setRole(f, other.roleCsrf, form, otherSession), missing);
  await denied(await setRole(f, current.roleCsrf, form, rm.wrongScopeToken), missing);
  for (const invalid of [
    JSON.stringify(removal), JSON.stringify({ ...form, role: 'owner' }), JSON.stringify({ ...form, role: [] }),
    JSON.stringify({ ...form, actor: identity }), JSON.stringify({ ...form, target: { ...form.target, installationId: 'foreign' } }),
    body.replace('"role":', '"role":"member","\\u0072ole":'), body.slice(0, -1), `${body}[]`,
  ]) await denied(await setRole(f, current.roleCsrf, form, actor, invalid), missing);
  const headers = { cookie: `${deskSessionCookie}=${actor}`, origin: f.origin, 'x-desk-csrf': current.roleCsrf,
    'content-type': 'application/json', host: new URL(f.origin).host };
  const refusal = { status: 404, body: missing };
  for (const path of [`${rolePath}?extra=1`, `${rolePath}/`, '/members/%73et-role', '/elsewhere/../members/set-role'])
    assert.deepEqual(await raw(f, path, headers, body), refusal);
  await denied(await f.get(rolePath, actor), missing);
  for (const key of ['origin', 'x-desk-csrf'] as const)
    assert.deepEqual(await raw(f, rolePath, { ...headers, [key]: [headers[key], headers[key]] }, body), refusal);
  assert.deepEqual(await raw(f, rolePath, { ...headers, 'content-encoding': 'gzip' }, body), refusal);

  const padded = (json: string, bytes: number) => json + ' '.repeat(bytes - Buffer.byteLength(json));
  await denied(await setRole(f, current.roleCsrf, form, actor, padded(body, 16_401)), missing);
  assert.deepEqual(await raw(f, rolePath, { ...headers, 'transfer-encoding': 'chunked' }, padded(body, 16_401)), refusal);
  assert.equal(f.currentPublication(), publication);
  // Property order is immaterial; the multibyte signed identity makes this a byte, not a string-length, boundary.
  const reordered = JSON.stringify({ context: form.context, role: form.role,
    target: { subject: form.target.subject, issuer: form.target.issuer } });
  await result(await setRole(f, current.roleCsrf, form, actor, padded(reordered, 16_400)), 200, 'role-changed');
  const fresh = await assertRosterRoles(f, actor, [rm.literal, 'admin'], [rm.namesake, 'member']);
  const removeForm = fresh.form(rm.literal);
  const removeBody = JSON.stringify(removeForm);
  await denied(await remove(f, fresh.csrf, removeForm, actor, { body: padded(removeBody, 16_385) }), missing);
  await result(await remove(f, fresh.csrf, removeForm, actor, { body: padded(removeBody, 16_384) }), 200, 'removed');
  await noTarget(f, rm.literal);
  assert.deepEqual(f.writeCalls, []);
});

test('RM.role K.members: crossing admins and superseded receipts do not replay or undo a role change', { timeout: 14_000 }, async (t) => {
  const f = await deskLoopback(t, profile);
  const rm = f.members!;
  const primary = f.tokens.reviewer;
  const secondary = rm.secondAdminToken;
  const actor = (await f.auth.authenticate(primary))!.identity;
  const missing = await generic(f);
  const opening = await roleRoster(f);
  const other = await roleRoster(f, secondary);
  const old = opening.roleForm(rm.secondAdmin, 'member');
  const gate = rm.pauseLookup(primary, 2, 'after');
  const crossing = setRole(f, opening.roleCsrf, old);
  try {
    await gate.entered;
    await result(await setRole(f, other.roleCsrf, other.roleForm(actor, 'member'), secondary), 200, 'role-changed');
    gate.release();
    await denied(await crossing, missing);
  } finally { gate.release(); await crossing; }
  await denied(await f.get('/members', primary), missing);
  const survived = await assertRosterRoles(f, secondary, [actor, 'member'], [rm.secondAdmin, 'admin'], [rm.target, 'member']);
  await result(await setRole(f, survived.roleCsrf, survived.roleForm(actor, 'admin'), secondary), 200, 'role-changed');
  await result(await setRole(f, opening.roleCsrf, old), 409, 'conflict');
  await result(await setRole(f, opening.roleCsrf, opening.roleForm(rm.target, 'admin')), 409, 'conflict');
  const current = await assertRosterRoles(f, primary, [actor, 'admin'], [rm.secondAdmin, 'admin'], [rm.target, 'member']);
  const original = current.roleForm(rm.target, 'admin');
  const receipt = rm.pauseLookup(primary, 3, 'before');
  const unconfirmed = setRole(f, current.roleCsrf, original);
  try {
    await receipt.entered;
    const after = await assertRosterRoles(f, secondary, [rm.target, 'admin'], [rm.survivor, 'member']);
    await result(await setRole(f, after.roleCsrf, after.roleForm(rm.survivor, 'admin'), secondary), 200, 'role-changed');
    receipt.release();
    await result(await unconfirmed, 503, 'unknown');
  } finally { receipt.release(); await unconfirmed; }
  const demotion = await assertRosterRoles(f, primary, [rm.target, 'admin'], [rm.survivor, 'admin'], [rm.namesake, 'member']);
  const last = rm.pauseLookup(primary, 3, 'after');
  const withheld = setRole(f, demotion.roleCsrf, demotion.roleForm(rm.target, 'member'));
  try {
    await last.entered;
    const after = await assertRosterRoles(f, secondary, [rm.target, 'member'], [actor, 'admin']);
    await result(await setRole(f, after.roleCsrf, after.roleForm(actor, 'member'), secondary), 200, 'role-changed');
    last.release();
    await denied(await withheld, missing);
  } finally { last.release(); await withheld; }
  const final = await assertRosterRoles(f, secondary,
    [rm.target, 'member'], [rm.survivor, 'admin'], [rm.secondAdmin, 'admin'], [actor, 'member'], [rm.namesake, 'member']);
  await result(await setRole(f, final.roleCsrf, final.roleForm(actor, 'admin'), secondary), 200, 'role-changed');
  // The earlier valid form reached effect and the target now has its old role again.
  await result(await setRole(f, current.roleCsrf, original), 409, 'conflict');
  await assertRosterRoles(f, primary, [rm.target, 'member'], [rm.namesake, 'member']);

  const reader = rm.pauseLookup(primary, 4, 'after');
  const staleRead = f.get('/members', primary);
  try {
    await reader.entered;
    const fresh = await roleRoster(f, secondary);
    await result(await setRole(f, fresh.roleCsrf, fresh.roleForm(rm.survivor, 'member'), secondary), 200, 'role-changed');
    reader.release();
    const response = await staleRead;
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.doesNotMatch(await response.text(), /desk-members|roster-survivor/u);
  } finally { reader.release(); await staleRead; }
  await assertRosterRoles(f, primary, [rm.survivor, 'member'], [rm.target, 'member'], [rm.namesake, 'member']);
  assert.deepEqual(f.writeCalls, []);
});

test('RM.role K.members: role publication retains settings and command attempts, not a stale copied role', { timeout: 14_000 }, async (t) => {
  const f = await deskLoopback(t, profile);
  const rm = f.members!;
  const settings = f.settings!;
  const actor = f.tokens.reviewer;
  const sibling = rm.survivorToken;
  const shared = f.spaces.shared.id;
  const restricted = f.spaces.restricted.id;
  const { root } = f.commands!;
  const missing = await generic(f);
  const before = await settings.read(shared, sibling);
  if (before.kind !== 'present') assert.fail('expected seeded settings row');
  rm.expireSettingsProof(restricted);
  assert.equal((await settings.read(restricted, actor)).kind, 'denied');
  const proof = rm.settingsProof();
  const revision = rm.boardRevision();
  const oldConfig = structuredClone(rm.config()!);
  const grant = await f.replyGrant(root.path, sibling);
  const intent = { text: '保留角色更改前的原始提交', noSync: true };
  const { submissionId } = await command(await f.postReply(root.path, sibling, grant, { phase: 'prepare', intent }), 'prepared');
  f.changeCommandFault(({ kind }, trace) => {
    if (kind === 'reply' && trace.command?.submissionId === submissionId) throw new Error('lost Board acknowledgement');
  });
  try {
    await command(await f.postReply(root.path, sibling, grant, { phase: 'send', submissionId, intent }), 'unsettled', submissionId);
  } finally { f.changeCommandFault(); }
  const posted = await f.sdk.posted(submissionId);
  assert.equal(posted.text, intent.text);
  const board = await f.sdk.thread(root.id, { after: root.id });
  const opening = await roleRoster(f);
  await result(await setRole(f, opening.roleCsrf, opening.roleForm(rm.secondAdmin, 'member')), 200, 'role-changed');
  const active = f.currentPublication();
  assert.equal(rm.boardRevision(), revision);
  assert.equal(rm.settingsProof(), proof);
  assert.deepEqual(await settings.read(shared, sibling), before);
  assert.equal((await settings.read(restricted, actor)).kind, 'denied');
  await assertRosterRoles(f, actor, [rm.secondAdmin, 'member'], [rm.namesake, 'member']);
  await denied(await f.get('/members', rm.secondAdminToken), missing);
  assert.throws(() => rm.publishOrdinaryPolicy(oldConfig), /Stale Desk roster config/u);
  assert.equal(f.currentPublication(), active);
  const checked = await command(await f.postReply(root.path, sibling, grant, { phase: 'reconcile', submissionId }),
    'confirmed', submissionId);
  assert.equal(checked.result.id, posted.id);
  assert.deepEqual(await f.sdk.thread(root.id, { after: root.id }), board);
  assert.deepEqual(f.writeCalls, ['post']);

  rm.publishOrdinaryPolicy(structuredClone(rm.config()!));
  assert.notEqual(f.currentPublication(), active);
  assert.equal(rm.boardRevision(), revision);
  assert.equal(rm.settingsProof(), proof);
  await denied(await f.get(root.path, sibling), missing);
  await assertRosterRoles(f, actor, [rm.secondAdmin, 'member'], [rm.namesake, 'member']);
  await denied(await f.get('/members', rm.secondAdminToken), missing);
  rm.independentlyBindCurrentProof();
  assert.deepEqual(await settings.read(shared, sibling), before);
  assert.equal((await settings.read(restricted, actor)).kind, 'denied');
  assert.equal((await f.get(root.path, sibling)).status, 200);
  assert.deepEqual(f.writeCalls, ['post']);
});

test('RM.role K.members: a promoted admin can rename only admitted spaces; demotion retires the open editor', async t => {
  const f = await deskLoopback(t, profile);
  const rm = f.members!;
  const token = f.tokens.reader;
  const settings = f.settings!;
  const path = `${f.urls.shared}/settings`;
  const hidden = `${f.urls.restricted}/settings`;
  const missing = await generic(f);
  const before = await settings.read(f.spaces.shared.id, token);
  const other = await settings.read(f.spaces.restricted.id, f.tokens.reviewer);
  if (before.kind !== 'present' || other.kind !== 'present') assert.fail('expected both initial settings rows');
  const proof = rm.settingsProof();
  const save = (url: string, csrf: string, ref: { settingsId: string; revision: bigint }, displayName: string) =>
    f.get(url, token, { method: 'POST', headers: { origin: f.origin, 'content-type': 'application/json', 'x-desk-csrf': csrf },
      body: JSON.stringify({ settingsId: ref.settingsId, revision: String(ref.revision), displayName }) });
  const editor = async () => {
    const res = await f.get(path, token);
    assert.equal(res.status, 200);
    const fields = /data-csrf="([^"]+)" data-settings-id="([^"]+)" data-revision="([1-9]\d*)"/u.exec(await res.text());
    assert(fields, 'server-rendered name editor');
    return { csrf: fields[1]!, settingsId: fields[2]!, revision: BigInt(fields[3]!) };
  };
  const change = async (role: MembershipRole) => {
    const list = await roleRoster(f);
    await result(await setRole(f, list.roleCsrf, list.roleForm(rm.target, role)), 200, 'role-changed');
    assert.equal(rm.settingsProof(), proof, 'the role edit did not issue new settings rights');
  };

  await denied(await f.get(path, token), missing);
  await change('admin');
  assert.deepEqual(await settings.read(f.spaces.shared.id, token), before, 'promotion itself did not edit the settings row');
  const grant = await editor();
  await denied(await f.get(hidden, token), missing);
  await denied(await save(hidden, grant.csrf, other.value, '不应更改'), missing);
  assert.deepEqual(await settings.read(f.spaces.restricted.id, f.tokens.reviewer), other);
  const displayName = '协作空间的新名称';
  const saved = await save(path, grant.csrf, grant, displayName);
  assert.equal(saved.status, 200);
  assert.equal(await saved.text(), '{"kind":"saved","complete":"desk-space-name:v1"}\n');
  const after = await settings.read(f.spaces.shared.id, f.tokens.reviewer);
  if (after.kind !== 'present') assert.fail('an independent admin must read the new row');
  assert.deepEqual(after.value, { ...before.value, displayName, revision: before.value.revision + 1n });
  const open = await editor();
  assert.equal(open.revision, after.value.revision);
  await change('member');
  await denied(await f.get(path, token), missing);
  await denied(await save(path, open.csrf, open, '旧表单不能更改名称'), missing);
  assert.equal((await f.get(f.urls.shared, token)).status, 200, 'demotion does not remove ordinary space access');
  const final = await settings.read(f.spaces.shared.id, f.tokens.reviewer);
  assert(final.kind === 'present');
  assert.deepEqual(final.value, after.value);
  assert.deepEqual(f.writeCalls, []);
});
