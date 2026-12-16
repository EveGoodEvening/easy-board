import type { AccessConfig, InstallationScope, MembershipRole, SubjectId } from './config.js';

/** Server-verified login and team eligibility for this installation; never request claims. */
export interface VerifiedSubject extends InstallationScope {
  readonly identity: SubjectId;
  readonly teamMember: boolean;
}

export type SpaceAction = 'read' | 'create' | 'reply' | 'approve';

/** Independently established effective Board rights for the bound deployment principal. */
export interface BoardSpaceRights extends InstallationScope {
  readonly boardId: string;
  readonly spaceId: string;
  readonly actions: readonly SpaceAction[];
}

interface ActorAssertion {
  // An assertion can only restrict access. Use the verified subject for attribution.
  readonly actor?: SubjectId;
}

interface SpaceRequest extends ActorAssertion {
  readonly spaceId: string;
  readonly action: SpaceAction;
}

export type MembershipEdit = ActorAssertion & (
  | { readonly kind: 'invite' | 'set-role'; readonly target: SubjectId; readonly role: MembershipRole }
  | { readonly kind: 'remove'; readonly target: SubjectId }
);

/** The trusted verifier establishes current validity (including expiry/revocation/use). */
export interface VerifiedInvitation extends InstallationScope {
  readonly active: boolean;
  readonly inviter: SubjectId;
  readonly recipient: SubjectId;
  readonly role: MembershipRole;
}

export type AccessDecision = { readonly allowed: true } | { readonly allowed: false };

const allow = Object.freeze({ allowed: true } as const);
const deny = Object.freeze({ allowed: false } as const);

function sameInstallation(a: InstallationScope, b: InstallationScope): boolean {
  return a.tenantId === b.tenantId && a.installationId === b.installationId;
}

function sameIdentity(a: SubjectId, b: SubjectId): boolean {
  return a.issuer === b.issuer && a.subject === b.subject;
}

function isMembershipRole(role: unknown): role is MembershipRole {
  return role === 'admin' || role === 'member';
}

function roleOf(config: AccessConfig, identity: SubjectId): MembershipRole | undefined {
  return config.roster.find((entry) => sameIdentity(entry.identity, identity))?.role;
}

function eligible(
  config: AccessConfig,
  caller: VerifiedSubject | undefined,
  asserted?: SubjectId,
): caller is VerifiedSubject {
  return caller?.teamMember === true && sameInstallation(config, caller)
    && (asserted === undefined || sameIdentity(caller.identity, asserted));
}

/** Eligibility to open Desk without an entitlement to any particular space. */
export function authorizeInstallationRead(config: AccessConfig, caller: VerifiedSubject): AccessDecision {
  return eligible(config, caller) && isMembershipRole(roleOf(config, caller.identity)) ? allow : deny;
}

/** An allow is scoped eligibility, not Board ownership or approval acceptance/release. */
export function authorizeSpaceAction(
  config: AccessConfig,
  caller: VerifiedSubject | undefined,
  request: SpaceRequest,
  rights: BoardSpaceRights | undefined,
): AccessDecision {
  if (!eligible(config, caller, request.actor) || !isMembershipRole(roleOf(config, caller.identity))) return deny;
  const space = config.spaces.find(({ id }) => id === request.spaceId);
  if (space === undefined || !space.audience.some((identity) => sameIdentity(identity, caller.identity))) return deny;
  if (rights === undefined || !sameInstallation(config, rights)
    || rights.boardId !== config.boardId || rights.spaceId !== space.id
    || !rights.actions.includes(request.action)) return deny;

  switch (request.action) {
    case 'read':
    case 'create':
    case 'reply':
      return allow;
    case 'approve':
      return space.approvers.some((identity) => sameIdentity(identity, caller.identity)) ? allow : deny;
    default:
      return deny;
  }
}

/** A writer must apply an allowed edit atomically against the roster checked here. */
export function authorizeMembershipEdit(
  config: AccessConfig,
  caller: VerifiedSubject | undefined,
  edit: MembershipEdit,
): AccessDecision {
  if (!eligible(config, caller, edit.actor) || roleOf(config, caller.identity) !== 'admin'
    || !edit.target.issuer || !edit.target.subject) return deny;
  const targetRole = roleOf(config, edit.target);
  switch (edit.kind) {
    case 'invite':
      return targetRole === undefined && isMembershipRole(edit.role) ? allow : deny;
    case 'set-role':
      if (!isMembershipRole(targetRole) || !isMembershipRole(edit.role)) return deny;
      if (edit.role === 'admin') return allow;
      break;
    case 'remove':
      if (!isMembershipRole(targetRole)) return deny;
      break;
    default:
      return deny;
  }
  if (targetRole !== 'admin') return allow;
  const hasAnotherAdmin = config.roster.some(({ identity, role }) =>
    role === 'admin' && !sameIdentity(identity, edit.target));
  return hasAnotherAdmin ? allow : deny;
}

/** Check eligibility only. The writer must consume the invitation with the roster update. */
export function authorizeInvitationAcceptance(
  config: AccessConfig,
  caller: VerifiedSubject | undefined,
  invitation: VerifiedInvitation | undefined,
): AccessDecision {
  return eligible(config, caller) && invitation?.active === true && sameInstallation(config, invitation)
    && sameIdentity(caller.identity, invitation.recipient) && isMembershipRole(invitation.role)
    && roleOf(config, invitation.inviter) === 'admin' && roleOf(config, caller.identity) === undefined
    ? allow : deny;
}
