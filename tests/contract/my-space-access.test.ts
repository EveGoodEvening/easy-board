import assert from 'node:assert/strict';
import test from 'node:test';
import { mySpaceAccess } from '../../src/server/my-space-access.js';
import { deskLoopback } from '../support/desk-loopback.js';

const fragmentId = 'desk-my-space-access';

function explanation(html: string): string {
  const details = html.match(/<details\b([^>]*\bid="desk-my-space-access"[^>]*)>([\s\S]*?)<\/details>/gu);
  assert.equal(details?.length, 1);
  assert.doesNotMatch(details![0]!.split('>')[0]!, /\bopen\b/u);
  return details![0]!;
}

function registrations(fragment: string): string[] {
  return [...fragment.matchAll(/<li>([^<]*)<\/li>/gu)].map(([, text]) => text!);
}

function executionIsNotOffered(fragment: string) {
  assert.match(fragment, /在 Desk 执行审批：未启用/u);
  assert.match(fragment, /Board 已登记范围[^<]*不是你的个人权限[^<]*不代表操作已经验证/u);
  assert.doesNotMatch(fragment, /<(?:a|button|form|input|script)\b/u);
}

test('Desk approval designation is independent of Board registration and cannot execute approval', () => {
  const noDesignation = explanation(mySpaceAccess(false, ['read', 'approve']));
  assert.match(noDesignation, /Desk 审批人：否/u);
  assert.deepEqual(registrations(noDesignation), ['读取：已登记', '新增：未登记', '回复：未登记', '审批：已登记']);
  executionIsNotOffered(noDesignation);

  const designation = explanation(mySpaceAccess(true, ['read']));
  assert.match(designation, /Desk 审批人：是/u);
  assert.deepEqual(registrations(designation), ['读取：已登记', '新增：未登记', '回复：未登记', '审批：未登记']);
  executionIsNotOffered(designation);
});

test('selected-space GET explains exact admitted scope without affecting ordinary reads', { timeout: 14_000 }, async t => {
  const f = await deskLoopback(t, { members: true, entry: true, commands: 'local-compose', create: true });
  const roster = f.members!;
  const ordinary = f.tokens.reader;
  const other = f.tokens.empty;
  const detail = f.commands!.root.path;

  const shared = await f.get(f.urls.shared, ordinary);
  assert.equal(shared.status, 200);
  assert.equal(shared.headers.get('cache-control'), 'private, no-store');
  const sharedHtml = await shared.text();
  assert.match(sharedHtml, /<title>空间看板/u);
  assert(sharedHtml.includes(`href="${detail}"`));
  const self = explanation(sharedHtml);
  assert.match(self, /Desk 中读取：已通过/u);
  assert.match(self, /Desk 审批人：是/u);
  assert.deepEqual(registrations(self), ['读取：已登记', '新增：已登记', '回复：已登记', '审批：未登记']);
  executionIsNotOffered(self);
  for (const identity of [roster.target, roster.secondAdmin, roster.survivor, roster.literal, roster.namesake]) {
    assert(!self.includes(identity.issuer));
    assert(!self.includes(identity.subject));
  }
  const observed = f.requests.find(({ path, method }) => path === f.urls.shared && method === 'GET');
  assert(observed?.operations.some(({ channel, kind }) => channel === f.spaces.shared.id && kind === 'poll'));

  const empty = await f.get(f.urls.empty, other);
  assert.equal(empty.status, 200);
  const otherSelf = explanation(await empty.text());
  assert.match(otherSelf, /Desk 审批人：否/u);
  assert.deepEqual(registrations(otherSelf), ['读取：已登记', '新增：已登记', '回复：未登记', '审批：未登记']);

  for (const path of ['/', detail]) {
    const normal = await f.get(path, ordinary);
    assert.equal(normal.status, 200, path);
    assert(!(await normal.text()).includes(fragmentId));
  }

  const missing = await f.get('/absent', ordinary);
  assert.equal(missing.status, 404);
  const missingText = await missing.text();
  assert(!missingText.includes(fragmentId));
  for (const path of [f.urls.restricted, f.urls.noRights]) {
    const denied = await f.get(path, ordinary);
    assert.equal(denied.status, 404);
    assert.equal(await denied.text(), missingText);
    assert.deepEqual(f.requests.find(request => request.path === path)?.operations, []);
  }
  assert.deepEqual(f.writeCalls, []);
});
