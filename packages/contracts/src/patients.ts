import { z } from "zod";
import { OrganizationTypeSchema, RoleSchema } from "./portals";

/** Bump when the privacy notice text changes; consents record the version accepted. */
export const PRIVACY_NOTICE_VERSION = "2026-01";

export const GENDERS = ["female", "male", "other", "undisclosed"] as const;
export const GenderSchema = z.enum(GENDERS);
export type Gender = z.infer<typeof GenderSchema>;

export const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;
export const BloodGroupSchema = z.enum(BLOOD_GROUPS);
export type BloodGroup = z.infer<typeof BloodGroupSchema>;

export const PATIENT_STATUSES = ["active", "inactive", "merged"] as const;
export const PatientStatusSchema = z.enum(PATIENT_STATUSES);
export type PatientStatus = z.infer<typeof PatientStatusSchema>;

/** Aadhaar is deliberately absent. It must never become an identifier type here. */
export const IDENTIFIER_TYPES = [
  "abha_id",
  "abha_address",
  "passport",
  "national_id",
  "previous_record",
] as const;
export const IdentifierTypeSchema = z.enum(IDENTIFIER_TYPES);
export type IdentifierType = z.infer<typeof IdentifierTypeSchema>;

export const CONSENT_SCOPES = ["demographics", "clinical", "documents"] as const;
export const ConsentScopeSchema = z.enum(CONSENT_SCOPES);
export type ConsentScope = z.infer<typeof ConsentScopeSchema>;

export const CONSENT_PURPOSES = [
  "privacy_notice",
  "abha_linking",
  "data_sharing",
  "break_glass",
] as const;
export const ConsentPurposeSchema = z.enum(CONSENT_PURPOSES);

export const DOCUMENT_KINDS = [
  "medical_report",
  "lab_report",
  "prescription",
  "imaging",
  "insurance",
  "identity",
  "profile_photo",
  "other",
] as const;
export const DocumentKindSchema = z.enum(DOCUMENT_KINDS);

export const FAMILY_RELATIONSHIPS = [
  "spouse",
  "father",
  "mother",
  "son",
  "daughter",
  "sibling",
  "other",
] as const;
export const FamilyRelationshipSchema = z.enum(FAMILY_RELATIONSHIPS);
export const REPRESENTATIONS = ["none", "guardian", "authorized_representative"] as const;
export const RepresentationSchema = z.enum(REPRESENTATIONS);

export const ACCESS_BASES = [
  "self",
  "representative",
  "org_association",
  "care_relationship",
  "break_glass",
  "admin",
] as const;
export const AccessBasisSchema = z.enum(ACCESS_BASES);
export type AccessBasis = z.infer<typeof AccessBasisSchema>;

export const DOCUMENT_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

// ---- building blocks ---------------------------------------------------------------------

const name = (max: number) => z.string().trim().min(1).max(max);

/** Accepts "+91 98765-43210" and normalizes to E.164. International numbers are supported. */
export const MobileNumberSchema = z
  .string()
  .transform((value) => value.replace(/[\s\-().]/g, ""))
  .pipe(z.string().regex(/^\+[1-9]\d{7,14}$/, "Use international format, e.g. +919876543210"));

export const DateOfBirthSchema = z.iso
  .date()
  .refine(
    (value) => value <= new Date().toISOString().slice(0, 10),
    "Date of birth cannot be in the future",
  )
  .refine((value) => value >= "1900-01-01", "Date of birth is too far in the past");

export const AddressSchema = z.object({
  line1: name(200),
  line2: z.string().trim().max(200).optional(),
  city: name(100),
  district: name(100),
  state: name(100),
  country: z
    .string()
    .trim()
    .length(2)
    .transform((v) => v.toUpperCase()),
  postalCode: z.string().trim().min(3).max(12),
});
export type Address = z.infer<typeof AddressSchema>;

export const EmergencyContactSchema = z.object({
  name: name(120),
  phone: MobileNumberSchema,
  relationship: name(60),
});
export type EmergencyContact = z.infer<typeof EmergencyContactSchema>;

export const PreferredLanguageSchema = z
  .string()
  .trim()
  .regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, "Use a language code such as en, hi or ar");

export const OtpCodeSchema = z.string().regex(/^\d{6}$/, "Enter the 6-digit code");

