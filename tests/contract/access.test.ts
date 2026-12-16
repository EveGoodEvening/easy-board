import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  authorizeInvitationAcceptance, authorizeMembershipEdit, authorizeSpaceAction,
  type BoardSpaceRights, type MembershipEdit, type VerifiedInvitation, type VerifiedSubject,
} from '../../src/server/access.js';
import type { AccessConfig } from '../../src/server/config.js';

const installation = { tenantId: 'team-a', installationId: 'install-a' };
const issuer = 'https://issuer.example';
const admin = { issuer, subject: 'admin' };
const member = { issuer, subject: 'member' };
const invitee = { issuer, subject: 'invitee' };
const adminCaller = { ...installation, identity: admin, teamMember: true } satisfies VerifiedSubject;
const memberCaller = { ...installation, identity: member, teamMember: true } satisfies VerifiedSubject;
const inviteeCaller = { ...installation, identity: invitee, teamMember: true } satisfies VerifiedSubject;
const space = { id: 'work/review', audience: [admin, member], approvers: [member] };
const config = {
  ...installation,
  boardId: 'board-a',
  roster: [{ identity: admin, role: 'admin' }, { identity: member, role: 'member' }],
  spaces: [space],
} satisfies AccessConfig;
const boardRights = {
  ...installation, boardId: config.boardId, spaceId: space.id, actions: ['read', 'create', 'reply', 'approve'],
} satisfies BoardSpaceRights;
const read = { spaceId: space.id, action: 'read' } as const;
const approve = { spaceId: space.id, action: 'approve' } as const;
const invite = { kind: 'invite', target: invitee, role: 'member' } satisfies MembershipEdit;
const allowed = { allowed: true };
const denied = { allowed: false };

test('checks each space action and does not equate Desk administration with Board authority or approval', () => {
  assert.deepEqual(authorizeMembershipEdit(config, adminCaller, invite), allowed);
  assert.deepEqual(authorizeMembershipEdit(config, memberCaller, invite), denied);
  assert.deepEqual(authorizeSpaceAction(config, memberCaller, read, boardRights), allowed);
  assert.deepEqual(authorizeSpaceAction(config, memberCaller, approve, boardRights), allowed);
  assert.deepEqual(authorizeSpaceAction(config, adminCaller, approve, boardRights), denied);

  const readOnly = { ...boardRights, actions: ['read'] } as const;
  assert.deepEqual(authorizeSpaceAction(config, adminCaller, read, readOnly), allowed);
  for (const action of ['create', 'reply', 'approve'] as const) {
    assert.deepEqual(authorizeSpaceAction(config, memberCaller, { ...read, action }, boardRights), allowed, action);
    assert.deepEqual(authorizeSpaceAction(config, memberCaller, { ...read, action }, readOnly), denied, action);
  }
  assert.deepEqual(authorizeSpaceAction(config, adminCaller, read, undefined), denied);
});

test('a Board grant for create or reply permits only its own action', () => {
  const create = { spaceId: space.id, action: 'create' } as const;
  const reply = { spaceId: space.id, action: 'reply' } as const;
  const createOnly = { ...boardRights, actions: ['create'] } as const;
  const replyOnly = { ...boardRights, actions: ['reply'] } as const;

  assert.deepEqual(authorizeSpaceAction(config, memberCaller, create, createOnly), allowed);
  assert.deepEqual(authorizeSpaceAction(config, memberCaller, reply, createOnly), denied);
  assert.deepEqual(authorizeSpaceAction(config, memberCaller, reply, replyOnly), allowed);
  assert.deepEqual(authorizeSpaceAction(config, memberCaller, create, replyOnly), denied);
});

test('denials do not identify the subject, installation, or target space', () => {
  for (const [label, caller] of [
    ['unauthenticated', undefined],
    ['different tenant', { ...memberCaller, tenantId: 'team-secret' }],
    ['different installation', { ...memberCaller, installationId: 'install-secret' }],
    ['not on roster', inviteeCaller],
    ['same subject from a different issuer', { ...memberCaller, identity: { ...member, issuer: 'https://other.example' } }],
    ['guest with an existing roster identity', { ...memberCaller, teamMember: false }],
  ] as const) {
    assert.deepEqual(authorizeSpaceAction(config, caller, read, boardRights), denied, label);
  }
  const restricted = { id: 'private', audience: [admin], approvers: [admin] };
  const withRestricted = { ...config, spaces: [space, restricted] };
  for (const id of [restricted.id, 'missing', 'work', 'work/review/child', 'WORK/REVIEW']) {
    assert.deepEqual(authorizeSpaceAction(withRestricted, memberCaller,
      { ...read, spaceId: id }, { ...boardRights, spaceId: id }), denied, id);
  }
  for (const rights of [
    { ...boardRights, boardId: 'other-board' },
    { ...boardRights, tenantId: 'other-tenant' },
    { ...boardRights, installationId: 'other-installation' },
    { ...boardRights, spaceId: restricted.id },
  ]) {
    assert.deepEqual(authorizeSpaceAction(config, memberCaller, read, rights), denied);
  }
});

test('a claimed actor cannot substitute for the current verified subject', () => {
  assert.deepEqual(authorizeSpaceAction(config, memberCaller, { ...approve, actor: member }, boardRights), allowed);
  assert.deepEqual(authorizeSpaceAction(config, adminCaller, { ...approve, actor: member }, boardRights), denied);
  assert.deepEqual(authorizeSpaceAction(config, memberCaller,
    { ...read, actor: { ...member, issuer: 'https://other.example' } }, boardRights), denied);
  assert.deepEqual(authorizeMembershipEdit(config, memberCaller, { ...invite, actor: admin }), denied);
  assert.deepEqual(authorizeMembershipEdit(config, adminCaller, { ...invite, actor: member }), denied);
  assert.deepEqual(authorizeMembershipEdit(config, { ...adminCaller, installationId: 'foreign' }, invite), denied);
});

