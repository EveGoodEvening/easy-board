import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planGrantChange, type GrantChangeInput } from '../../src/domain/grant-change-plan.js';

const key = 'EV15.policy U.grants';
const scope = { tenantId: 'team', installationId: 'desk', boardId: 'board', spaceId: 'work/bugs' };
const observation = { scope, sourceId: 'registered-source', revision: 'rev-7' };
const actor = { identity: { issuer: 'issuer-a', subject: 'ada' }, principalId: 'member-ada' };
const owner = { identity: { issuer: 'issuer-a', subject: 'ben' }, principalId: 'member-ben' };
const actorAccess = { ...observation, principal: actor, read: true, manage: true };
const ownerAccess = { ...actorAccess, principal: owner, teamOwner: true };
const request = { scope, actor, sessionBinding: 'session-binding-a' };
const intent = { kind: 'tighten', grantId: 'grant-named', holderId: 'project-sync', to: 'read' } as const;
const tightening = { ...request, owner, intent };
const opening = { ...tightening, ...observation };
const beforeChange = { kind: 'change', phase: 'before-change', current: { ...observation, defaults: 'restricted' } } as const;
const tighten = {
  ...beforeChange, request: tightening, opening, actorAccess, ownerAccess,
  restriction: { binding: opening, effect: 'verified-owned-restriction' },
  preservedActor: { binding: opening, basis: 'independently-retained', access: actorAccess },
  preservedOwner: { binding: opening, basis: 'independently-retained', access: ownerAccess },
  ownerConfirmation: { binding: opening, by: owner, purpose: 'owner-restriction' },
} as const satisfies GrantChangeInput;
const ready = { kind: 'ready', next: 'review-exact-restriction', requires: 'independent-readback' };

function expectStop(input: GrantChangeInput, reason: string, next = 'inspect-current-evidence'): void {
  assert.deepEqual(planGrantChange(input), { kind: 'stop', reason, next });
}

function selfRemoval(recoveryPrincipal = owner) {
  const removal = {
    ...request, owner: actor,
    intent: { kind: 'remove-self', grantId: 'grant-self', holderId: actor.principalId, recoveryPrincipal },
  } as const;
  const boundRemoval = { ...removal, ...observation };
  return {
    ...beforeChange, request: removal, opening: boundRemoval, actorAccess,
    ownerAccess: { ...actorAccess, teamOwner: true },
    restriction: { binding: boundRemoval, effect: 'verified-owned-restriction' },
    recovery: { binding: boundRemoval, basis: 'independently-retained',
      access: { ...ownerAccess, principal: recoveryPrincipal } },
    ownerConfirmation: { binding: boundRemoval, by: actor, purpose: 'owner-restriction' },
    selfConfirmation: { binding: boundRemoval, by: actor, purpose: 'self-removal' },
  } as const satisfies GrantChangeInput;
}

test(`${key} read-only inspection can ask for a real explanation but cannot plan a restriction`, () => {
  const inspect = { kind: 'inspect', request, current: { ...observation, defaults: 'unknown' },
    actorAccess: { ...actorAccess, manage: false } } as const;
  assert.deepEqual(planGrantChange(inspect), { kind: 'inspect-only', next: 'read-provider-explanation' });
  expectStop({ ...inspect, actorAccess: { ...inspect.actorAccess, read: false } }, 'actor-read-unverified');
  expectStop({ ...tighten, actorAccess: inspect.actorAccess }, 'actor-manage-unverified');
});

test(`${key} exact restriction is ready with both actor and owner preserved; effective manage alone is insufficient`, () => {
  assert.deepEqual(planGrantChange(tighten), ready);
  const { preservedActor, preservedOwner, ...notPreserved } = tighten;
  expectStop({ ...notPreserved, preservedOwner }, 'actor-not-preserved');
  expectStop({ ...notPreserved, preservedActor }, 'owner-not-preserved');
  expectStop({ ...tighten, preservedActor: { ...preservedActor, access: { ...actorAccess, manage: false } } },
    'actor-not-preserved');
  expectStop({ ...tighten, preservedOwner: { ...preservedOwner, binding: { ...opening, revision: 'rev-old' } } },
    'owner-not-preserved');
});

test(`${key} a verified Board owner is independent of a project actor or Desk administrator`, () => {
  assert.deepEqual(planGrantChange(tighten), ready);
  const { ownerAccess: currentOwner, ...withoutOwner } = tighten;
  expectStop(withoutOwner, 'owner-unverified');
  expectStop({ ...tighten, ownerAccess: { ...currentOwner, teamOwner: false } }, 'owner-unverified');
  expectStop({ ...tighten, ownerAccess: { ...currentOwner, manage: false } }, 'owner-unverified');
  expectStop({ ...tighten, ownerAccess: { ...currentOwner, principal: actor } }, 'owner-unverified');
  expectStop({ ...tighten, actorAccess: { ...actorAccess, read: false } }, 'actor-read-unverified');
  expectStop({ ...tighten, actorAccess: { ...actorAccess, principal: { ...actor, principalId: 'project-writer' } } },
    'actor-read-unverified');
});

