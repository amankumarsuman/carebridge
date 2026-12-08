import { ROLE_PERMISSIONS, type Permission } from "./permissions";
import type { Role } from "./portals";

export interface MembershipGrant {
  readonly organizationId: string;
  readonly role: Role;
}

export interface AuthorizationSubject {
  readonly userId: string;
  readonly memberships: readonly MembershipGrant[];
}

/**
 * Organization-level check: does the subject hold a role in `organizationId`
 * that grants `permission`? A role in one organization never grants anything in another.
 */
export function can(
  subject: AuthorizationSubject,
  permission: Permission,
  organizationId: string,
): boolean {
  return subject.memberships.some(
    (m) => m.organizationId === organizationId && ROLE_PERMISSIONS[m.role].includes(permission),
  );
}

export function permissionsIn(subject: AuthorizationSubject, organizationId: string): Permission[] {
  const set = new Set<Permission>();
  for (const m of subject.memberships) {
    if (m.organizationId === organizationId) ROLE_PERMISSIONS[m.role].forEach((p) => set.add(p));
  }
  return [...set];
}