export const IdentifierInputSchema = z
  .object({
    type: IdentifierTypeSchema,
    value: z.string().trim().min(3).max(64),
    /** Issuing country (passport, national ID) or organization (previous record). */
    issuer: z.string().trim().max(60).optional(),
    /** Required for ABHA identifiers: linking must be voluntary and consent-based. */
    consentConfirmed: z.boolean().optional(),
  })
  .refine((v) => !(v.type.startsWith("abha_") && v.consentConfirmed !== true), {
    message: "ABHA linking needs the patient's consent",
    path: ["consentConfirmed"],
  });
export type IdentifierInput = z.infer<typeof IdentifierInputSchema>;

export const PatientDemographicsSchema = z.object({
  firstName: name(80),
  middleName: z.string().trim().max(80).optional(),
  lastName: name(80),
  dateOfBirth: DateOfBirthSchema,
  gender: GenderSchema,
  bloodGroup: BloodGroupSchema.optional(),
  mobile: MobileNumberSchema,
  alternateMobile: MobileNumberSchema.optional(),
  email: z.email().max(254).optional(),
  preferredLanguage: PreferredLanguageSchema,
  address: AddressSchema,
  emergencyContact: EmergencyContactSchema.optional(),
});
export type PatientDemographics = z.infer<typeof PatientDemographicsSchema>;

export const DuplicateReviewSchema = z.object({
  confirmedDistinct: z.literal(true),
  reason: z.string().trim().min(10).max(500),
});

const otpProof = z.object({ challengeId: z.uuid(), code: OtpCodeSchema });

// ---- registration -----------------------------------------------------------------------

export const OtpRequestSchema = z.object({ mobile: MobileNumberSchema });
export const OtpChallengeSchema = z.object({
  challengeId: z.uuid(),
  expiresInSeconds: z.number().int().positive(),
});

export const PatientRegistrationSchema = PatientDemographicsSchema.extend({
  identifiers: z.array(IdentifierInputSchema).max(5).optional(),
  privacyNoticeAcknowledged: z.literal(true),
  mobileVerification: otpProof.optional(),
  assignedPhysicianUserId: z.uuid().optional(),
  duplicateReview: DuplicateReviewSchema.optional(),
});
export type PatientRegistration = z.infer<typeof PatientRegistrationSchema>;

export const SelfRegistrationSchema = PatientDemographicsSchema.extend({
  email: z.email().max(254),
  password: z.string().min(12).max(128),
  challengeId: z.uuid(),
  code: OtpCodeSchema,
  noticeVersion: z.literal(PRIVACY_NOTICE_VERSION),
  duplicateReview: DuplicateReviewSchema.optional(),
});
export type SelfRegistration = z.infer<typeof SelfRegistrationSchema>;

export const DuplicateCheckSchema = z.object({
  firstName: name(80),
  middleName: z.string().trim().max(80).optional(),
  lastName: name(80),
  dateOfBirth: DateOfBirthSchema,
  mobile: MobileNumberSchema.optional(),
  identifiers: z.array(IdentifierInputSchema).max(5).optional(),
});
export type DuplicateCheck = z.infer<typeof DuplicateCheckSchema>;

export const DuplicateMatchSchema = z.object({
  patientId: z.uuid(),
  patientCode: z.string(),
  maskedName: z.string(),
  birthYear: z.number().int(),
  maskedMobile: z.string().nullable(),
  confidence: z.enum(["high", "medium"]),
  reasons: z.array(z.enum(["identifier", "mobile", "date_of_birth", "name"])),
  alreadyAssociated: z.boolean(),
});
export type DuplicateMatch = z.infer<typeof DuplicateMatchSchema>;
export const DuplicateCheckResultSchema = z.object({ matches: z.array(DuplicateMatchSchema) });

// ---- read models ------------------------------------------------------------------------

export const PatientSummarySchema = z.object({
  id: z.uuid(),
  patientCode: z.string(),
  fullName: z.string(),
  age: z.number().int(),
  gender: GenderSchema,
  mobile: z.string().nullable(),
  mobileVerified: z.boolean(),
  organizationId: z.uuid(),
  organizationName: z.string(),
  mrn: z.string(),
  registeredAt: z.iso.datetime(),
  lastVisitAt: z.iso.datetime().nullable(),
  status: PatientStatusSchema,
});
export type PatientSummary = z.infer<typeof PatientSummarySchema>;

