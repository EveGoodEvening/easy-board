import assert from 'node:assert/strict';
import test from 'node:test';
import { authorizeSpaceAction } from '../../src/server/access.js';
import type { SubjectId } from '../../src/server/config.js';
import { deskLoopback } from '../support/desk-loopback.js';

const profile = { members: true, entry: true, commands: 'local-compose', rename: true } as const;
const index = '/members/space-access';
const editPath = (id: string) => `${index}/${encodeURIComponent(id)}`;
type Fixture = Awaited<ReturnType<typeof deskLoopback>>;
const entities: Record<string, string> = { '&quot;': '"', '&#39;': "'", '&lt;': '<', '&gt;': '>', '&amp;': '&' };

async function editor(f: Fixture, path: string, token = f.tokens.reviewer) {
  const response = await f.get(path, token);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.match(response.headers.get('content-security-policy') ?? '', /form-action 'self'/u);
  const html = await response.text();
  const forms = [...html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gu)].map(([, attrs, body]) => {
    assert.match(attrs!, /method="post"/u);
    assert(attrs!.includes(`action="${path}"`));
    assert.match(body!, /<button type="submit" name="confirm" value="1">确认/u);
    const fields = new URLSearchParams({ confirm: '1' });
    for (const [, name, escaped] of body!.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/gu))
      fields.append(name!, escaped!.replace(/&(?:quot|#39|lt|gt|amp);/gu, value => entities[value]!));
    assert.deepEqual([...fields.keys()].sort(), ['confirm', 'csrf', 'issuer', 'mode', 'subject', 'version']);
    return fields;
  });
  return {
    html,
    find(person: SubjectId, mode: string) {
      return forms.find(values => values.get('issuer') === JSON.stringify(person.issuer) &&
        values.get('subject') === JSON.stringify(person.subject) && values.get('mode') === mode);
    },
    get(person: SubjectId, mode: string) {
      const form = this.find(person, mode);
      assert(form, `no server-rendered ${mode} form for exact tuple ${JSON.stringify(person)}`);
      return new URLSearchParams(form);
    },
  };
}

function save(f: Fixture, path: string, fields: URLSearchParams, token = f.tokens.reviewer, origin = f.origin) {
  return f.get(path, token, { method: 'POST', redirect: 'manual', body: fields, headers: { origin } });
}

async function redirect(res: Response, path: string) {
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), path);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  assert.doesNotMatch(await res.text(), /已更改|已保存/u);
}

async function denied(res: Response, missing: string) {
  assert.equal(res.status, 404);
  assert.equal(res.headers.get('location'), null);
  assert.equal(await res.text(), missing);
}

async function namespacedEntry(f: Fixture, token: string, path: string, listed: boolean) {
  const res = await f.get('/entry', token, { redirect: 'manual' });
  if (res.status === 303) {
    assert.equal(res.headers.get('location') === path, listed);
    return;
  }
  assert.equal(res.status, 200);
  assert.equal((await res.text()).includes(`href="${path}"`), listed);
}

const intent = { phase: 'prepare', intent: { text: '检查当前补充说明能力', noSync: true } } as const;

async function prepare(f: Fixture, path: string, token: string) {
  const res = await f.postReply(path, token, await f.replyGrant(path, token), intent);
  assert.equal(res.status, 200);
  assert.equal((await res.json() as { result: { kind: string } }).result.kind, 'prepared');
}

