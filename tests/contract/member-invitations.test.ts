import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MembershipRole } from '../../src/server/config.js';
import { deskLoopback } from '../support/desk-loopback.js';

const profile = { members: true, entry: true, commands: 'local-compose', rename: true } as const;
const manager = '/members/invitations';
const inbox = '/invitations';
const issuePath = `${manager}/issue`;
const revokePath = `${manager}/revoke`;
const acceptPath = `${inbox}/accept`;
type Fixture = Awaited<ReturnType<typeof deskLoopback>>;

async function read(f: Fixture, path: string, token: string) {
  const response = await f.get(path, token);
  assert.equal(response.status, 200, path);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  return response.text();
}

function form(html: string, path: string) {
  const start = html.indexOf(`<form method="post" action="${path}"`);
  assert.notEqual(start, -1, `native form for ${path}`);
  const markup = html.slice(start, html.indexOf('</form>', start));
  const fields = Object.fromEntries(Array.from(markup.matchAll(/name="(csrf|version|invitation|intent)" value="([^"]+)"/gu),
    ([, name, value]) => [name!, value!]));
  assert(fields.csrf);
  assert(fields.version);
  assert(fields.intent);
  return fields;
}

function post(f: Fixture, path: string, token: string, fields: Record<string, string>, headers?: Record<string, string>) {
  return f.get(path, token, { method: 'POST', redirect: 'manual', body: new URLSearchParams(fields),
    headers: { origin: f.origin, ...headers } });
}

async function moved(response: Response, destination: string) {
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), destination);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  await response.text();
}

async function denied(response: Response, missing: string) {
  assert.equal(response.status, 404);
  assert.equal(await response.text(), missing);
}

async function invitee(f: Fixture) {
  const token = f.entry!.uninvitedToken;
  const session = await f.auth.authenticate(token);
  assert(session);
  return { token, identity: session.identity };
}

async function issue(f: Fixture, subject: string, role?: MembershipRole) {
  const admin = f.tokens.reviewer;
  const fields: Record<string, string> = { ...form(await read(f, manager, admin), issuePath), subject, ...(role && { role }) };
  await moved(await post(f, issuePath, admin, fields), manager);
  return fields;
}

function assertNoOffer(html: string) {
  assert.match(html, /没有可接受的邀请/u);
  assert.doesNotMatch(html, /name="invitation"/u);
}