export const PatientListQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  gender: GenderSchema.optional(),
  status: PatientStatusSchema.optional(),
  registeredFrom: z.iso.date().optional(),
  registeredTo: z.iso.date().optional(),
  organizationId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  sort: z.enum(["name", "registeredAt", "patientCode", "age"]).default("registeredAt"),
  direction: z.enum(["asc", "desc"]).default("desc"),
});
export type PatientListQuery = z.input<typeof PatientListQuerySchema>;

export const PatientListSchema = z.object({
  items: z.array(PatientSummarySchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
});

export const PatientAccessSchema = z.object({
  basis: AccessBasisSchema,
  level: z.enum(["self", "demographics", "clinical", "break_glass"]),
  canEdit: z.boolean(),
  /** Which demographic fields the caller may change. */
  editableFields: z.array(z.string()),
  canViewClinical: z.boolean(),
  canWriteClinical: z.boolean(),
  canManageConsents: z.boolean(),
  canManageFamily: z.boolean(),
  expiresAt: z.iso.datetime().nullable(),
});
export type PatientAccess = z.infer<typeof PatientAccessSchema>;

export const PatientIdentifierSchema = z.object({
  id: z.uuid(),
  type: IdentifierTypeSchema,
  /** Masked unless the caller is the patient or a representative. */
  value: z.string(),
  issuer: z.string().nullable(),
  verified: z.boolean(),
  createdAt: z.iso.datetime(),
});

export const PatientOrganizationLinkSchema = z.object({
  organizationId: z.uuid(),
  organizationName: z.string(),
  organizationType: OrganizationTypeSchema,
  mrn: z.string(),
  status: z.enum(["active", "inactive"]),
  registeredAt: z.iso.datetime(),
  lastVisitAt: z.iso.datetime().nullable(),
});

export const PatientDetailSchema = z.object({
  id: z.uuid(),
  patientCode: z.string(),
  status: PatientStatusSchema,
  firstName: z.string(),
  middleName: z.string().nullable(),
  lastName: z.string(),
  fullName: z.string(),
  dateOfBirth: z.iso.date(),
  age: z.number().int(),
  gender: GenderSchema,
  bloodGroup: BloodGroupSchema.nullable(),
  preferredLanguage: z.string(),
  mobile: z.string().nullable(),
  mobileVerified: z.boolean(),
  alternateMobile: z.string().nullable(),
  email: z.string().nullable(),
  address: AddressSchema.nullable(),
  emergencyContact: EmergencyContactSchema.nullable(),
  identifiers: z.array(PatientIdentifierSchema),
  /** The caller's own organization link; patients see every organization. */
  organizations: z.array(PatientOrganizationLinkSchema),
  hasAccount: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  access: PatientAccessSchema,
});
export type PatientDetail = z.infer<typeof PatientDetailSchema>;

export const PatientUpdateSchema = z.object({
  /** Optimistic concurrency: the `updatedAt` the edit started from. */
  expectedUpdatedAt: z.iso.datetime(),
  firstName: name(80).optional(),
  middleName: z.string().trim().max(80).nullable().optional(),
  lastName: name(80).optional(),
  dateOfBirth: DateOfBirthSchema.optional(),
  gender: GenderSchema.optional(),
  bloodGroup: BloodGroupSchema.nullable().optional(),
  alternateMobile: MobileNumberSchema.nullable().optional(),
  email: z.email().max(254).nullable().optional(),
  preferredLanguage: PreferredLanguageSchema.optional(),
  address: AddressSchema.optional(),
  emergencyContact: EmergencyContactSchema.nullable().optional(),
});
export type PatientUpdate = z.infer<typeof PatientUpdateSchema>;

export const PatientIdParamsSchema = z.object({ patientId: z.uuid() });

// ---- lookup, linking --------------------------------------------------------------------

export const PatientLookupQuerySchema = z
  .object({
    code: z.string().trim().max(32).optional(),
    mobile: MobileNumberSchema.optional(),
    dateOfBirth: DateOfBirthSchema.optional(),
  })
  .refine((v) => Boolean(v.code) || Boolean(v.mobile && v.dateOfBirth), {
    message: "Provide a Patient ID, or a mobile number together with the date of birth",
  });
export const PatientLookupResultSchema = z.object({ matches: z.array(DuplicateMatchSchema) });

export const LinkOtpResponseSchema = OtpChallengeSchema.extend({ maskedMobile: z.string() });

export const LinkPatientSchema = z.object({
  verification: z.discriminatedUnion("method", [
    z.object({ method: z.literal("otp"), challengeId: z.uuid(), code: OtpCodeSchema }),
    z.object({
      method: z.literal("document"),
      documentType: z.enum(["passport", "national_id", "driving_licence", "other"]),
    }),
  ]),
  assignedPhysicianUserId: z.uuid().optional(),
});

// ---- clinical profile -------------------------------------------------------------------

const textList = z.array(z.string().trim().min(1).max(200)).max(50);
export const ClinicalProfileFieldsSchema = z.object({
  allergies: textList,
  conditions: textList,
  chronicDiseases: textList,
  currentMedications: textList,
  previousSurgeries: textList,
  familyHistory: textList,
  smokingStatus: z.enum(["never", "former", "current", "unknown"]).nullable(),
  alcoholUse: z.enum(["none", "occasional", "regular", "unknown"]).nullable(),
  accessibilityNeeds: z.string().trim().max(500).nullable(),
  pregnancyStatus: z.enum(["not_applicable", "not_pregnant", "pregnant", "unknown"]).nullable(),
});
export const ClinicalProfileSchema = ClinicalProfileFieldsSchema.extend({
  updatedAt: z.iso.datetime().nullable(),
  updatedByName: z.string().nullable(),
});
export type ClinicalProfile = z.infer<typeof ClinicalProfileSchema>;
export const ClinicalProfileUpdateSchema = ClinicalProfileFieldsSchema.extend({
  expectedUpdatedAt: z.iso.datetime().nullable(),
});

// ---- identifiers ------------------------------------------------------------------------

export const IdentifierParamsSchema = PatientIdParamsSchema.extend({ identifierId: z.uuid() });
export const AddIdentifierSchema = IdentifierInputSchema;

// ---- consents, break-glass --------------------------------------------------------------

export const ConsentSchema = z.object({
  id: z.uuid(),
  purpose: ConsentPurposeSchema,
  granteeOrganizationId: z.uuid().nullable(),
  granteeOrganizationName: z.string().nullable(),
  scope: z.array(ConsentScopeSchema),
  sourceOrganizationId: z.uuid().nullable(),
  sourceOrganizationName: z.string().nullable(),
  grantedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime().nullable(),
  revokedAt: z.iso.datetime().nullable(),
  status: z.enum(["active", "expired", "revoked"]),
  noticeVersion: z.string().nullable(),
  justification: z.string().nullable(),
  grantedByName: z.string().nullable(),
});
export type Consent = z.infer<typeof ConsentSchema>;
export const ConsentListSchema = z.object({ items: z.array(ConsentSchema) });

export const GrantConsentSchema = z.object({
  granteeOrganizationId: z.uuid(),
  scope: z.array(ConsentScopeSchema).min(1),
  /** Limit sharing to records created by this organization. Omit to share records from all organizations. */
  sourceOrganizationId: z.uuid().optional(),
  /** Defaults to 12 months. Maximum 24 months. */
  expiresAt: z.iso.datetime().optional(),
});
export const ConsentParamsSchema = PatientIdParamsSchema.extend({ consentId: z.uuid() });

/** Emergency access lasts this long; more time needs explicit reauthorization. */
export const BREAK_GLASS_MINUTES = 60;
/** A second request inside this window counts as an extension and needs the password again. */
export const BREAK_GLASS_REAUTH_WINDOW_HOURS = 24;
export const BreakGlassSchema = z.object({
  justification: z.string().trim().min(20).max(1000),
  /** Required for an extension: the person's current password. */
  password: z.string().min(1).max(256).optional(),
});

// ---- care relationships -----------------------------------------------------------------

export const CareRelationshipSchema = z.object({
  id: z.uuid(),
  organizationId: z.uuid(),
  providerUserId: z.uuid(),
  providerName: z.string(),
  basis: z.enum(["registration", "verified_link", "assigned"]),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
});
export const CareRelationshipListSchema = z.object({ items: z.array(CareRelationshipSchema) });
export const AssignProviderSchema = z.object({ providerUserId: z.uuid() });
export const CareRelationshipParamsSchema = PatientIdParamsSchema.extend({
  relationshipId: z.uuid(),
});

export const ProviderSchema = z.object({ userId: z.uuid(), fullName: z.string() });
export const ProviderListSchema = z.object({ items: z.array(ProviderSchema) });

export const DirectoryOrganizationSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  type: OrganizationTypeSchema,
});
export const DirectoryOrganizationListSchema = z.object({
  items: z.array(DirectoryOrganizationSchema),
});
export const DirectoryQuerySchema = z.object({ q: z.string().trim().max(100).optional() });

