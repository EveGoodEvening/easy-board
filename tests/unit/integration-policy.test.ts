import assert from 'node:assert/strict';
import test from 'node:test';
import { selectGitHubInbound, selectGitHubReply, selectLinearAssociation } from '../../src/domain/integration-policy.js';

const space = { tenantId: 'tenant', installationId: 'desk', boardId: 'board', spaceId: 'space' };
const github = { space, provider: 'github', accountId: 'installation', targetId: 'repo', revision: 'mapping-2' } as const;
const githubMapping = { current: github, verified: true };
const event = { route: github, family: 'comment', eventId: 'event', itemId: 'gh-item', actorId: 'github-actor' } as const;
const inbound = {
  settings: { route: github, inbound: { comment: true } },
  mapping: githubMapping,
  event: { ...event, origin: 'github' },
  history: [{ subject: event, state: 'absent' }],
} as const;

for (const family of ['issue', 'pull-request', 'comment', 'review', 'status'] as const) {
  test(`GitHub ${family} requires its own explicit inbound selection`, () => {
    const subject = { ...event, family };
    const input = { ...inbound, event: { ...subject, origin: 'github', text: 'not provenance' } as const,
      history: [{ subject, state: 'absent' }] as const };
    const otherFamily = family === 'issue' ? 'comment' : 'issue';
    assert.deepEqual(selectGitHubInbound({ ...input, settings: { route: github, inbound: { [otherFamily]: true } } }),
      { kind: 'blocked', reason: 'selection' });
    assert.deepEqual(selectGitHubInbound({ ...input, settings: { route: github, inbound: { [family]: true } } }),
      { kind: 'ready', event: subject });
  });
}

test('GitHub inbound requires the exact verified current scope and a native identified actor', () => {
  for (const route of [
    { ...github, targetId: 'other-repo' },
    { ...github, accountId: 'other-installation' },
    { ...github, space: { ...space, spaceId: 'other-space' } },
    { ...github, space: { ...space, installationId: 'other-desk' } },
    { ...github, revision: 'restored-mapping-1' },
  ]) {
    assert.deepEqual(selectGitHubInbound({ ...inbound, event: { ...inbound.event, route } }),
      { kind: 'blocked', reason: 'target' });
  }
  for (const mapping of [
    { ...githubMapping, verified: false },
    { ...githubMapping, current: { ...github, revision: 'replacement-mapping-3' } },
  ]) {
    assert.deepEqual(selectGitHubInbound({ ...inbound, mapping }), { kind: 'blocked', reason: 'mapping' });
  }
  for (const origin of ['desk', 'slack', 'unknown'] as const) {
    assert.deepEqual(selectGitHubInbound({ ...inbound, event: { ...inbound.event, origin } }),
      { kind: 'blocked', reason: 'source' });
  }
  const anonymous = { route: github, family: event.family, eventId: event.eventId, itemId: event.itemId,
    origin: 'github', text: '@github-actor' } as const;
  assert.deepEqual(selectGitHubInbound({ ...inbound, event: anonymous }), { kind: 'blocked', reason: 'source' });
});

test('GitHub inbound suppresses restored duplicates but does not settle conflicting history', () => {
  const restored = { subject: structuredClone(event), state: 'confirmed' } as const;
  assert.deepEqual(selectGitHubInbound({ ...inbound, history: [restored, restored] }), { kind: 'duplicate' });
  assert.deepEqual(selectGitHubInbound({ ...inbound, history: [] }), { kind: 'reconcile' });
  assert.deepEqual(selectGitHubInbound({ ...inbound, history: [...inbound.history, restored] }), { kind: 'reconcile' });
  assert.deepEqual(selectGitHubInbound({ ...inbound, history: [restored, ...inbound.history] }), { kind: 'reconcile' });
  assert.deepEqual(selectGitHubInbound({ ...inbound, history: [restored], event: { ...inbound.event, actorId: 'other' } }),
    { kind: 'reconcile' });
});

const reply = {
  route: github, itemId: 'gh-item', requestId: 'desk-request', messageId: 'desk-message', messageRevision: 'v1',
  author: { issuer: 'issuer', subject: 'member' },
};
const outbound = {
  settings: { ...inbound.settings, outboundReply: true },
  mapping: githubMapping,
  reply: { ...reply, kind: 'reply', origin: 'desk', rootNoSync: false, noSync: false, text: 'Approved reply text' },
  recipient: { subject: reply, visibility: 'private', allowed: true },
  history: [{ subject: reply, state: 'absent' }],
} as const;

test('GitHub selects only an opt-in Desk reply; enabled outbound never relays external origins', () => {
  assert.deepEqual(selectGitHubReply({ ...outbound, settings: inbound.settings }),
    { kind: 'blocked', reason: 'selection' });
  assert.deepEqual(selectGitHubReply(outbound), {
    kind: 'ready', payload: { repositoryId: 'repo', itemId: 'gh-item', text: 'Approved reply text' },
  });
  for (const origin of ['slack', 'github', 'unknown'] as const) {
    assert.deepEqual(selectGitHubReply({ ...outbound, reply: { ...outbound.reply, origin } }),
      { kind: 'blocked', reason: 'source' });
  }
});

