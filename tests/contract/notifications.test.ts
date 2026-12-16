import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MembershipFormContext } from '../../src/server/membership-forms.js';
import { createNotificationPreferences } from '../../src/server/notification-preferences.js';
import { deskLoopback } from '../support/desk-loopback.js';

const path = '/account/notifications';
const profile = { members: true, entry: true, commands: 'local-compose', rename: true } as const;
type Fixture = Awaited<ReturnType<typeof deskLoopback>>;

async function read(f: Fixture, token: string) {
  const response = await f.get(path, token);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('set-cookie'), null);
  return response.text();
}

function controls(html: string) {
  assert.equal([...html.matchAll(/<form method="post" action="\/account\/notifications"/gu)].length, 2);
  const csrf = /name="csrf" value="([\w-]+)"/u.exec(html)?.[1];
  const version = /name="version" value="([\w-]+)"/u.exec(html)?.[1];
  assert(csrf && version);
  assert([...html.matchAll(/href="([^"]+)"/gu)].every(([, href]) => !href!.includes(csrf) && !href!.includes(version)));
  return { csrf, version };
}

function post(f: Fixture, token: string | undefined, fields: Record<string, string>, origin = f.origin) {
  return f.get(path, token, { method: 'POST', redirect: 'manual', body: new URLSearchParams(fields), headers: { origin } });
}

async function status(result: Response, code: number) {
  assert.equal(result.status, code);
  assert.equal(result.headers.get('set-cookie'), null);
  assert.equal(result.headers.get('location'), code === 303 ? path : null);
  return result.text();
}

function assertDefault(html: string) {
  assert.match(html, /所有通知均关闭/u);
  assert.match(html, /未启用每日摘要/u);
  assert.match(html, /name="timezone" value="UTC"/u);
  assert.doesNotMatch(html, /name="(?:dm|email|digest)" value="yes" checked|<time datetime=/u);
}

const update = { intent: 'save', timezone: 'Asia/Kathmandu', dm: 'yes', email: 'yes', digest: 'yes' };

test('K.notifications: only the same current member can save; a new GET reads local preferences and leaves Board and sessions alone', async t => {
  const f = await deskLoopback(t, profile);
  const rm = f.members!;
  const reader = f.tokens.reader;
  const sibling = rm.secondTargetToken;
  const other = rm.survivorToken;
  const config = rm.config();
  const board = rm.boardRevision();
  const missing = await status(await f.get('/absent'), 404);
  for (const token of [undefined, f.entry!.uninvitedToken, rm.wrongScopeToken]) {
    assert.equal(await status(await f.get(path, token), 404), missing);
    assert.equal(await status(await post(f, token, update), 404), missing);
  }
  assert.equal(await status(await f.get(`${path}?actor=someone`, reader), 404), missing);
  const initial = await read(f, reader);
  assertDefault(initial);
  assert.match(initial, /不是服务商订阅状态/u);
  assert.match(initial, /未安装调度、经授权的投递或回执/u);
  const first = controls(initial);
  const siblingFirst = controls(await read(f, sibling));
  const otherFirst = controls(await read(f, other));
  assert.equal(await status(await post(f, sibling, { ...first, ...update }), 404), missing);
  assert.equal(await status(await post(f, other, { ...first, ...update }), 404), missing);
  assert.equal(await status(await post(f, reader, { ...first, ...update }, 'https://not-desk.invalid'), 404), missing);
  for (const fields of [
    { ...update, timezone: 'Asia/Not_A_Zone' }, { ...update, timezone: '+05:45' },
    { ...update, digest: 'false' }, { ...update, recipient: 'somebody-else' },
    { intent: 'save', timezone: 'UTC' }, { intent: 'unsubscribe', timezone: 'UTC' },
  ]) {
    const refused = await status(await post(f, reader, { ...first, ...fields }), 400);
    assert.doesNotMatch(refused, /name="(?:csrf|version|timezone)"|somebody-else|Asia\/Not_A_Zone/u);
    assertDefault(await read(f, reader));
  }
  const duplicate = await f.get(path, reader, { method: 'POST', redirect: 'manual',
    body: new URLSearchParams([...Object.entries({ ...first, ...update }), ['dm', 'yes']]), headers: { origin: f.origin } });
  assert.equal(await status(duplicate, 404), missing);
  assert.equal(await status(await post(f, reader, { ...first, ...update }), 303), '');
  const saved = await read(f, reader);
  assert.match(saved, /name="timezone" value="(Asia\/Kathmandu|Asia\/Katmandu)"/u);
  for (const field of ['dm', 'email', 'digest']) assert(saved.includes(`name="${field}" value="yes" checked`));
  assert.match(saved, /<time datetime="[^"]+T03:15:00\.000Z">[^<]+ 09:00 Asia\/(Kathmandu|Katmandu)<\/time>/u);
  assert.equal(controls(await read(f, other)).version, otherFirst.version);
  assertDefault(await read(f, other));
  assert.match(await read(f, sibling), /name="dm" value="yes" checked/u);
  await status(await post(f, sibling, { ...siblingFirst, intent: 'unsubscribe' }), 409);
  const second = controls(saved);
  await status(await post(f, reader, { ...second, intent: 'unsubscribe' }), 303);
  const optedOut = await read(f, reader);
  assertDefault(optedOut);
  await status(await post(f, reader, { ...first, ...update }), 409);
  await status(await post(f, reader, { ...controls(optedOut), ...update }), 303);
  await status(await post(f, reader, { ...second, intent: 'unsubscribe' }), 409);
  assert.match(await read(f, reader), /name="dm" value="yes" checked/u);
  assert.deepEqual(rm.config(), config);
  assert.equal(rm.boardRevision(), board);
  assert.deepEqual(f.writeCalls, []);
  assert.deepEqual(rm.lifecycleWrites, []);
});

test('K.notifications: roster removal prunes preferences; team withdrawal hides the whole surface', async t => {
  const f = await deskLoopback(t, profile);
  const rm = f.members!;
  const reader = f.tokens.reader;
  const admin = f.tokens.reviewer;
  const config = rm.config()!;
  await status(await post(f, reader, { ...controls(await read(f, reader)), ...update }), 303);
  const previouslyCurrent = controls(await read(f, reader));
  const adminForm = controls(await read(f, admin));
  const missing = await status(await f.get('/absent'), 404);
  rm.publishOrdinaryPolicy({ ...config, roster: config.roster.filter(({ identity }) =>
    identity.issuer !== rm.target.issuer || identity.subject !== rm.target.subject) });
  assert.equal(await status(await f.get(path, reader), 404), missing);
  assert.equal(await status(await post(f, reader, { ...previouslyCurrent, intent: 'unsubscribe' }), 404), missing);
  rm.publishOrdinaryPolicy(config);
  assertDefault(await read(f, reader));
  await status(await post(f, reader, { ...previouslyCurrent, ...update }), 409);
  assertDefault(await read(f, reader));
  rm.withdrawAdmin();
  assert.equal(await status(await f.get(path, admin), 404), missing);
  assert.equal(await status(await post(f, admin, { ...adminForm, ...update }), 404), missing);
  assertDefault(await read(f, reader));
  assert.deepEqual(f.writeCalls, []);
});

test('K.notifications: digest preview uses each local calendar date at 09:00, not a fixed UTC interval', () => {
  const service = createNotificationPreferences();
  const who = { issuer: 'https://identity.invalid', subject: 'reader' };
  const scope = { tenantId: 'team', installationId: 'desk' };
  const config = { ...scope, boardId: 'local', roster: [{ identity: who, role: 'member' as const }], spaces: [] };
  const ctx: MembershipFormContext = {
    config, caller: { ...scope, teamMember: true, identity: who }, now: 0, issuer: who.issuer,
    version: 'fixture', versionFor: () => 'fixture', current: () => true, access: () => false,
    eligible: () => true, change: () => assert.fail('preference updates do not publish membership config'),
  };
  service.prune(config);
  for (const [timezone, now, next, wall] of [
    ['America/New_York', '2026-03-07T13:59:59Z', '2026-03-07T14:00:00.000Z', '2026-03-07 09:00'],
    ['America/New_York', '2026-03-07T14:00:00Z', '2026-03-08T13:00:00.000Z', '2026-03-08 09:00'],
    ['America/New_York', '2026-10-31T13:00:00Z', '2026-11-01T14:00:00.000Z', '2026-11-01 09:00'],
    ['Asia/Kathmandu', '2026-03-07T22:00:00Z', '2026-03-08T03:15:00.000Z', '2026-03-08 09:00'],
    ['Australia/Lord_Howe', '2026-04-03T22:00:00Z', '2026-04-04T22:30:00.000Z', '2026-04-05 09:00'],
    ['Pacific/Apia', '2011-12-29T19:00:00Z', '2011-12-30T19:00:00.000Z', '2011-12-31 09:00'],
  ] as const) {
    const current = { ...ctx, now: Date.parse(now) / 1000 };
    assert.deepEqual(service.save(current, new Map(Object.entries({ ...update, timezone }))), { redirect: path });
    const result = service.page(current, { 'preferences.self': 'fixture' });
    assert('page' in result);
    assert(result.page.body.includes(`<time datetime="${next}">${wall} `), `${timezone} at ${now}`);
  }
});