// ---- family -----------------------------------------------------------------------------

export const FamilyMemberSchema = z.object({
  linkId: z.uuid(),
  patientId: z.uuid(),
  patientCode: z.string(),
  fullName: z.string(),
  age: z.number().int(),
  relationship: FamilyRelationshipSchema,
  representation: RepresentationSchema,
  startedAt: z.iso.datetime(),
});
export const FamilyListSchema = z.object({ items: z.array(FamilyMemberSchema) });

/** Adds a child (under 18) the manager is the guardian of. Adults must be invited (see FamilyInvitation). */
export const AddFamilyMemberSchema = z.object({
  relationship: FamilyRelationshipSchema,
  member: z.object({
    firstName: name(80),
    middleName: z.string().trim().max(80).optional(),
    lastName: name(80),
    dateOfBirth: DateOfBirthSchema,
    gender: GenderSchema,
    bloodGroup: BloodGroupSchema.optional(),
    preferredLanguage: PreferredLanguageSchema,
    address: AddressSchema.optional(),
  }),
});
export const FamilyLinkParamsSchema = PatientIdParamsSchema.extend({ linkId: z.uuid() });

// ---- documents --------------------------------------------------------------------------

export const PatientDocumentSchema = z.object({
  id: z.uuid(),
  kind: DocumentKindSchema,
  title: z.string(),
  fileName: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  originOrganizationId: z.uuid().nullable(),
  originOrganizationName: z.string().nullable(),
  uploadedByName: z.string(),
  uploadedAt: z.iso.datetime(),
  /** Send back on edit or removal: a mismatch means someone else changed it first. */
  updatedAt: z.iso.datetime(),
  scanStatus: z.enum(["clean", "unscanned"]),
});
export type PatientDocument = z.infer<typeof PatientDocumentSchema>;
export const PatientDocumentListSchema = z.object({ items: z.array(PatientDocumentSchema) });
export const DocumentParamsSchema = PatientIdParamsSchema.extend({ documentId: z.uuid() });
export const UpdateDocumentSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  kind: DocumentKindSchema.optional(),
  expectedUpdatedAt: z.iso.datetime(),
});
export const RemoveDocumentQuerySchema = z.object({ expectedUpdatedAt: z.iso.datetime() });

