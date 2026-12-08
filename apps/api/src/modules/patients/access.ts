import { can, type ConsentScope, type PatientAccess } from "@carebridge/contracts";
import { and, arrayContains, eq, gt, isNull, ne, or } from "drizzle-orm";
import type { AuthContext } from "../../context";
import {
  patientCareRelationships,
  patientConsents,
  patientFamilyMembers,
  patientOrganizations,
  patients,
} from "../../db/schema";
import type { Db } from "./util";

/** Demographic fields a patient (or their representative) may change. Legal identity changes go through staff. */
export const SELF_EDITABLE_FIELDS = [
  "alternateMobile",
  "email",
  "preferredLanguage",
  "address",
  "emergencyContact",
  "bloodGroup",
] as const;

export const STAFF_EDITABLE_FIELDS = [
  ...SELF_EDITABLE_FIELDS,
  "firstName",
  "middleName",
  "lastName",
  "dateOfBirth",
  "gender",
] as const;

export interface PatientRef {
  id: string;
  userId: string | null;
  status: "active" | "inactive" | "merged";
}

export interface ResolvedAccess extends PatientAccess {
  /** Organization through which staff access was granted. */
  viaOrganizationId: string | null;
}

const NO_FLAGS = {
  canEdit: false,
  editableFields: [] as string[],
  canViewClinical: false,
  canWriteClinical: false,
  canManageConsents: false,
  canManageFamily: false,
  expiresAt: null,
};

/**
 * The only place that decides who may see a patient. Returns null for "no access", which callers
 * report as 404 so the existence of a record is not revealed.
 *
 * Basis order: self, representative, organization association (+ care relationship for clinical),
 * break-glass. Administrators get no clinical basis here by design.
 */
export async function resolvePatientAccess(
  db: Db,
  auth: AuthContext,
  patient: PatientRef,
  now: Date = new Date(),
): Promise<ResolvedAccess | null> {
  if (patient.status === "merged") return null;
  const active = patient.status === "active";

  if (auth.portal === "patient") {
    const self = patient.userId === auth.userId;
    const represented = !self && (await isRepresentative(db, auth.userId, patient.id));
    if (!self && !represented) return null;
    return {
      basis: self ? "self" : "representative",
      level: "self",
      viaOrganizationId: null,
      canEdit: active,
      editableFields: active ? [...SELF_EDITABLE_FIELDS] : [],
      canViewClinical: true,
      canWriteClinical: active,
      canManageConsents: active,
      canManageFamily: active && self,
      expiresAt: null,
    };
  }

  const orgId = auth.activeOrganizationId;
  const [association] = can(auth.subject, "patient:read", orgId)
    ? await db
        .select({ id: patientOrganizations.id })
        .from(patientOrganizations)
        .where(
          and(
            eq(patientOrganizations.patientId, patient.id),
            eq(patientOrganizations.organizationId, orgId),
            eq(patientOrganizations.status, "active"),
          ),
        )
        .limit(1)
    : [];

  const canEdit = active && can(auth.subject, "patient:write", orgId);
  const staffFlags = {
    canEdit,
    editableFields: canEdit ? [...STAFF_EDITABLE_FIELDS] : [],
    canManageConsents: false,
    canManageFamily: false,
  };

  if (association) {
    if (!can(auth.subject, "patient:read_clinical", orgId)) {
      return {
        ...NO_FLAGS,
        ...staffFlags,
        basis: "org_association",
        level: "demographics",
        viaOrganizationId: orgId,
      };
    }
    if (await hasActiveCareRelationship(db, patient.id, orgId, auth.userId)) {
      return {
        ...NO_FLAGS,
        ...staffFlags,
        basis: "care_relationship",
        level: "clinical",
        viaOrganizationId: orgId,
        canViewClinical: true,
        canWriteClinical: active && can(auth.subject, "patient:write_clinical", orgId),
      };
    }
  }

  const grant = await findActiveBreakGlass(db, patient.id, orgId, auth.userId, now);
  if (grant) {
    return {
      ...NO_FLAGS,
      basis: "break_glass",
      level: "break_glass",
      viaOrganizationId: orgId,
      canViewClinical: true,
      expiresAt: grant.expiresAt?.toISOString() ?? null,
    };
  }
  return null;
}

async function isRepresentative(db: Db, userId: string, memberPatientId: string): Promise<boolean> {
  const [owner] = await db
    .select({ id: patients.id })
    .from(patients)
    .where(eq(patients.userId, userId))
    .limit(1);
  if (!owner) return false;
  const [row] = await db
    .select({ id: patientFamilyMembers.id })
    .from(patientFamilyMembers)
    .where(
      and(
        eq(patientFamilyMembers.ownerPatientId, owner.id),
        eq(patientFamilyMembers.memberPatientId, memberPatientId),
        ne(patientFamilyMembers.representation, "none"),
        isNull(patientFamilyMembers.endedAt),
      ),
    )
    .limit(1);
  return Boolean(row);
}
export async function hasActiveCareRelationship(
  db: Db,
  patientId: string,
  organizationId: string,
  providerUserId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: patientCareRelationships.id })
    .from(patientCareRelationships)
    .where(
      and(
        eq(patientCareRelationships.patientId, patientId),
        eq(patientCareRelationships.organizationId, organizationId),
        eq(patientCareRelationships.providerUserId, providerUserId),
        isNull(patientCareRelationships.endedAt),
      ),
    )
    .limit(1);
  return Boolean(row);
}

export async function findActiveBreakGlass(
  db: Db,
  patientId: string,
  organizationId: string,
  userId: string,
  now: Date = new Date(),
) {
  const [row] = await db
    .select({ id: patientConsents.id, expiresAt: patientConsents.expiresAt })
    .from(patientConsents)
    .where(
      and(
        eq(patientConsents.patientId, patientId),
        eq(patientConsents.purpose, "break_glass"),
        eq(patientConsents.granteeUserId, userId),
        eq(patientConsents.granteeOrganizationId, organizationId),
        isNull(patientConsents.revokedAt),
        gt(patientConsents.expiresAt, now),
      ),
    )
    .limit(1);
  return row;
}

/**
 * Records created by another organization are readable only with the patient's consent
 * (scope covers the kind of record, expiry not reached, not revoked, source organization matches).
 */
export async function consentCoversOrigin(
  db: Db,
  patientId: string,
  readerOrganizationId: string,
  scope: ConsentScope,
  originOrganizationId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const [row] = await db
    .select({ id: patientConsents.id })
    .from(patientConsents)
    .where(
      and(
        eq(patientConsents.patientId, patientId),
        eq(patientConsents.purpose, "data_sharing"),
        eq(patientConsents.granteeOrganizationId, readerOrganizationId),
        arrayContains(patientConsents.scope, [scope]),
        isNull(patientConsents.revokedAt),
        gt(patientConsents.expiresAt, now),
        or(
          isNull(patientConsents.sourceOrganizationId),
          eq(patientConsents.sourceOrganizationId, originOrganizationId),
        ),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** Whether the caller may read a record whose author's organization is `originOrganizationId` (null = patient-authored). */
export async function canReadRecordFromOrigin(
  db: Db,
  auth: AuthContext,
  access: ResolvedAccess,
  patientId: string,
  scope: ConsentScope,
  originOrganizationId: string | null,
): Promise<boolean> {
  if (!access.canViewClinical) return false;
  if (access.level === "self" || access.level === "break_glass") return true;
  if (originOrganizationId === null || originOrganizationId === auth.activeOrganizationId)
    return true;
  return consentCoversOrigin(db, patientId, auth.activeOrganizationId, scope, originOrganizationId);
}