test('K.invitations: only the exact recipient can accept; the Desk roster changes without a space or Board grant', async t => {
  const f = await deskLoopback(t, profile);
  const admin = f.tokens.reviewer;
  const { token, identity } = await invitee(f);
  const rm = f.members!;
  const original = rm.config()!;
  const roster = original.roster.filter(({ identity: who }) => who.issuer !== rm.target.issuer || who.subject !== rm.target.subject);
  rm.publishOrdinaryPolicy({ ...original, roster, spaces: original.spaces.map(space => space.id === f.spaces.shared.id ?
    { ...space, audience: [...space.audience, identity], approvers: [...space.approvers, identity] } : space) });
  rm.independentlyBindCurrentProof();
  const seeded = rm.config()!;
  const board = rm.boardRevision();
  const missing = await (await f.get('/absent')).text();
  const firstEntry = await f.get('/entry', token);
  assert(firstEntry.status === 200 || firstEntry.status === 403);
  assert.match(await firstEntry.text(), /href="\/invitations"/u);
  await denied(await f.get(manager, token), missing);
  await denied(await f.get(manager, rm.survivorToken), missing);
  await denied(await f.get(inbox, rm.wrongScopeToken), missing);
  assertNoOffer(await read(f, inbox, token));
  assert.deepEqual(rm.config(), seeded, 'GET never admits');

  const fields = await issue(f, identity.subject);
  const replay = await post(f, issuePath, admin, fields);
  assert.equal(replay.status, 409);
  const recovery = /class="retry" data-read href="([^"]+)"/u.exec(await replay.text())?.[1];
  assert.equal(recovery, manager);
  assert(form(await read(f, recovery, admin), issuePath).csrf);
  const managerPage = await read(f, manager, admin);
  const revoke = form(managerPage, revokePath);
  const links = [...managerPage.matchAll(/href="([^"]+)"/gu)].map(([, href]) => href!);
  assert(links.every(href => !href.includes(revoke.invitation!)), 'the invitation ID does not appear in a URL');
  const other = await read(f, inbox, rm.survivorToken);
  assertNoOffer(other);
  assert(!other.includes(identity.subject));
  const accepted = form(await read(f, inbox, token), acceptPath);
  assert.equal(accepted.invitation, revoke.invitation);
  await denied(await post(f, acceptPath, rm.survivorToken, accepted), missing);
  await issue(f, rm.target.subject);
  const otherForm = form(await read(f, inbox, f.tokens.reader), acceptPath);
  assert.notEqual(otherForm.invitation, accepted.invitation);
  await denied(await post(f, acceptPath, f.tokens.reader, { ...otherForm, invitation: accepted.invitation! }), missing);
  await denied(await post(f, acceptPath, token, { ...accepted, intent: 'revoke' }), missing);
  await denied(await post(f, acceptPath, token, { ...accepted, actor: identity.subject }), missing);
  const latestRevoke = form(await read(f, manager, admin), revokePath);
  assert(fields.csrf);
  await denied(await post(f, revokePath, admin, { ...latestRevoke, csrf: fields.csrf }), missing);
  await denied(await post(f, acceptPath, token, accepted, { origin: 'https://not-desk.invalid' }), missing);
  assert.deepEqual(rm.config(), seeded, 'issuance and refusals do not change membership');

  await moved(await post(f, acceptPath, token, accepted), '/entry');
  const duplicate = await post(f, acceptPath, token, accepted);
  assert(duplicate.status === 409 || duplicate.status === 404);
  await duplicate.text();
  assert.match(await read(f, '/entry', token), /当前没有可访问的空间/u);
  assert.match(await read(f, '/members', admin), new RegExp(`标识 <code>&quot;${identity.subject}&quot;</code>`, 'u'));
  assert.deepEqual(rm.config(), { ...original, roster: [...roster, { identity, role: 'member' }] });
  assert.equal(rm.boardRevision(), board);
  await denied(await f.get(f.urls.shared, token), missing);
  assertNoOffer(await read(f, inbox, token));
  assert.deepEqual(f.writeCalls, []);
});

test('K.invitations: a reissue, explicit revocation and exact expiry invalidate specific offers', async t => {
  const f = await deskLoopback(t, profile);
  const admin = f.tokens.reviewer;
  const rm = f.members!;
  const { token, identity } = await invitee(f);
  const original = rm.config()!;
  const missing = await (await f.get('/absent')).text();
  await issue(f, identity.subject);
  const old = form(await read(f, inbox, token), acceptPath);
  await issue(f, identity.subject, 'admin');
  const currentInbox = await read(f, inbox, token);
  assert.match(currentInbox, /Desk 角色：管理员/u);
  const replacement = form(currentInbox, acceptPath);
  assert.notEqual(replacement.invitation, old.invitation);
  await denied(await post(f, acceptPath, token, { ...replacement, invitation: old.invitation! }), missing);

  const revoke = form(await read(f, manager, admin), revokePath);
  await denied(await post(f, revokePath, admin, { ...revoke, invitation: old.invitation! }), missing);
  assert.equal(revoke.invitation, replacement.invitation);
  await moved(await post(f, revokePath, admin, revoke), manager);
  assertNoOffer(await read(f, inbox, token));
  const revoked = await post(f, acceptPath, token, replacement);
  assert(revoked.status === 404 || revoked.status === 409);
  await revoked.text();

  const start = rm.authTime();
  await issue(f, identity.subject);
  const expiring = form(await read(f, inbox, token), acceptPath);
  rm.setAuthTime(start + 3599);
  assert.equal(form(await read(f, inbox, token), acceptPath).invitation, expiring.invitation);
  rm.overrideAdmin(() => { rm.setAuthTime(start + 3600); return true; });
  await denied(await post(f, acceptPath, token, expiring), missing);
  rm.overrideAdmin();
  assertNoOffer(await read(f, inbox, token));
  rm.setAuthTime(start);
  assertNoOffer(await read(f, inbox, token));
  assert.deepEqual(rm.config(), original);
  assert.deepEqual(f.writeCalls, []);
});

