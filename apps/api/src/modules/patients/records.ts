import type {
  Address,
  BloodGroup,
  EmergencyContact,
  Gender,
  PatientDetail,
} from "@carebridge/contracts";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { AuthContext } from "../../context";
import {
  organizations,
  patientAddresses,
  patientCareRelationships,
  patientConsents,
  patientContacts,
  patientEmergencyContacts,
  patientIdentifiers,
  patientOrganizations,
  patients,
} from "../../db/schema";
import { AppError } from "../../http/errors";
import type { RequestMeta } from "../auth/auth.service";
import { logPatientAccess } from "./audit";
import { resolvePatientAccess, type PatientRef, type ResolvedAccess } from "./access";
import { nextMrn, nextPatientCode } from "./counters";
import { maskIdentifier, type NormalizedIdentifier } from "./identity";
import { buildFullName, computeAge, type Db } from "./util";

export type BloodGroupValue = BloodGroup;

export interface NewPatientData {
  firstName: string;
  middleName?: string | undefined;
  lastName: string;
  dateOfBirth: string;
  gender: Gender;
  bloodGroup?: BloodGroup | undefined;
  preferredLanguage: string;
  /** Family dependants may have no phone of their own. */
  mobile?: string | undefined;
  mobileVerifiedAt?: Date | null;
  alternateMobile?: string | undefined;
  email?: string | undefined;
  address?: Address | undefined;
  emergencyContact?: EmergencyContact | undefined;
}

/** Inserts a patient with a freshly generated permanent ID and its contact rows. Run inside a transaction. */
export async function createPatientRecord(
  tx: Db,
  data: NewPatientData,
  context: { createdBy: string; userId?: string | undefined; now?: Date },
): Promise<{ id: string; patientCode: string }> {
  const patientCode = await nextPatientCode(tx, context.now);
  const [row] = await tx
    .insert(patients)
    .values({
      patientCode,
      firstName: data.firstName,
      middleName: data.middleName ?? null,
      lastName: data.lastName,
      fullName: buildFullName(data.firstName, data.middleName, data.lastName),
      dateOfBirth: data.dateOfBirth,
      gender: data.gender,
      bloodGroup: data.bloodGroup ?? null,
      preferredLanguage: data.preferredLanguage,
      userId: context.userId ?? null,
      createdBy: context.createdBy,
      updatedBy: context.createdBy,
    })
    .returning({ id: patients.id });
  if (!row) throw new Error("Failed to create patient");

  const contacts: (typeof patientContacts.$inferInsert)[] = [];
  if (data.mobile)
    contacts.push({
      patientId: row.id,
      kind: "mobile",
      value: data.mobile,
      verifiedAt: data.mobileVerifiedAt ?? null,
    });
  if (data.alternateMobile)
    contacts.push({ patientId: row.id, kind: "alternate_mobile", value: data.alternateMobile });
  if (data.email)
    contacts.push({ patientId: row.id, kind: "email", value: data.email.toLowerCase() });
  if (contacts.length) await tx.insert(patientContacts).values(contacts);
  if (data.address)
    await tx.insert(patientAddresses).values({ ...data.address, patientId: row.id });
  if (data.emergencyContact)
    await tx
      .insert(patientEmergencyContacts)
      .values({ ...data.emergencyContact, patientId: row.id });
  return { id: row.id, patientCode };
}

export async function addIdentifiers(
  tx: Db,
  patientId: string,
  identifiers: { normalized: NormalizedIdentifier; consentId?: string | undefined }[],
  actorId: string,
): Promise<void> {
  for (const { normalized, consentId } of identifiers) {
    try {
      await tx.insert(patientIdentifiers).values({
        patientId,
        type: normalized.type,
        issuer: normalized.issuer,
        value: normalized.value,
        valueNormalized: normalized.valueNormalized,
        consentId: consentId ?? null,
        createdBy: actorId,
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        // Do not say whose identifier it is.
        throw new AppError("conflict", "This identifier is already registered to another patient", [
          {
            path: "identifiers",
            message: "This identifier is already in use. Search for the patient instead.",
          },
        ]);
      }
      throw error;
    }
  }
}

export function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } } | undefined;
  return e?.code === "23505" || e?.cause?.code === "23505";
}