// ---- adult family: invitation and acceptance -----------------------------------------------

export const FamilyInvitationCreateSchema = z.object({
  inviteePatientCode: z.string().trim().min(8).max(32),
  inviteeDateOfBirth: DateOfBirthSchema,
  relationship: FamilyRelationshipSchema,
});
export const FamilyInvitationSchema = z.object({
  id: z.uuid(),
  direction: z.enum(["outgoing", "incoming"]),
  status: z.enum(["pending", "accepted", "declined", "cancelled", "expired"]),
  relationship: FamilyRelationshipSchema,
  /** Incoming: who is asking. Outgoing: the Patient ID that was entered (the name is never shown). */
  otherParty: z.string(),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
});
export const FamilyInvitationListSchema = z.object({ items: z.array(FamilyInvitationSchema) });
export const FamilyInvitationParamsSchema = PatientIdParamsSchema.extend({
  invitationId: z.uuid(),
});
export const RespondInvitationSchema = z.object({ decision: z.enum(["accept", "decline"]) });
export const RepresentativeSchema = z.object({
  linkId: z.uuid(),
  fullName: z.string(),
  relationship: FamilyRelationshipSchema,
  representation: RepresentationSchema,
  startedAt: z.iso.datetime(),
});
export const RepresentativeListSchema = z.object({ items: z.array(RepresentativeSchema) });