test('an already verified caller loses access on the next check when current policy changes', () => {
  assert.deepEqual(authorizeSpaceAction(config, memberCaller, approve, boardRights), allowed);
  const removedMember = { ...config, roster: config.roster.filter(({ identity }) => identity !== member) };
  assert.deepEqual(authorizeSpaceAction(removedMember, memberCaller, approve, boardRights), denied);
  assert.deepEqual(authorizeSpaceAction(removedMember, memberCaller, read, boardRights), denied);

  const revokedSpace = { ...config, spaces: [] };
  assert.deepEqual(authorizeSpaceAction(revokedSpace, memberCaller, read, boardRights), denied);
  const removedFromAudience = { ...config, spaces: [{ ...space, audience: [admin] }] };
  assert.deepEqual(authorizeSpaceAction(removedFromAudience, memberCaller, approve, boardRights), denied);
  const revokedApprover = { ...config, spaces: [{ ...space, approvers: [] }] };
  assert.deepEqual(authorizeSpaceAction(revokedApprover, memberCaller, approve, boardRights), denied);
  assert.deepEqual(authorizeSpaceAction(revokedApprover, memberCaller, read, boardRights), allowed);

  const demotedAdmin: AccessConfig = { ...config, roster: config.roster.map(({ identity }) => ({ identity, role: 'member' })) };
  assert.deepEqual(authorizeMembershipEdit(config, adminCaller, invite), allowed);
  assert.deepEqual(authorizeMembershipEdit(demotedAdmin, adminCaller, invite), denied);
});

test('authorized membership edits cannot remove or demote the final admin', () => {
  const removeAdmin = { kind: 'remove', target: admin } as const;
  const demoteAdmin = { kind: 'set-role', target: admin, role: 'member' } as const;
  const promoteMember = { kind: 'set-role', target: member, role: 'admin' } as const;
  assert.deepEqual(authorizeMembershipEdit(config, adminCaller, removeAdmin), denied);
  assert.deepEqual(authorizeMembershipEdit(config, adminCaller, demoteAdmin), denied);
  assert.deepEqual(authorizeMembershipEdit(config, memberCaller, promoteMember), denied);
  assert.deepEqual(authorizeMembershipEdit(config, adminCaller, promoteMember), allowed);
  assert.deepEqual(authorizeMembershipEdit(config, adminCaller, { kind: 'remove', target: member }), allowed);
  assert.deepEqual(authorizeMembershipEdit(config, adminCaller, { ...invite, target: member }), denied);
  assert.deepEqual(authorizeMembershipEdit(config, adminCaller, { kind: 'remove', target: invitee }), denied);

  const secondAdmin: AccessConfig = { ...config, roster: config.roster.map(({ identity }) => ({ identity, role: 'admin' })) };
  assert.deepEqual(authorizeMembershipEdit(secondAdmin, adminCaller, removeAdmin), allowed);
  assert.deepEqual(authorizeMembershipEdit(secondAdmin, memberCaller, demoteAdmin), allowed);
  const afterRemoval = { ...config, roster: [{ identity: member, role: 'admin' as const }] };
  assert.deepEqual(authorizeMembershipEdit(afterRemoval, adminCaller, invite), denied);
});

test('invitation acceptance uses only a currently verified invitation bound to the exact recipient and installation', () => {
  const invitation: VerifiedInvitation = { ...installation, active: true, inviter: admin, recipient: invitee, role: 'member' };
  assert.deepEqual(authorizeMembershipEdit(config, adminCaller, invite), allowed);
  assert.deepEqual(authorizeInvitationAcceptance(config, inviteeCaller, invitation), allowed);
  for (const facts of [
    undefined,
    { ...invitation, active: false },
    { ...invitation, installationId: 'other-installation' },
    { ...invitation, tenantId: 'other-tenant' },
    { ...invitation, recipient: { ...invitee, issuer: 'https://other.example' } },
    { ...invitation, recipient: { ...invitee, subject: 'other-invitee' } },
    { ...invitation, inviter: member },
  ]) {
    assert.deepEqual(authorizeInvitationAcceptance(config, inviteeCaller, facts), denied);
  }
  assert.deepEqual(authorizeInvitationAcceptance(config, { ...inviteeCaller, teamMember: false }, invitation), denied);
  assert.deepEqual(authorizeInvitationAcceptance(config,
    { ...inviteeCaller, installationId: 'other-installation' }, invitation), denied);
  assert.deepEqual(authorizeInvitationAcceptance(config, memberCaller, { ...invitation, recipient: member }), denied);
});

test('neither signing in first nor presenting an invitation bootstraps an empty roster', () => {
  const empty = { ...config, roster: [] };
  const adminInvite = { ...invite, role: 'admin' } as const;
  const invitation = { ...installation, active: true, inviter: admin, recipient: invitee, role: 'admin' } as const;
  assert.deepEqual(authorizeMembershipEdit(empty, adminCaller, adminInvite), denied);
  assert.deepEqual(authorizeInvitationAcceptance(empty, inviteeCaller, invitation), denied);
  assert.deepEqual(authorizeSpaceAction(empty, adminCaller, read, boardRights), denied);
});
