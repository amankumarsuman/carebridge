import {
  BLOOD_GROUPS,
  CONSENT_PURPOSES,
  DOCUMENT_KINDS,
  FAMILY_RELATIONSHIPS,
  GENDERS,
  IDENTIFIER_TYPES,
  ORGANIZATION_TYPES,
  PATIENT_STATUSES,
  REPRESENTATIONS,
  ROLES,
  ACCESS_BASES,
  type ConsentScope,
} from "@carebridge/contracts";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
export const organizationTypeEnum = pgEnum("organization_type", ORGANIZATION_TYPES);
export const memberRoleEnum = pgEnum("member_role", ROLES);
export const accountStatusEnum = pgEnum("account_status", ["active", "suspended"]);

const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

export const organizations = pgTable("organizations", {
  id: uuid().primaryKey().defaultRandom(),
  type: organizationTypeEnum().notNull(),
  name: text().notNull(),
  slug: text().notNull().unique(),
  status: accountStatusEnum().notNull().default("active"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const users = pgTable(
  "users",
  {
    id: uuid().primaryKey().defaultRandom(),
    email: text().notNull().unique(),
    passwordHash: text().notNull(),
    fullName: text().notNull(),
    locale: text().notNull().default("en"),
    status: accountStatusEnum().notNull().default("active"),
    lastLoginAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check("users_email_lowercase", sql`${t.email} = lower(${t.email})`)],
);

/** A user's role inside one organization. Permissions never cross organizations. */
export const memberships = pgTable(
  "memberships",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    role: memberRoleEnum().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("memberships_user_org_unique").on(t.userId, t.organizationId),
    index("memberships_organization_idx").on(t.organizationId),
  ],
);

export const refreshTokens = pgTable(
  "refresh_tokens",
  {
    id: uuid().primaryKey().defaultRandom(),
    /** All tokens issued from one login share a family; reuse of a rotated token revokes the family. */
    familyId: uuid().notNull(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    portal: text().notNull(),
    tokenHash: text().notNull().unique(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    rotatedAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("refresh_tokens_family_idx").on(t.familyId),
    index("refresh_tokens_user_idx").on(t.userId),
  ],
);

/** Append-only record of security-relevant events. Must never contain clinical data. */
export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid().primaryKey().defaultRandom(),
    occurredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    actorUserId: uuid().references(() => users.id, { onDelete: "set null" }),
    organizationId: uuid().references(() => organizations.id, { onDelete: "set null" }),
    action: text().notNull(),
    outcome: text({ enum: ["success", "failure"] }).notNull(),
    requestId: text(),
    ipAddress: text(),
    metadata: jsonb().$type<Record<string, string | number | boolean | null>>(),
  },
  (t) => [
    index("audit_events_occurred_idx").on(t.occurredAt),
    index("audit_events_actor_idx").on(t.actorUserId),
  ],
);

// =====================================================================================
// Patient management
// Foreign keys use NO ACTION on purpose: healthcare records are deactivated or merged,
// never silently cascaded away.
// =====================================================================================

export const patientStatusEnum = pgEnum("patient_status", PATIENT_STATUSES);
export const genderEnum = pgEnum("gender", GENDERS);
export const bloodGroupEnum = pgEnum("blood_group", BLOOD_GROUPS);
export const contactKindEnum = pgEnum("contact_kind", ["mobile", "alternate_mobile", "email"]);
export const addressKindEnum = pgEnum("address_kind", ["home", "mailing"]);
export const identifierTypeEnum = pgEnum("identifier_type", IDENTIFIER_TYPES);
export const linkStatusEnum = pgEnum("link_status", ["active", "inactive"]);
export const linkMethodEnum = pgEnum("link_method", [
  "registration",
  "otp",
  "document_attested",
  "merge",
]);
export const careBasisEnum = pgEnum("care_basis", ["registration", "verified_link", "assigned"]);
export const familyRelationshipEnum = pgEnum("family_relationship", FAMILY_RELATIONSHIPS);
export const representationEnum = pgEnum("representation", REPRESENTATIONS);
export const consentPurposeEnum = pgEnum("consent_purpose", CONSENT_PURPOSES);
export const consentMethodEnum = pgEnum("consent_method", [
  "self",
  "representative",
  "staff_on_behalf",
]);
export const documentKindEnum = pgEnum("document_kind", DOCUMENT_KINDS);
export const accessBasisEnum = pgEnum("access_basis", ACCESS_BASES);
export const accessOutcomeEnum = pgEnum("access_outcome", ["allowed", "denied"]);
export const otpPurposeEnum = pgEnum("otp_purpose", [
  "self_registration",
  "staff_registration",
  "patient_link",
  "login",
]);

const actor = (name: string) => uuid(name).references(() => users.id);

/** Atomic sequences, e.g. `patient_code:2026` or `mrn:<organizationId>`. */
export const counters = pgTable("counters", {
  scope: text().primaryKey(),
  lastValue: bigint({ mode: "number" }).notNull(),
});

export const patients = pgTable(
  "patients",
  {
    id: uuid().primaryKey().defaultRandom(),
    /** Permanent platform-wide ID, e.g. PAT-2026-000001. Immutable (trigger). */
    patientCode: text().notNull().unique(),
    status: patientStatusEnum().notNull().default("active"),
    mergedIntoPatientId: uuid().references((): AnyPgColumn => patients.id),
    /** Set when the patient has their own sign-in. Family dependants usually have none. */
    userId: uuid()
      .unique()
      .references(() => users.id),
    firstName: text().notNull(),
    middleName: text(),
    lastName: text().notNull(),
    fullName: text().notNull(),
    dateOfBirth: date({ mode: "string" }).notNull(),
    gender: genderEnum().notNull(),
    bloodGroup: bloodGroupEnum(),
    preferredLanguage: text().notNull().default("en"),
    createdBy: actor("created_by"),
    updatedBy: actor("updated_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("patients_code_format", sql`${t.patientCode} ~ '^PAT-[0-9]{4}-[0-9]{6,}$'`),
    check(
      "patients_merge_target",
      sql`${t.status} <> 'merged' or ${t.mergedIntoPatientId} is not null`,
    ),
    index("patients_dob_idx").on(t.dateOfBirth),
    index("patients_full_name_idx").on(t.fullName),
  ],
);

export const patientContacts = pgTable(
  "patient_contacts",
  {
    id: uuid().primaryKey().defaultRandom(),
    patientId: uuid()
      .notNull()
      .references(() => patients.id),
    kind: contactKindEnum().notNull(),
    value: text().notNull(),
    /** Set only after an OTP (or equivalent) proved control of the number. */
    verifiedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("patient_contacts_patient_kind_unique").on(t.patientId, t.kind),
    index("patient_contacts_lookup_idx").on(t.kind, t.value),
    check(
      "patient_contacts_mobile_e164",
      sql`${t.kind} = 'email' or ${t.value} ~ '^[+][1-9][0-9]{7,14}$'`,
    ),
  ],
);

export const patientAddresses = pgTable(
  "patient_addresses",
  {
    id: uuid().primaryKey().defaultRandom(),
    patientId: uuid()
      .notNull()
      .references(() => patients.id),
    kind: addressKindEnum().notNull().default("home"),
    line1: text().notNull(),
    line2: text(),
    city: text().notNull(),
    district: text().notNull(),
    state: text().notNull(),
    country: text().notNull(),
    postalCode: text().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("patient_addresses_patient_kind_unique").on(t.patientId, t.kind),
    check("patient_addresses_country_iso2", sql`${t.country} ~ '^[A-Z]{2}$'`),
  ],
);

export const patientEmergencyContacts = pgTable(
  "patient_emergency_contacts",
  {
    id: uuid().primaryKey().defaultRandom(),
    patientId: uuid()
      .notNull()
      .references(() => patients.id),
    name: text().notNull(),
    phone: text().notNull(),
    relationship: text().notNull(),
    isPrimary: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("patient_emergency_primary_idx")
      .on(t.patientId)
      .where(sql`${t.isPrimary}`),
    check("patient_emergency_phone_e164", sql`${t.phone} ~ '^[+][1-9][0-9]{7,14}$'`),
  ],
);

export const patientConsents = pgTable(
  "patient_consents",
  {
    id: uuid().primaryKey().defaultRandom(),
    patientId: uuid()
      .notNull()
      .references(() => patients.id),
    purpose: consentPurposeEnum().notNull(),
    granteeOrganizationId: uuid().references(() => organizations.id),
    /** Only for break-glass: the individual who invoked it. */
    granteeUserId: uuid().references(() => users.id),
    scope: text()
      .array()
      .$type<ConsentScope[]>()
      .notNull()
      .default(sql`'{}'`),
    /** Share only records authored by this organization. Null means every organization. */
    sourceOrganizationId: uuid().references(() => organizations.id),
    noticeVersion: text(),
    justification: text(),
    method: consentMethodEnum().notNull(),
    grantedByUserId: actor("granted_by_user_id"),
    grantedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
    revokedByUserId: actor("revoked_by_user_id"),
    createdAt: createdAt(),
  },
  (t) => [
    index("patient_consents_patient_idx").on(t.patientId),
    index("patient_consents_grantee_idx").on(t.granteeOrganizationId, t.patientId),
    check(
      "patient_consents_expiry_order",
      sql`${t.expiresAt} is null or ${t.expiresAt} > ${t.grantedAt}`,
    ),
    check(
      "patient_consents_break_glass_shape",
      sql`${t.purpose} <> 'break_glass' or (${t.justification} is not null and ${t.granteeUserId} is not null and ${t.granteeOrganizationId} is not null and ${t.expiresAt} is not null)`,
    ),
    check(
      "patient_consents_data_sharing_shape",
      sql`${t.purpose} <> 'data_sharing' or (${t.granteeOrganizationId} is not null and ${t.expiresAt} is not null)`,
    ),
  ],
);

export const patientIdentifiers = pgTable(
  "patient_identifiers",
  {
    id: uuid().primaryKey().defaultRandom(),
    patientId: uuid()
      .notNull()
      .references(() => patients.id),
    type: identifierTypeEnum().notNull(),
    issuer: text().notNull().default(""),
    value: text().notNull(),
    valueNormalized: text().notNull(),
    verifiedAt: timestamp({ withTimezone: true }),
    /** ABHA linking is voluntary: the consent that authorized it. */
    consentId: uuid().references(() => patientConsents.id),
    createdBy: actor("created_by"),
    createdAt: createdAt(),
    removedAt: timestamp({ withTimezone: true }),
    removedBy: actor("removed_by"),
  },
  (t) => [
    uniqueIndex("patient_identifiers_unique_idx")
      .on(t.type, t.issuer, t.valueNormalized)
      .where(sql`${t.removedAt} is null`),
    index("patient_identifiers_patient_idx").on(t.patientId),
    // Defence in depth: a 12-digit value has the shape of an Aadhaar number. Never store one.
    check(
      "patient_identifiers_not_aadhaar_shape",
      sql`${t.type} = 'abha_id' or ${t.valueNormalized} !~ '^[0-9]{12}$'`,
    ),
  ],
);

/** Association of a platform patient with an organization, carrying that organization's MRN. */
export const patientOrganizations = pgTable(
  "patient_organizations",
  {
    id: uuid().primaryKey().defaultRandom(),
    patientId: uuid()
      .notNull()
      .references(() => patients.id),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id),
    mrn: text().notNull(),
    status: linkStatusEnum().notNull().default("active"),
    linkMethod: linkMethodEnum().notNull(),
    registeredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** Maintained by the appointments module (not built yet). */
    lastVisitAt: timestamp({ withTimezone: true }),
    createdBy: actor("created_by"),
    updatedBy: actor("updated_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("patient_organizations_patient_org_unique").on(t.patientId, t.organizationId),
    unique("patient_organizations_org_mrn_unique").on(t.organizationId, t.mrn),
    index("patient_organizations_org_registered_idx").on(t.organizationId, t.registeredAt),
  ],
);

export const patientCareRelationships = pgTable(
  "patient_care_relationships",
  {
    id: uuid().primaryKey().defaultRandom(),
    patientId: uuid()
      .notNull()
      .references(() => patients.id),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id),
    providerUserId: uuid()
      .notNull()
      .references(() => users.id),
    basis: careBasisEnum().notNull(),
    startedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp({ withTimezone: true }),
    createdBy: actor("created_by"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("patient_care_active_idx")
      .on(t.patientId, t.organizationId, t.providerUserId)
      .where(sql`${t.endedAt} is null`),
    index("patient_care_provider_idx").on(t.providerUserId, t.organizationId),
  ],
);

export const patientFamilyMembers = pgTable(
  "patient_family_members",
  {
    id: uuid().primaryKey().defaultRandom(),
    /** The patient who manages the member. */
    ownerPatientId: uuid()
      .notNull()
      .references(() => patients.id),
    memberPatientId: uuid()
      .notNull()
      .references(() => patients.id),
    relationship: familyRelationshipEnum().notNull(),
    representation: representationEnum().notNull(),
    authorizationAttestedAt: timestamp({ withTimezone: true }),
    /** When the adult accepted the invitation. Adult representatives have no access until this is set. */
    authorizedByMemberAt: timestamp({ withTimezone: true }),
    revokedBy: actor("revoked_by"),
    startedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp({ withTimezone: true }),
    createdBy: actor("created_by"),
    createdAt: createdAt(),
  },
  (t) => [
    check("patient_family_not_self", sql`${t.ownerPatientId} <> ${t.memberPatientId}`),
    uniqueIndex("patient_family_active_idx")
      .on(t.ownerPatientId, t.memberPatientId)
      .where(sql`${t.endedAt} is null`),
    index("patient_family_member_idx").on(t.memberPatientId),
  ],
);

export const patientDocuments = pgTable(
  "patient_documents",
  {
    id: uuid().primaryKey().defaultRandom(),
    patientId: uuid()
      .notNull()
      .references(() => patients.id),
    /** Organization whose staff uploaded it. Null when the patient uploaded it. */
    originOrganizationId: uuid().references(() => organizations.id),
    uploadedByUserId: uuid()
      .notNull()
      .references(() => users.id),
    kind: documentKindEnum().notNull(),
    title: text().notNull(),
    fileName: text().notNull(),
    mimeType: text().notNull(),
    sizeBytes: integer().notNull(),
    storageKey: text().notNull().unique(),
    sha256: text().notNull(),
    createdAt: createdAt(),
    /** Soft removal: the stored file is kept for legal retention. */
    removedAt: timestamp({ withTimezone: true }),
    removedBy: actor("removed_by"),
    /** Result of the malware scan at upload. unscanned only when no scanner is configured (development). */
    scanStatus: text({ enum: ["clean", "unscanned"] })
      .notNull()
      .default("unscanned"),
    /** Optimistic-concurrency token for rename and removal. */
    updatedAt: updatedAt(),
    updatedBy: actor("updated_by"),
  },
  (t) => [
    index("patient_documents_patient_idx").on(t.patientId),
    check("patient_documents_size_positive", sql`${t.sizeBytes} > 0`),
  ],
);

export const patientClinicalProfiles = pgTable("patient_clinical_profiles", {
  patientId: uuid()
    .primaryKey()
    .references(() => patients.id),
  allergies: text()
    .array()
    .notNull()
    .default(sql`'{}'`),
  conditions: text()
    .array()
    .notNull()
    .default(sql`'{}'`),
  chronicDiseases: text()
    .array()
    .notNull()
    .default(sql`'{}'`),
  currentMedications: text()
    .array()
    .notNull()
    .default(sql`'{}'`),
  previousSurgeries: text()
    .array()
    .notNull()
    .default(sql`'{}'`),
  familyHistory: text()
    .array()
    .notNull()
    .default(sql`'{}'`),
  smokingStatus: text(),
  alcoholUse: text(),
  accessibilityNeeds: text(),
  pregnancyStatus: text(),
  updatedBy: actor("updated_by"),
  updatedByOrganizationId: uuid().references(() => organizations.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Append-only (trigger). Records every access attempt to a patient record. */
export const patientAccessLogs = pgTable(
  "patient_access_logs",
  {
    id: uuid().primaryKey().defaultRandom(),
    occurredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    patientId: uuid()
      .notNull()
      .references(() => patients.id),
    actorUserId: actor("actor_user_id"),
    actorOrganizationId: uuid().references(() => organizations.id),
    actorRole: memberRoleEnum(),
    action: text().notNull(),
    basis: accessBasisEnum(),
    outcome: accessOutcomeEnum().notNull(),
    alert: boolean().notNull().default(false),
    requestId: text(),
    ipAddress: text(),
    metadata: jsonb().$type<Record<string, string | number | boolean | null>>(),
  },
  (t) => [
    index("patient_access_logs_patient_idx").on(t.patientId, t.occurredAt),
    index("patient_access_logs_actor_idx").on(t.actorUserId),
    index("patient_access_logs_alert_idx").on(t.alert, t.occurredAt),
  ],
);

/** Append-only (trigger). */
export const patientMergeHistory = pgTable("patient_merge_history", {
  id: uuid().primaryKey().defaultRandom(),
  survivorPatientId: uuid()
    .notNull()
    .references(() => patients.id),
  mergedPatientId: uuid()
    .notNull()
    .references(() => patients.id),
  mergedByUserId: uuid()
    .notNull()
    .references(() => users.id),
  reason: text().notNull(),
  snapshot: jsonb().$type<Record<string, unknown>>().notNull(),
  moved: jsonb().$type<Record<string, number>>().notNull(),
  /** The exact rows that moved, so a controlled reversal is possible. Null for merges made before reversal existed. */
  manifest: jsonb().$type<Record<string, unknown>>(),
  kind: text({ enum: ["merge", "unmerge"] })
    .notNull()
    .default("merge"),
  /** For an unmerge: the merge it reverses. */
  reversesId: uuid(),
  createdAt: createdAt(),
});

export const otpChallenges = pgTable(
  "otp_challenges",
  {
    id: uuid().primaryKey().defaultRandom(),
    purpose: otpPurposeEnum().notNull(),
    mobile: text().notNull(),
    patientId: uuid().references(() => patients.id),
    requestedByUserId: actor("requested_by_user_id"),
    organizationId: uuid().references(() => organizations.id),
    codeHash: text().notNull(),
    attempts: integer().notNull().default(0),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    consumedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("otp_challenges_mobile_idx").on(t.mobile, t.createdAt)],
);

/** Two-person control: one super admin requests, a different one approves. */
export const patientMergeRequests = pgTable(
  "patient_merge_requests",
  {
    id: uuid().primaryKey().defaultRandom(),
    kind: text({ enum: ["merge", "unmerge"] }).notNull(),
    status: text({ enum: ["pending", "approved", "rejected", "cancelled"] })
      .notNull()
      .default("pending"),
    survivorPatientId: uuid()
      .notNull()
      .references(() => patients.id),
    duplicatePatientId: uuid()
      .notNull()
      .references(() => patients.id),
    /** For an unmerge: the history row to reverse. */
    historyId: uuid().references(() => patientMergeHistory.id),
    reason: text().notNull(),
    requestedBy: uuid()
      .notNull()
      .references(() => users.id),
    requestedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    decidedBy: actor("decided_by"),
    decidedAt: timestamp({ withTimezone: true }),
    decisionNote: text(),
    moved: jsonb().$type<Record<string, number>>(),
    createdAt: createdAt(),
  },
  (t) => [
    // The database, not just the application, refuses self-approval.
    check(
      "patient_merge_requests_two_person",
      sql`${t.decidedBy} is null or ${t.decidedBy} <> ${t.requestedBy}`,
    ),
    check(
      "patient_merge_requests_distinct",
      sql`${t.survivorPatientId} <> ${t.duplicatePatientId}`,
    ),
    uniqueIndex("patient_merge_requests_pending_idx")
      .on(t.survivorPatientId, t.duplicatePatientId, t.kind)
      .where(sql`${t.status} = 'pending'`),
    index("patient_merge_requests_status_idx").on(t.status, t.requestedAt),
  ],
);

/** An adult must accept before anyone can manage their record. */
export const patientFamilyInvitations = pgTable(
  "patient_family_invitations",
  {
    id: uuid().primaryKey().defaultRandom(),
    ownerPatientId: uuid()
      .notNull()
      .references(() => patients.id),
    /** Resolved when the entered Patient ID and date of birth match an adult account. Null otherwise (no oracle). */
    inviteePatientId: uuid().references(() => patients.id),
    inviteeCodeEntered: text().notNull(),
    relationship: familyRelationshipEnum().notNull(),
    status: text({ enum: ["pending", "accepted", "declined", "cancelled", "expired"] })
      .notNull()
      .default("pending"),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    createdBy: uuid()
      .notNull()
      .references(() => users.id),
    respondedAt: timestamp({ withTimezone: true }),
    respondedBy: actor("responded_by"),
    createdAt: createdAt(),
  },
  (t) => [
    index("patient_family_invitations_invitee_idx").on(t.inviteePatientId, t.status),
    index("patient_family_invitations_owner_idx").on(t.ownerPatientId),
  ],
);
