export interface InstallationScope {
  readonly tenantId: string;
  readonly installationId: string;
}

export interface SubjectId {
  readonly issuer: string;
  readonly subject: string;
}

export type MembershipRole = 'admin' | 'member';

export interface Membership {
  readonly identity: SubjectId;
  readonly role: MembershipRole;
}

export interface ApprovedSpace {
  readonly id: string;
  readonly audience: readonly SubjectId[];
  readonly approvers: readonly SubjectId[];
}

/**
 * Trusted, current server configuration for one installation. Roster identities
 * and canonical space IDs are unique within it. Pass the authoritative snapshot
 * for each check, not config cached in a session or supplied by a request.
 * Initial admin provisioning requires independent proof outside this policy.
 */
export interface AccessConfig extends InstallationScope {
  readonly boardId: string;
  readonly roster: readonly Membership[];
  readonly spaces: readonly ApprovedSpace[];
}
