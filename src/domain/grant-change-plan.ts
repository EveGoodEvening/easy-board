import type { InstallationScope, SubjectId } from '../server/config.js';

interface GrantScope extends InstallationScope {
  readonly boardId: string;
  readonly spaceId: string;
}

/** A verified mapping to a provider human principal, never a profile or project byline. */
interface HumanPrincipal {
  readonly identity: SubjectId;
  readonly principalId: string;
}

interface GrantRequest {
  readonly scope: GrantScope;
  readonly actor: HumanPrincipal;
  readonly sessionBinding: string; // Internal non-credential binding, never the session cookie.
}

type GrantIntent =
  | { readonly kind: 'tighten'; readonly grantId: string; readonly holderId: string;
      readonly to: 'read' | 'post' | 'none' }
  | { readonly kind: 'remove-self'; readonly grantId: string; readonly holderId: string;
      readonly recoveryPrincipal: HumanPrincipal };

interface GrantChangeRequest extends GrantRequest {
  readonly owner: HumanPrincipal;
  readonly intent: GrantIntent;
}

interface ObservationBinding {
  readonly scope: GrantScope;
  readonly sourceId: string;
  readonly revision: string;
}

type ChangeBinding = GrantChangeRequest & ObservationBinding;

interface Observation extends ObservationBinding {
  readonly defaults: 'restricted' | 'broad' | 'unknown';
}

interface EffectiveAccess extends ObservationBinding {
  readonly principal: HumanPrincipal;
  readonly read: boolean;
  readonly manage: boolean;
}

interface OwnerAccess extends EffectiveAccess {
  readonly teamOwner: boolean;
}

/** Independently verified current access that does not depend on the authority being removed. */
interface PreservedAccess {
  readonly basis: 'independently-retained';
  readonly binding: ChangeBinding;
  readonly access: EffectiveAccess;
}

interface RecoveryAccess extends PreservedAccess {
  readonly access: OwnerAccess;
}

interface Confirmation {
  readonly binding: ChangeBinding;
  readonly by: HumanPrincipal;
  readonly purpose: 'owner-restriction' | 'self-removal';
}

/** Trusted observations only. No request claim, Desk role or Board task right supplies grant evidence. */
export type GrantChangeInput = {
  readonly current: Observation;
  readonly actorAccess?: EffectiveAccess;
} & (
  | { readonly kind: 'inspect'; readonly request: GrantRequest }
  | { readonly kind: 'change'; readonly request: GrantChangeRequest;
      readonly opening?: ChangeBinding;
      readonly phase: 'before-change' | 'conflict' | 'partial' | 'unsettled' | 'reported-applied';
      readonly ownerAccess?: OwnerAccess;
      readonly restriction?: {
        readonly binding: ChangeBinding;
        // Verified effect of this exact owned-grant change, with no intermediate broad/public access.
        readonly effect: 'verified-owned-restriction' | 'unsupported';
      };
      readonly preservedActor?: PreservedAccess;
      readonly preservedOwner?: RecoveryAccess;
      readonly recovery?: RecoveryAccess;
      readonly ownerConfirmation?: Confirmation;
      readonly selfConfirmation?: Confirmation }
);

type StopReason =
  | 'invalid-binding' | 'actor-read-unverified' | 'actor-manage-unverified' | 'owner-unverified'
  | 'unsafe-defaults' | 'stale-opening' | 'restriction-unverified' | 'actor-not-preserved'
  | 'owner-not-preserved' | 'recovery-unverified' | 'owner-confirmation-required'
  | 'self-confirmation-required' | 'conflict' | 'partial' | 'unsettled' | 'reported-applied';

export type GrantChangePlan =
  | { readonly kind: 'inspect-only'; readonly next: 'read-provider-explanation' }
  | { readonly kind: 'ready'; readonly next: 'review-exact-restriction'; readonly requires: 'independent-readback' }
  | { readonly kind: 'stop'; readonly reason: StopReason;
      readonly next: 'inspect-current-evidence' | 'reconcile-without-writes' | 'confirm-exact-change' };

function exactId(id: string): boolean {
  return id.length > 0 && id.trim() === id && !id.includes('*');
}

function sameScope(a: GrantScope, b: GrantScope): boolean {
  return a.tenantId === b.tenantId && a.installationId === b.installationId &&
    a.boardId === b.boardId && a.spaceId === b.spaceId;
}

function sameHuman(a: HumanPrincipal, b: HumanPrincipal): boolean {
  return a.identity.issuer === b.identity.issuer && a.identity.subject === b.identity.subject;
}

function samePrincipal(a: HumanPrincipal, b: HumanPrincipal): boolean {
  return a.principalId === b.principalId && sameHuman(a, b);
}

function differentPrincipal(a: HumanPrincipal, b: HumanPrincipal): boolean {
  return a.principalId !== b.principalId && !sameHuman(a, b);
}

function validPrincipal(principal: HumanPrincipal): boolean {
  return exactId(principal.principalId) && exactId(principal.identity.issuer) && exactId(principal.identity.subject);
}