test('GitHub never includes reply text without verified permission for this exact private recipient', () => {
  const { recipient, ...withoutRecipient } = outbound;
  assert.deepEqual(selectGitHubReply(withoutRecipient), { kind: 'blocked', reason: 'privacy' });
  for (const observation of [
    { ...recipient, visibility: 'public' },
    { ...recipient, visibility: 'unknown' },
    { ...recipient, allowed: false },
    { ...recipient, subject: { ...reply, itemId: 'other-item' } },
    { ...recipient, subject: { ...reply, requestId: 'other-request' } },
    { ...recipient, subject: { ...reply, messageRevision: 'old-revision' } },
    { ...recipient, subject: { ...reply, author: { ...reply.author, subject: 'other-member' } } },
  ] as const) {
    assert.deepEqual(selectGitHubReply({ ...outbound, recipient: observation }), { kind: 'blocked', reason: 'privacy' });
  }
  const unknownRoot = { ...reply, kind: 'reply', origin: 'desk', noSync: false, text: outbound.reply.text } as const;
  for (const candidate of [unknownRoot, { ...outbound.reply, rootNoSync: true }, { ...outbound.reply, noSync: true },
    { ...outbound.reply, kind: 'work-note' }] as const) {
    assert.deepEqual(selectGitHubReply({ ...outbound, reply: candidate }), { kind: 'blocked', reason: 'privacy' });
  }
});

test('GitHub outbound rechecks mapping and recipient even on duplicate or unknown delivery', () => {
  for (const state of ['confirmed', 'pending'] as const) {
    const history = [{ subject: structuredClone(reply), state }];
    assert.deepEqual(selectGitHubReply({ ...outbound, history }),
      { kind: state === 'confirmed' ? 'duplicate' : 'reconcile' });
    assert.deepEqual(selectGitHubReply({ ...outbound, history, recipient: { ...outbound.recipient, allowed: false } }),
      { kind: 'blocked', reason: 'privacy' });
    assert.deepEqual(selectGitHubReply({ ...outbound, history, mapping: { ...githubMapping,
      current: { ...github, revision: 'replacement-mapping-3' } } }), { kind: 'blocked', reason: 'mapping' });
  }
});

const linear = { ...github, provider: 'linear', accountId: 'workspace', targetId: 'team' } as const;
const issue = { route: linear, issueId: 'opaque-id' };
const association = { ...issue, requestId: 'desk-request' };
const lookup = { route: linear, mapping: { current: linear, verified: true }, requestId: association.requestId, issue };

test('Linear separates a new association candidate, confirmed existing association, and unknown outcome', () => {
  assert.deepEqual(selectLinearAssociation({ ...lookup, history: [{ subject: association, state: 'absent' }] }),
    { kind: 'ready-to-associate', association });
  assert.deepEqual(selectLinearAssociation({ ...lookup,
    history: [{ subject: structuredClone(association), state: 'confirmed' }] }), { kind: 'existing', association });
  assert.deepEqual(selectLinearAssociation({ ...lookup, history: [] }), { kind: 'reconcile' });
  assert.deepEqual(selectLinearAssociation({ ...lookup, history: [{ subject: association, state: 'pending' }] }),
    { kind: 'reconcile' });
  const { route, mapping, requestId } = lookup;
  assert.deepEqual(selectLinearAssociation({ route, mapping, requestId,
    history: [{ subject: association, state: 'confirmed' }] }), { kind: 'reconcile' });
});

test('Linear rejects wrong targets, old mappings, and competing request or issue associations', () => {
  const confirmed = [{ subject: association, state: 'confirmed' }] as const;
  for (const route of [{ ...linear, targetId: 'other-team' }, { ...linear, accountId: 'other-workspace' }]) {
    assert.deepEqual(selectLinearAssociation({ ...lookup, issue: { ...issue, route }, history: confirmed }),
      { kind: 'blocked', reason: 'target' });
  }
  assert.deepEqual(selectLinearAssociation({ ...lookup, history: confirmed, mapping: { ...lookup.mapping,
    current: { ...linear, revision: 'replacement-mapping-3' } } }), { kind: 'blocked', reason: 'mapping' });
  for (const subject of [{ ...association, issueId: 'other-issue' }, { ...association, requestId: 'other-request' },
    { ...association, route: { ...linear, revision: 'restored-mapping-1' } }]) {
    assert.deepEqual(selectLinearAssociation({ ...lookup, history: [...confirmed, { subject, state: 'confirmed' }] }),
      { kind: 'reconcile' });
  }
});