export async function associateOrganization(
  tx: Db,
  input: {
    patientId: string;
    organizationId: string;
    method: "registration" | "otp" | "document_attested";
    actorId: string;
  },
): Promise<{ mrn: string; created: boolean }> {
  const [existing] = await tx
    .select()
    .from(patientOrganizations)
    .where(
      and(
        eq(patientOrganizations.patientId, input.patientId),
        eq(patientOrganizations.organizationId, input.organizationId),
      ),
    )
    .limit(1);
  if (existing) {
    if (existing.status === "inactive") {
      await tx
        .update(patientOrganizations)
        .set({ status: "active", updatedBy: input.actorId })
        .where(eq(patientOrganizations.id, existing.id));
    }
    return { mrn: existing.mrn, created: false };
  }
  const [org] = await tx
    .select({ slug: organizations.slug })
    .from(organizations)
    .where(eq(organizations.id, input.organizationId));
  if (!org) throw new AppError("not_found", "Organization not found");
  const mrn = await nextMrn(tx, input.organizationId, org.slug);
  await tx.insert(patientOrganizations).values({
    patientId: input.patientId,
    organizationId: input.organizationId,
    mrn,
    linkMethod: input.method,
    createdBy: input.actorId,
    updatedBy: input.actorId,
  });
  return { mrn, created: true };
}

export async function startCareRelationship(
  tx: Db,
  input: {
    patientId: string;
    organizationId: string;
    providerUserId: string;
    basis: "registration" | "verified_link" | "assigned";
    actorId: string;
  },
) {
  const [existing] = await tx
    .select()
    .from(patientCareRelationships)
    .where(
      and(
        eq(patientCareRelationships.patientId, input.patientId),
        eq(patientCareRelationships.organizationId, input.organizationId),
        eq(patientCareRelationships.providerUserId, input.providerUserId),
        isNull(patientCareRelationships.endedAt),
      ),
    )
    .limit(1);
  if (existing) return existing;
  const [row] = await tx
    .insert(patientCareRelationships)
    .values({
      patientId: input.patientId,
      organizationId: input.organizationId,
      providerUserId: input.providerUserId,
      basis: input.basis,
      createdBy: input.actorId,
    })
    .returning();
  if (!row) throw new Error("Failed to create care relationship");
  return row;
}

export async function recordConsent(
  tx: Db,
  values: typeof patientConsents.$inferInsert,
): Promise<string> {
  const [row] = await tx
    .insert(patientConsents)
    .values(values)
    .returning({ id: patientConsents.id });
  if (!row) throw new Error("Failed to record consent");
  return row.id;
}

/** Looks up a patient, following merge redirects so a merged ID keeps resolving. */
export async function loadPatientRef(db: Db, patientId: string): Promise<PatientRef | null> {
  let currentId = patientId;
  for (let hop = 0; hop < 5; hop++) {
    const [row] = await db
      .select({
        id: patients.id,
        userId: patients.userId,
        status: patients.status,
        mergedInto: patients.mergedIntoPatientId,
      })
      .from(patients)
      .where(eq(patients.id, currentId))
      .limit(1);
    if (!row) return null;
    if (row.status !== "merged" || !row.mergedInto)
      return { id: row.id, userId: row.userId, status: row.status };
    currentId = row.mergedInto;
  }
  return null;
}

export type AccessRequirement =
  "view" | "edit" | "clinical" | "clinical_write" | "consents" | "family";

/**
 * Loads the patient and resolves the caller's access, writing the outcome to the access trail.
 * Throws 404 (never 403) when the caller has no route to the record.
 */
export async function requireAccess(
  db: Db,
  auth: AuthContext,
  patientId: string,
  meta: RequestMeta,
  options: { action: string; need?: AccessRequirement; log?: boolean },
): Promise<{ patient: PatientRef; access: ResolvedAccess }> {
  const patient = await loadPatientRef(db, patientId);
  if (!patient) throw new AppError("not_found", "Patient not found");

  const access = await resolvePatientAccess(db, auth, patient);
  const need = options.need ?? "view";
  const permitted =
    access &&
    (need === "view" ||
      (need === "edit" && access.canEdit) ||
      (need === "clinical" && access.canViewClinical) ||
      (need === "clinical_write" && access.canWriteClinical) ||
      (need === "consents" && access.canManageConsents) ||
      (need === "family" && access.canManageFamily));

  if (!access || !permitted) {
    await logPatientAccess(db, {
      patientId: patient.id,
      auth,
      action: options.action,
      basis: access?.basis ?? null,
      outcome: "denied",
      meta,
    });
    // A caller who can see the record but lacks the specific right is told so; others learn nothing.
    if (access)
      throw new AppError("forbidden", "You do not have permission to perform this action");
    throw new AppError("not_found", "Patient not found");
  }
  if (options.log !== false) {
    await logPatientAccess(db, {
      patientId: patient.id,
      auth,
      action: options.action,
      basis: access.basis,
      meta,
    });
  }
  return { patient, access };
}