test('K.space-membership: audience changes only the exact tuple and fresh Desk access', { timeout: 14_000 }, async t => {
  const f = await deskLoopback(t, profile);
  const rm = f.members!;
  const { root, restricted } = f.commands!;
  const shared = editPath(f.spaces.shared.id);
  const missing = await (await f.get('/absent')).text();
  const before = rm.config()!;
  const revision = rm.boardRevision();
  const sessions = rm.sessionRows();
  const boardBefore = await f.sdk.thread(root.id, { after: root.id });
  rm.expireSettingsProof(f.spaces.restricted.id);
  const proof = rm.settingsProof();
  assert.equal((await f.settings!.read(f.spaces.restricted.id, f.tokens.reviewer)).kind, 'denied');

  const indexResponse = await f.get(index, f.tokens.reviewer);
  assert.equal(indexResponse.status, 200);
  const listed = await indexResponse.text();
  assert(listed.includes(`href="${shared}"`));
  for (const { id } of [f.spaces.noRights, f.spaces.quiet, f.spaces.restricted]) {
    assert(!listed.includes(id));
    await denied(await f.get(editPath(id), f.tokens.reviewer), missing);
  }
  await denied(await f.get(index, f.tokens.reader), missing);
  await denied(await f.get(shared, rm.secondAdminToken), missing);
  const fresh = await editor(f, shared);
  const staleReply = await f.replyGrant(root.path, f.tokens.reader);
  for (const token of [f.tokens.reader, rm.secondTargetToken, rm.survivorToken]) {
    await namespacedEntry(f, token, f.urls.shared, true);
    assert.equal((await f.get(f.urls.shared, token)).status, 200);
    assert.equal((await f.get(root.path, token)).status, 200);
  }
  // This namesake has a different issuer: roster and audience exist, but no matching settings proof.
  await namespacedEntry(f, f.tokens.otherIssuer, f.urls.shared, false);
  await prepare(f, root.path, f.tokens.reader);
  await redirect(await save(f, shared, fresh.get(rm.target, 'remove-audience')), shared);
  const after = await editor(f, shared);
  assert(after.find(rm.target, 'add-audience'));
  assert(!after.find(rm.target, 'remove-approver'));
  assert(after.find(rm.namesake, 'remove-approver'));
  assert(after.find(rm.survivor, 'remove-approver'));
  const keep = (person: SubjectId) => person.issuer !== rm.target.issuer || person.subject !== rm.target.subject;
  assert.deepEqual(rm.config(), { ...before, spaces: before.spaces.map(space => space.id === f.spaces.shared.id ? {
    ...space, audience: space.audience.filter(keep), approvers: space.approvers.filter(keep),
  } : space) });
  for (const token of [f.tokens.reader, rm.secondTargetToken]) {
    assert.deepEqual((await f.auth.authenticate(token))?.identity, rm.target);
    await namespacedEntry(f, token, f.urls.shared, false);
    for (const path of [f.urls.shared, root.path, restricted.path]) await denied(await f.get(path, token), missing);
    assert.equal((await f.postReply(root.path, token, staleReply, intent)).status, 404);
  }
  await namespacedEntry(f, f.tokens.otherIssuer, f.urls.shared, false);
  await prepare(f, root.path, rm.survivorToken);
  assert.equal((await f.settings!.read(f.spaces.restricted.id, f.tokens.reviewer)).kind, 'denied');
  assert.equal(rm.settingsProof(), proof);
  assert.equal(rm.boardRevision(), revision);
  assert.deepEqual(rm.sessionRows(), sessions);
  assert.deepEqual(rm.lifecycleWrites, []);
  assert.deepEqual(await f.sdk.thread(root.id, { after: root.id }), boardBefore);
  assert.deepEqual(f.writeCalls, []);
});

test('K.space-membership: restricted additions and designated approval require separate rights', { timeout: 14_000 }, async t => {
  const f = await deskLoopback(t, profile);
  const rm = f.members!;
  const id = f.spaces.restricted.id;
  const path = editPath(id);
  const detail = f.commands!.restricted;
  const before = rm.config()!;
  const proof = rm.settingsProof();
  const revision = rm.boardRevision();
  const missing = await (await f.get('/absent')).text();
  const boardBefore = await f.sdk.thread(detail.id);
  const original = await editor(f, path);
  await denied(await f.get(f.urls.restricted, f.tokens.reader), missing);
  await denied(await f.get(detail.path, f.tokens.reader), missing);
  await redirect(await save(f, path, original.get(rm.target, 'add-audience')), path);
  const current = await editor(f, path);
  assert(current.find(rm.target, 'add-approver'));
  assert(!current.find(rm.target, 'remove-approver'));
  assert(current.find(rm.namesake, 'add-audience'));
  await namespacedEntry(f, f.tokens.reader, f.urls.restricted, true);
  assert.equal((await f.get(f.urls.restricted, f.tokens.reader)).status, 200);
  await prepare(f, detail.path, f.tokens.reader);
  await redirect(await save(f, path, current.get(rm.target, 'add-approver')), path);
  const readback = await editor(f, path);
  assert(readback.find(rm.target, 'remove-approver'));
  const config = rm.config()!;
  assert.deepEqual(config, { ...before, spaces: before.spaces.map(space => space.id === id ? {
    ...space, audience: [...space.audience, rm.target], approvers: [rm.target],
  } : space) });
  await denied(await f.get(detail.path, f.tokens.otherIssuer), missing);
  const check = { spaceId: id, actor: rm.target, action: 'approve' } as const;
  const caller = { ...before, identity: rm.target, teamMember: true };
  assert.equal(authorizeSpaceAction(config, caller, check, undefined).allowed, false);
  assert.equal(authorizeSpaceAction(config, caller, check, { ...config, spaceId: id, actions: ['approve'] }).allowed, true);
  assert.equal(rm.settingsProof(), proof);
  assert.equal(rm.boardRevision(), revision);
  assert.deepEqual(await f.sdk.thread(detail.id), boardBefore);
  assert.deepEqual(f.writeCalls, []);
});