test(`${key} scope, provider source and evidence revision must match the opening`, () => {
  assert.deepEqual(planGrantChange(tighten), ready);
  for (const field of ['tenantId', 'installationId', 'boardId', 'spaceId'] as const) {
    expectStop({ ...tighten, actorAccess: { ...actorAccess, scope: { ...scope, [field]: 'elsewhere' } } },
      'actor-read-unverified');
  }
  expectStop({ ...tighten, actorAccess: { ...actorAccess, principal: { ...actor,
    identity: { ...actor.identity, issuer: 'issuer-b' } } } }, 'actor-read-unverified');
  for (const field of ['sourceId', 'revision'] as const) {
    expectStop({ ...tighten, current: { ...tighten.current, [field]: 'new' },
      actorAccess: { ...actorAccess, [field]: 'new' } }, 'stale-opening');
  }
  expectStop({ ...tighten, actorAccess: { ...actorAccess, revision: 'old' } }, 'actor-read-unverified');
});

test(`${key} the opening, restriction evidence and owner's confirmation bind the exact proposal`, () => {
  assert.deepEqual(planGrantChange(tighten), ready);
  const { opening: originalOpening, restriction, ownerConfirmation, ...base } = tighten;
  expectStop({ ...base, restriction, ownerConfirmation }, 'stale-opening');
  expectStop({ ...base, opening: originalOpening, ownerConfirmation }, 'restriction-unverified');
  expectStop({ ...base, opening: originalOpening, restriction }, 'owner-confirmation-required', 'confirm-exact-change');
  expectStop({ ...tighten, request: { ...tightening, sessionBinding: 'session-binding-new' } }, 'stale-opening');
  for (const changedIntent of [{ ...intent, to: 'post' }, { ...intent, grantId: 'different-grant' },
    { ...intent, holderId: 'different-holder' }] as const) {
    expectStop({ ...tighten, request: { ...tightening, intent: changedIntent } }, 'stale-opening');
    expectStop({ ...tighten, restriction: { ...restriction, binding: { ...opening, intent: changedIntent } } },
      'restriction-unverified');
    expectStop({ ...tighten, ownerConfirmation: { ...ownerConfirmation, binding: { ...opening, intent: changedIntent } } },
      'owner-confirmation-required', 'confirm-exact-change');
  }
  expectStop({ ...tighten, restriction: { ...restriction, effect: 'unsupported' } }, 'restriction-unverified');
  expectStop({ ...tighten, ownerConfirmation: { ...ownerConfirmation, by: actor } },
    'owner-confirmation-required', 'confirm-exact-change');
});

test(`${key} unknown or broad defaults and wildcard targets never become ready`, () => {
  assert.deepEqual(planGrantChange(tighten), ready);
  for (const defaults of ['broad', 'unknown'] as const) {
    expectStop({ ...tighten, current: { ...tighten.current, defaults } }, 'unsafe-defaults');
  }
  expectStop({ ...tighten, request: { ...tightening, intent: { ...intent, holderId: '*' } } }, 'invalid-binding');
});

test(`${key} self-removal needs verified recovery by another human and provider principal`, () => {
  const remove = selfRemoval();
  assert.deepEqual(planGrantChange(remove), ready);
  const { recovery, ...withoutRecovery } = remove;
  expectStop(withoutRecovery, 'recovery-unverified');
  expectStop(selfRemoval(actor), 'recovery-unverified');
  expectStop(selfRemoval({ ...actor, principalId: owner.principalId }), 'recovery-unverified');
  expectStop(selfRemoval({ ...owner, principalId: actor.principalId }), 'recovery-unverified');
  expectStop({ ...remove, recovery: { ...recovery, access: { ...recovery.access, teamOwner: false } } },
    'recovery-unverified');
  expectStop({ ...remove, recovery: { ...recovery, access: { ...recovery.access, manage: false } } },
    'recovery-unverified');
  expectStop({ ...remove, recovery: { ...recovery, access: { ...recovery.access, scope: { ...scope, spaceId: 'other' } } } },
    'recovery-unverified');
  expectStop({ ...remove, request: { ...remove.request, intent: { ...remove.request.intent, holderId: 'other' } } },
    'invalid-binding');
  expectStop({ ...tighten, request: { ...tightening, intent: { ...intent, to: 'none', holderId: actor.principalId } } },
    'invalid-binding');
});

test(`${key} owner confirmation cannot substitute for a second confirmation bound to current self-removal`, () => {
  const remove = selfRemoval();
  assert.deepEqual(planGrantChange(remove), ready);
  const { selfConfirmation, ...withoutSecond } = remove;
  expectStop(withoutSecond, 'self-confirmation-required', 'confirm-exact-change');
  expectStop({ ...remove, selfConfirmation: remove.ownerConfirmation }, 'self-confirmation-required', 'confirm-exact-change');
  const replacement = selfRemoval({ identity: { issuer: 'issuer-a', subject: 'cee' }, principalId: 'member-cee' });
  assert.deepEqual(planGrantChange(replacement), ready);
  expectStop({ ...replacement, selfConfirmation }, 'self-confirmation-required', 'confirm-exact-change');
  expectStop({ ...remove, selfConfirmation: { ...selfConfirmation, binding: { ...remove.opening, revision: 'old' } } },
    'self-confirmation-required', 'confirm-exact-change');
  expectStop({ ...remove, selfConfirmation: { ...selfConfirmation, binding: { ...remove.opening, sessionBinding: 'old' } } },
    'self-confirmation-required', 'confirm-exact-change');
});

test(`${key} conflict, partial, unknown or reported effects stop for read-back without replay or rollback`, () => {
  const remove = selfRemoval();
  assert.deepEqual(planGrantChange(remove), ready);
  for (const phase of ['conflict', 'partial', 'unsettled', 'reported-applied'] as const) {
    expectStop({ ...remove, phase }, phase, 'reconcile-without-writes');
  }
});