const iso = (date: Date) => date.toISOString();

export async function buildPatientDetail(
  db: Db,
  patientId: string,
  access: ResolvedAccess,
  auth: AuthContext,
): Promise<PatientDetail> {
  const [patient] = await db.select().from(patients).where(eq(patients.id, patientId)).limit(1);
  if (!patient) throw new AppError("not_found", "Patient not found");

  const [contacts, [address], [emergency], identifiers, links] = await Promise.all([
    db.select().from(patientContacts).where(eq(patientContacts.patientId, patientId)),
    db
      .select()
      .from(patientAddresses)
      .where(and(eq(patientAddresses.patientId, patientId), eq(patientAddresses.kind, "home")))
      .limit(1),
    db
      .select()
      .from(patientEmergencyContacts)
      .where(
        and(
          eq(patientEmergencyContacts.patientId, patientId),
          eq(patientEmergencyContacts.isPrimary, true),
        ),
      )
      .limit(1),
    db
      .select()
      .from(patientIdentifiers)
      .where(and(eq(patientIdentifiers.patientId, patientId), isNull(patientIdentifiers.removedAt)))
      .orderBy(asc(patientIdentifiers.createdAt)),
    db
      .select({
        organizationId: organizations.id,
        organizationName: organizations.name,
        organizationType: organizations.type,
        mrn: patientOrganizations.mrn,
        status: patientOrganizations.status,
        registeredAt: patientOrganizations.registeredAt,
        lastVisitAt: patientOrganizations.lastVisitAt,
      })
      .from(patientOrganizations)
      .innerJoin(organizations, eq(patientOrganizations.organizationId, organizations.id))
      .where(eq(patientOrganizations.patientId, patientId))
      .orderBy(asc(organizations.name)),
  ]);

  const byKind = (kind: string) => contacts.find((c) => c.kind === kind);
  const mobile = byKind("mobile");
  const seesEverything = access.level === "self";
  // Staff learn only about their own organization; which other providers treat a patient is the patient's business.
  const visibleLinks = seesEverything
    ? links
    : links.filter((l) => l.organizationId === auth.activeOrganizationId);

  return {
    id: patient.id,
    patientCode: patient.patientCode,
    status: patient.status,
    firstName: patient.firstName,
    middleName: patient.middleName,
    lastName: patient.lastName,
    fullName: patient.fullName,
    dateOfBirth: patient.dateOfBirth,
    age: computeAge(patient.dateOfBirth),
    gender: patient.gender,
    bloodGroup: patient.bloodGroup,
    preferredLanguage: patient.preferredLanguage,
    mobile: mobile?.value ?? null,
    mobileVerified: Boolean(mobile?.verifiedAt),
    alternateMobile: byKind("alternate_mobile")?.value ?? null,
    email: byKind("email")?.value ?? null,
    address: address
      ? {
          line1: address.line1,
          ...(address.line2 ? { line2: address.line2 } : {}),
          city: address.city,
          district: address.district,
          state: address.state,
          country: address.country,
          postalCode: address.postalCode,
        }
      : null,
    emergencyContact: emergency
      ? { name: emergency.name, phone: emergency.phone, relationship: emergency.relationship }
      : null,
    identifiers: identifiers.map((i) => ({
      id: i.id,
      type: i.type,
      value: seesEverything ? i.value : maskIdentifier(i.valueNormalized),
      issuer: i.issuer || null,
      verified: Boolean(i.verifiedAt),
      createdAt: iso(i.createdAt),
    })),
    organizations: visibleLinks.map((l) => ({
      organizationId: l.organizationId,
      organizationName: l.organizationName,
      organizationType: l.organizationType,
      mrn: l.mrn,
      status: l.status,
      registeredAt: iso(l.registeredAt),
      lastVisitAt: l.lastVisitAt ? iso(l.lastVisitAt) : null,
    })),
    hasAccount: patient.userId !== null,
    createdAt: iso(patient.createdAt),
    updatedAt: iso(patient.updatedAt),
    access: {
      basis: access.basis,
      level: access.level,
      canEdit: access.canEdit,
      editableFields: access.editableFields,
      canViewClinical: access.canViewClinical,
      canWriteClinical: access.canWriteClinical,
      canManageConsents: access.canManageConsents,
      canManageFamily: access.canManageFamily,
      expiresAt: access.expiresAt,
    },
  };
}