test('K.space-membership: malformed, stale, withdrawn and route/actor-mismatched forms cannot grant access', { timeout: 14_000 }, async t => {
  const f = await deskLoopback(t, profile);
  const rm = f.members!;
  const shared = editPath(f.spaces.shared.id);
  const restricted = editPath(f.spaces.restricted.id);
  const missing = await (await f.get('/absent')).text();
  const fromRestricted = await editor(f, restricted);
  const original = fromRestricted.get(rm.target, 'add-audience');
  const before = f.currentPublication();
  const reject = async (res: Response) => {
    assert(res.status >= 400, `unexpected write receipt: ${res.status}`);
    assert.equal(res.headers.get('location'), null);
    assert.doesNotMatch(await res.text(), /desk-space-members|已更改|已保存/u);
  };
  await reject(await save(f, shared, original));
  await reject(await save(f, restricted, original, await rm.newAdminSession()));
  await reject(await save(f, restricted, original, f.tokens.reviewer, 'https://other.invalid'));
  const rename = await f.auth.csrfToken(f.tokens.reviewer, 'space.configure');
  assert(rename);
  for (const override of [{ mode: 'approve' }, { confirm: '' }, { issue: 'true' }, { issuer: '' }, { subject: 'not-json' }, { csrf: rename }]) {
    const changed = new URLSearchParams(original);
    for (const [key, value] of Object.entries(override)) changed.set(key, value!);
    await reject(await save(f, restricted, changed));
  }
  const duplicate = new URLSearchParams(original);
  duplicate.append('mode', 'add-approver');
  await reject(await save(f, restricted, duplicate));
  const self = new URLSearchParams(original);
  const caller = (await f.auth.authenticate(f.tokens.reviewer))!.identity;
  self.set('issuer', JSON.stringify(caller.issuer));
  self.set('subject', JSON.stringify(caller.subject));
  self.set('mode', 'remove-audience');
  await denied(await save(f, restricted, self), missing);
  const notAudience = new URLSearchParams(original);
  notAudience.set('mode', 'add-approver');
  await reject(await save(f, restricted, notAudience));
  let targetReads = 0;
  f.entry!.teamResult('reader', () => ++targetReads === 1);
  await denied(await save(f, restricted, original), missing);
  assert.equal(targetReads, 2);
  assert.equal(f.currentPublication(), before);
  f.entry!.observeReader(null);
  f.entry!.teamResult('reader', () => { throw new Error('independent team directory unavailable'); });
  await reject(await save(f, restricted, original));
  assert(!(await editor(f, restricted)).find(rm.target, 'add-audience'));
  assert.equal(f.currentPublication(), before);

  // Initial target has no current team proof, but the admin can still remove the dormant audience row.
  const onShared = await editor(f, shared);
  const inactive = onShared.get(rm.target, 'remove-audience');
  await redirect(await save(f, shared, inactive), shared);
  const after = f.currentPublication();
  await reject(await save(f, shared, inactive));
  assert.equal(f.currentPublication(), after);
  f.entry!.teamResult('reader');
  f.entry!.observeReader();
  const stale = (await editor(f, restricted)).get(rm.target, 'add-audience');
  rm.expireSettingsProof(f.spaces.restricted.id);
  const withdrawn = f.currentPublication();
  await reject(await save(f, restricted, stale));
  await denied(await f.get(restricted, f.tokens.reviewer), missing);
  assert.equal(f.currentPublication(), withdrawn);
  assert.deepEqual(f.writeCalls, []);
});

test('K.space-membership: original authority is checked at the edit and again at receipt', { timeout: 20_000 }, async t => {
  for (const ordinal of [2, 3] as const) await t.test(ordinal === 2 ? 'before edit' : 'after edit', async sub => {
    const f = await deskLoopback(sub, profile);
    const rm = f.members!;
    const id = f.spaces.restricted.id;
    const path = editPath(id);
    const before = rm.config()!;
    const publication = f.currentPublication();
    const missing = await (await f.get('/absent')).text();
    const form = (await editor(f, path)).get(rm.target, 'add-audience');
    const gate = rm.pauseLookup(f.tokens.reviewer, ordinal, 'after');
    const response = save(f, path, form);
    try {
      await Promise.race([gate.entered, response.then(() => assert.fail('edit returned before the held lookup'))]);
      if (ordinal === 2) rm.expireSettingsProof(id);
      else rm.withdrawAdmin();
    } finally { gate.release(); }
    await denied(await response, missing);
    if (ordinal === 2) {
      assert.equal(f.currentPublication(), publication);
      assert.deepEqual(rm.config(), before);
    } else {
      const after = rm.config()!;
      assert.notEqual(f.currentPublication(), publication);
      assert.deepEqual(after, { ...before, spaces: before.spaces.map(s => s.id === id ?
        { ...s, audience: [...s.audience, rm.target] } : s) });
      assert.throws(rm.originalOwner.publish, /Stale Desk roster policy/u);
      assert.throws(() => rm.publishOrdinaryPolicy(structuredClone(before)), /current Desk membership and space lists/u);
      assert.equal(rm.config(), after);
    }
    assert.deepEqual(f.writeCalls, []);
  });
});