// ---- access history ---------------------------------------------------------------------

export const AccessLogEntrySchema = z.object({
  id: z.uuid(),
  occurredAt: z.iso.datetime(),
  actorName: z.string().nullable(),
  actorRole: RoleSchema.nullable(),
  organizationName: z.string().nullable(),
  action: z.string(),
  basis: AccessBasisSchema.nullable(),
  outcome: z.enum(["allowed", "denied"]),
  alert: z.boolean(),
});
export const AccessHistoryQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export const AccessHistorySchema = z.object({
  items: z.array(AccessLogEntrySchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
});

// ---- platform administration ------------------------------------------------------------

export const PlatformPatientSchema = z.object({
  id: z.uuid(),
  patientCode: z.string(),
  fullName: z.string(),
  birthYear: z.number().int(),
  status: PatientStatusSchema,
  mergedIntoPatientId: z.uuid().nullable(),
  organizationCount: z.number().int(),
  hasAccount: z.boolean(),
  createdAt: z.iso.datetime(),
});
export const PlatformPatientQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: PatientStatusSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export const PlatformPatientListSchema = z.object({
  items: z.array(PlatformPatientSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
});
export const PlatformPatientStatusSchema = z.object({
  status: z.enum(["active", "inactive"]),
  reason: z.string().trim().min(10).max(500),
});
// ---- merge: two-person approval --------------------------------------------------------------

export const MergeRequestCreateSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("merge"),
    survivorPatientId: z.uuid(),
    duplicatePatientId: z.uuid(),
    reason: z.string().trim().min(20).max(1000),
  }),
  z.object({
    kind: z.literal("unmerge"),
    /** The merge-history row to reverse. */
    historyId: z.uuid(),
    reason: z.string().trim().min(20).max(1000),
  }),
]);
export type MergeRequestCreate = z.infer<typeof MergeRequestCreateSchema>;
export const MergePatientRefSchema = z.object({
  id: z.uuid(),
  patientCode: z.string(),
  fullName: z.string(),
});
export const MergeRequestSchema = z.object({
  id: z.uuid(),
  kind: z.enum(["merge", "unmerge"]),
  status: z.enum(["pending", "approved", "rejected", "cancelled"]),
  reason: z.string(),
  requestedByName: z.string(),
  requestedByUserId: z.uuid(),
  requestedAt: z.iso.datetime(),
  decidedByName: z.string().nullable(),
  decidedAt: z.iso.datetime().nullable(),
  decisionNote: z.string().nullable(),
  survivor: MergePatientRefSchema,
  duplicate: MergePatientRefSchema,
  historyId: z.uuid().nullable(),
  /** After approval: rows moved (or restored). */
  moved: z.record(z.string(), z.number().int()).nullable(),
});
export type MergeRequest = z.infer<typeof MergeRequestSchema>;
export const MergeRequestQuerySchema = z.object({
  status: z.enum(["pending", "approved", "rejected", "cancelled"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export const MergeRequestListSchema = z.object({
  items: z.array(MergeRequestSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
});
export const MergeRequestParamsSchema = z.object({ requestId: z.uuid() });
export const MergeRejectSchema = z.object({ note: z.string().trim().min(3).max(500) });
export const MergeHistoryEntrySchema = z.object({
  id: z.uuid(),
  kind: z.enum(["merge", "unmerge"]),
  survivor: MergePatientRefSchema,
  mergedPatient: MergePatientRefSchema,
  mergedByName: z.string(),
  reason: z.string(),
  createdAt: z.iso.datetime(),
  /** True when a manifest exists and the merge has not been reversed yet. */
  reversible: z.boolean(),
});
export const MergeHistoryListSchema = z.object({ items: z.array(MergeHistoryEntrySchema) });
export const PlatformAccessLogQuerySchema = z.object({
  patientId: z.uuid().optional(),
  alertsOnly: z.enum(["true", "false"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export const PlatformAccessLogEntrySchema = AccessLogEntrySchema.extend({
  patientId: z.uuid(),
  patientCode: z.string(),
});
export const PlatformAccessLogSchema = z.object({
  items: z.array(PlatformAccessLogEntrySchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
});