test('K.invitations: an inviter losing the role, the manager rebind and last-manager retirement never restore an offer', async t => {
  const f = await deskLoopback(t, profile);
  const rm = f.members!;
  const admin = f.tokens.reviewer;
  const { token, identity } = await invitee(f);
  const original = rm.config()!;
  const missing = await (await f.get('/absent')).text();
  const inviter = (await f.auth.authenticate(admin))!.identity;
  await issue(f, identity.subject);

  // Use the existing protected role editor for both canonical transitions.
  for (const role of ['member', 'admin'] as const) {
    const roster = await read(f, '/members', rm.secondAdminToken);
    const csrf = /\bdata-role-csrf="([^"]+)"/u.exec(roster)?.[1];
    const edit = Array.from(roster.matchAll(/data-member-role="([^"]+)"/gu), ([, encoded]) =>
      JSON.parse(decodeURIComponent(encoded!)) as { target: typeof inviter; role: MembershipRole; context: string })
      .find(value => value.role === role && value.target.issuer === inviter.issuer && value.target.subject === inviter.subject);
    assert(csrf && edit);
    const response = await f.get('/members/set-role', rm.secondAdminToken, { method: 'POST', body: JSON.stringify(edit),
      headers: { origin: f.origin, 'content-type': 'application/json', 'x-desk-csrf': csrf } });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { kind: 'role-changed', complete: 'desk-members:v1' });
    assertNoOffer(await read(f, inbox, token));
  }
  const current = rm.config()!;
  assert.deepEqual(current, original);
  rm.publishOrdinaryPolicy({ ...current, roster: current.roster.filter(({ identity: who }) =>
    who.issuer !== rm.secondAdmin.issuer || who.subject !== rm.secondAdmin.subject) });
  const singleAdmin = rm.config()!;
  assert.equal(singleAdmin.roster.filter(row => row.role === 'admin').length, 1);
  await issue(f, identity.subject);
  const held = form(await read(f, inbox, token), acceptPath);
  rm.replaceHandler();
  assertNoOffer(await read(f, inbox, token));
  const oldHandler = await post(f, acceptPath, token, held);
  assert(oldHandler.status === 404 || oldHandler.status === 409);
  await oldHandler.text();

  await issue(f, identity.subject);
  const retiring = form(await read(f, inbox, token), acceptPath);
  let inviterReads = 0;
  rm.overrideAdmin(() => ++inviterReads === 1);
  await denied(await post(f, acceptPath, token, retiring), missing);
  assert.equal(inviterReads, 2, 'the inviter is checked again at enrollment');
  assert.deepEqual(rm.config(), singleAdmin);
  rm.overrideAdmin(() => { throw new Error('independent team directory unavailable'); });
  assertNoOffer(await read(f, inbox, token));
  await denied(await post(f, acceptPath, token, retiring), missing);
  assert.deepEqual(rm.config(), singleAdmin);
  rm.overrideAdmin();
  assert.equal(form(await read(f, inbox, token), acceptPath).invitation, retiring.invitation);
  rm.withdrawAdmin();
  assertNoOffer(await read(f, inbox, token));
  await denied(await post(f, acceptPath, token, retiring), missing);
  assert.deepEqual(rm.config(), singleAdmin);
  rm.retire();
  await denied(await f.get(manager, admin), missing);
  await denied(await f.get(inbox, token), missing);
  await denied(await post(f, acceptPath, token, retiring), missing);
  assert.deepEqual(f.writeCalls, []);
});