function sameRequest(a: ChangeBinding, b: GrantChangeRequest): boolean {
  return sameScope(a.scope, b.scope) && samePrincipal(a.actor, b.actor) && a.sessionBinding === b.sessionBinding &&
    samePrincipal(a.owner, b.owner) && a.intent.grantId === b.intent.grantId && a.intent.holderId === b.intent.holderId &&
    (a.intent.kind === 'remove-self'
      ? b.intent.kind === 'remove-self' && samePrincipal(a.intent.recoveryPrincipal, b.intent.recoveryPrincipal)
      : b.intent.kind === 'tighten' && a.intent.to === b.intent.to);
}

function sameObservation(a: ObservationBinding, b: ObservationBinding): boolean {
  return a.sourceId === b.sourceId && a.revision === b.revision && sameScope(a.scope, b.scope);
}

function sameChange(a: ChangeBinding | undefined, b: ChangeBinding): boolean {
  return a !== undefined && sameObservation(a, b) && sameRequest(a, b);
}

function hasRead(access: EffectiveAccess | undefined, current: Observation,
  principal: HumanPrincipal): access is EffectiveAccess {
  return access !== undefined && sameObservation(access, current) && samePrincipal(access.principal, principal) &&
    access.read === true;
}

function retainsManage(evidence: PreservedAccess | undefined, opening: ChangeBinding, current: Observation,
  principal: HumanPrincipal): boolean {
  return evidence?.basis === 'independently-retained' && sameChange(evidence.binding, opening) &&
    hasRead(evidence.access, current, principal) && evidence.access.manage === true;
}

function confirmed(evidence: Confirmation | undefined, opening: ChangeBinding,
  by: HumanPrincipal, purpose: Confirmation['purpose']): boolean {
  return evidence !== undefined && evidence.purpose === purpose && samePrincipal(evidence.by, by) &&
    sameChange(evidence.binding, opening);
}

function stop(reason: StopReason, next: Extract<GrantChangePlan, { kind: 'stop' }>['next'] =
  'inspect-current-evidence'): GrantChangePlan {
  return { kind: 'stop', reason, next };
}

/** Local readiness only; not a write authorization, compare-and-set or statement that a change happened. */
export function planGrantChange(input: GrantChangeInput): GrantChangePlan {
  if (input.kind === 'change' && input.phase !== 'before-change') {
    return stop(input.phase, 'reconcile-without-writes');
  }
  const { request, current, actorAccess } = input;
  const { scope, actor, sessionBinding } = request;
  if (!exactId(scope.tenantId) || !exactId(scope.installationId) || !exactId(scope.boardId) ||
      !exactId(scope.spaceId) || !exactId(sessionBinding) || !validPrincipal(actor) ||
      !exactId(current.sourceId) || !exactId(current.revision) || !sameScope(scope, current.scope)) {
    return stop('invalid-binding');
  }
  if (!hasRead(actorAccess, current, actor)) return stop('actor-read-unverified');
  if (input.kind === 'inspect') return { kind: 'inspect-only', next: 'read-provider-explanation' };

  const { request: { intent, owner }, opening, ownerAccess } = input;
  if (!validPrincipal(owner) || !(samePrincipal(actor, owner) || differentPrincipal(actor, owner)) ||
      !exactId(intent.grantId) || !exactId(intent.holderId) ||
      (intent.kind === 'remove-self' ? intent.holderId !== actor.principalId :
        (intent.to !== 'read' && intent.to !== 'post' && intent.to !== 'none') ||
        (intent.to === 'none' && intent.holderId === actor.principalId))) return stop('invalid-binding');
  if (current.defaults !== 'restricted') return stop('unsafe-defaults');
  if (opening === undefined || !sameObservation(opening, current) || !sameRequest(opening, input.request)) {
    return stop('stale-opening');
  }
  if (actorAccess.manage !== true) return stop('actor-manage-unverified');
  if (ownerAccess === undefined || !hasRead(ownerAccess, current, owner) ||
      ownerAccess.manage !== true || ownerAccess.teamOwner !== true) return stop('owner-unverified');
  if (input.restriction?.effect !== 'verified-owned-restriction' || !sameChange(input.restriction.binding, opening)) {
    return stop('restriction-unverified');
  }

  if (intent.kind === 'tighten') {
    if (!retainsManage(input.preservedActor, opening, current, actor)) return stop('actor-not-preserved');
    if (input.preservedOwner?.access.teamOwner !== true ||
        !retainsManage(input.preservedOwner, opening, current, owner)) return stop('owner-not-preserved');
  } else {
    const recovery = input.recovery;
    if (recovery?.access.teamOwner !== true || !validPrincipal(intent.recoveryPrincipal) ||
        !differentPrincipal(intent.recoveryPrincipal, actor) ||
        !retainsManage(recovery, opening, current, intent.recoveryPrincipal)) return stop('recovery-unverified');
  }
  if (!confirmed(input.ownerConfirmation, opening, owner, 'owner-restriction')) {
    return stop('owner-confirmation-required', 'confirm-exact-change');
  }
  if (intent.kind === 'remove-self' && !confirmed(input.selfConfirmation, opening, actor, 'self-removal')) {
    return stop('self-confirmation-required', 'confirm-exact-change');
  }
  return { kind: 'ready', next: 'review-exact-restriction', requires: 'independent-readback' };
}
