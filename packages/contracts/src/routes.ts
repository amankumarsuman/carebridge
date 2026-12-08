import { z } from "zod";
import {
  LoginRequestSchema,
  AuthMethodsSchema,
  MeResponseSchema,
  OkResponseSchema,
  OtpLoginRequestSchema,
  OtpLoginVerifySchema,
  PortalRequestSchema,
  SessionSchema,
  SwitchOrganizationRequestSchema,
} from "./auth";
import {
  OrganizationListSchema,
  OrganizationMemberListSchema,
  OrganizationParamsSchema,
} from "./organizations";
import {
  AccessHistoryQuerySchema,
  AccessHistorySchema,
  AddFamilyMemberSchema,
  AddIdentifierSchema,
  AssignProviderSchema,
  BreakGlassSchema,
  CareRelationshipListSchema,
  CareRelationshipParamsSchema,
  CareRelationshipSchema,
  ClinicalProfileSchema,
  ClinicalProfileUpdateSchema,
  ConsentListSchema,
  ConsentParamsSchema,
  ConsentSchema,
  DirectoryOrganizationListSchema,
  DirectoryQuerySchema,
  DocumentParamsSchema,
  DuplicateCheckResultSchema,
  DuplicateCheckSchema,
  FamilyLinkParamsSchema,
  FamilyListSchema,
  FamilyMemberSchema,
  GrantConsentSchema,
  IdentifierParamsSchema,
  LinkOtpResponseSchema,
  LinkPatientSchema,
  FamilyInvitationCreateSchema,
  FamilyInvitationListSchema,
  FamilyInvitationParamsSchema,
  MergeHistoryListSchema,
  MergeRejectSchema,
  MergeRequestCreateSchema,
  MergeRequestListSchema,
  MergeRequestParamsSchema,
  MergeRequestQuerySchema,
  MergeRequestSchema,
  RemoveDocumentQuerySchema,
  RepresentativeListSchema,
  RespondInvitationSchema,
  UpdateDocumentSchema,
  OtpChallengeSchema,
  OtpRequestSchema,
  PatientDetailSchema,
  PatientDocumentListSchema,
  PatientDocumentSchema,
  PatientIdParamsSchema,
  PatientListQuerySchema,
  PatientListSchema,
  PatientLookupQuerySchema,
  PatientLookupResultSchema,
  PatientRegistrationSchema,
  PatientUpdateSchema,
  PlatformAccessLogQuerySchema,
  PlatformAccessLogSchema,
  PlatformPatientListSchema,
  PlatformPatientQuerySchema,
  PlatformPatientStatusSchema,
  ProviderListSchema,
  SelfRegistrationSchema,
} from "./patients";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface RouteDefinition {
  readonly method: HttpMethod;
  readonly path: string;
  readonly params?: z.ZodType;
  readonly query?: z.ZodType;
  readonly body?: z.ZodType;
  readonly response: z.ZodType;
}

const route = <const R extends RouteDefinition>(definition: R): R => definition;

export const API_PREFIX = "/api/v1";
const P = `${API_PREFIX}/patients`;

/**
 * The API contract. The server registers handlers from these definitions and the
 * browser client calls them, so request and response shapes cannot drift apart.
 */
export const apiRoutes = {
  // ---- auth ----
  login: route({
    method: "POST",
    path: `${API_PREFIX}/auth/login`,
    body: LoginRequestSchema,
    response: SessionSchema,
  }),
  refresh: route({
    method: "POST",
    path: `${API_PREFIX}/auth/refresh`,
    body: PortalRequestSchema,
    response: SessionSchema,
  }),
  logout: route({
    method: "POST",
    path: `${API_PREFIX}/auth/logout`,
    body: PortalRequestSchema,
    response: OkResponseSchema,
  }),
  me: route({ method: "GET", path: `${API_PREFIX}/auth/me`, response: MeResponseSchema }),
  authMethods: route({
    method: "GET",
    path: `${API_PREFIX}/auth/methods`,
    response: AuthMethodsSchema,
  }),
  requestOtpLogin: route({
    method: "POST",
    path: `${API_PREFIX}/auth/otp/request`,
    body: OtpLoginRequestSchema,
    response: OtpChallengeSchema,
  }),
  verifyOtpLogin: route({
    method: "POST",
    path: `${API_PREFIX}/auth/otp/verify`,
    body: OtpLoginVerifySchema,
    response: SessionSchema,
  }),
  switchOrganization: route({
    method: "POST",
    path: `${API_PREFIX}/auth/switch-organization`,
    body: SwitchOrganizationRequestSchema,
    response: SessionSchema,
  }),

  // ---- organizations ----
  listOrganizationMembers: route({
    method: "GET",
    path: `${API_PREFIX}/organizations/:organizationId/members`,
    params: OrganizationParamsSchema,
    response: OrganizationMemberListSchema,
  }),
  listOrganizationProviders: route({
    method: "GET",
    path: `${API_PREFIX}/organizations/:organizationId/providers`,
    params: OrganizationParamsSchema,
    response: ProviderListSchema,
  }),
  listPlatformOrganizations: route({
    method: "GET",
    path: `${API_PREFIX}/platform/organizations`,
    response: OrganizationListSchema,
  }),
  directoryOrganizations: route({
    method: "GET",
    path: `${API_PREFIX}/directory/organizations`,
    query: DirectoryQuerySchema,
    response: DirectoryOrganizationListSchema,
  }),

  // ---- registration ----
  requestSelfRegistrationOtp: route({
    method: "POST",
    path: `${API_PREFIX}/patient-registration/otp`,
    body: OtpRequestSchema,
    response: OtpChallengeSchema,
  }),
  selfRegisterPatient: route({
    method: "POST",
    path: `${API_PREFIX}/patient-registration`,
    body: SelfRegistrationSchema,
    response: SessionSchema,
  }),
  requestStaffOtp: route({
    method: "POST",
    path: `${P}/otp`,
    body: OtpRequestSchema,
    response: OtpChallengeSchema,
  }),
  checkDuplicates: route({
    method: "POST",
    path: `${P}/duplicate-check`,
    body: DuplicateCheckSchema,
    response: DuplicateCheckResultSchema,
  }),
  lookupPatient: route({
    method: "GET",
    path: `${P}/lookup`,
    query: PatientLookupQuerySchema,
    response: PatientLookupResultSchema,
  }),
  registerPatient: route({
    method: "POST",
    path: P,
    body: PatientRegistrationSchema,
    response: PatientDetailSchema,
  }),

  // ---- patients ----
  listPatients: route({
    method: "GET",
    path: P,
    query: PatientListQuerySchema,
    response: PatientListSchema,
  }),
  myPatient: route({ method: "GET", path: `${P}/mine`, response: PatientDetailSchema }),
  getPatient: route({
    method: "GET",
    path: `${P}/:patientId`,
    params: PatientIdParamsSchema,
    response: PatientDetailSchema,
  }),
  updatePatient: route({
    method: "PATCH",
    path: `${P}/:patientId`,
    params: PatientIdParamsSchema,
    body: PatientUpdateSchema,
    response: PatientDetailSchema,
  }),
  requestLinkOtp: route({
    method: "POST",
    path: `${P}/:patientId/verification/otp`,
    params: PatientIdParamsSchema,
    response: LinkOtpResponseSchema,
  }),
  linkPatient: route({
    method: "POST",
    path: `${P}/:patientId/link`,
    params: PatientIdParamsSchema,
    body: LinkPatientSchema,
    response: PatientDetailSchema,
  }),
  getClinicalProfile: route({
    method: "GET",
    path: `${P}/:patientId/clinical-profile`,
    params: PatientIdParamsSchema,
    response: ClinicalProfileSchema,
  }),
  updateClinicalProfile: route({
    method: "PUT",
    path: `${P}/:patientId/clinical-profile`,
    params: PatientIdParamsSchema,
    body: ClinicalProfileUpdateSchema,
    response: ClinicalProfileSchema,
  }),
  addIdentifier: route({
    method: "POST",
    path: `${P}/:patientId/identifiers`,
    params: PatientIdParamsSchema,
    body: AddIdentifierSchema,
    response: PatientDetailSchema,
  }),
  removeIdentifier: route({
    method: "DELETE",
    path: `${P}/:patientId/identifiers/:identifierId`,
    params: IdentifierParamsSchema,
    response: PatientDetailSchema,
  }),

  // ---- consent and emergency access ----
  listConsents: route({
    method: "GET",
    path: `${P}/:patientId/consents`,
    params: PatientIdParamsSchema,
    response: ConsentListSchema,
  }),
  grantConsent: route({
    method: "POST",
    path: `${P}/:patientId/consents`,
    params: PatientIdParamsSchema,
    body: GrantConsentSchema,
    response: ConsentSchema,
  }),
  revokeConsent: route({
    method: "POST",
    path: `${P}/:patientId/consents/:consentId/revoke`,
    params: ConsentParamsSchema,
    response: ConsentSchema,
  }),
  breakGlass: route({
    method: "POST",
    path: `${P}/:patientId/break-glass`,
    params: PatientIdParamsSchema,
    body: BreakGlassSchema,
    response: PatientDetailSchema,
  }),

  // ---- care relationships ----
  listCareRelationships: route({
    method: "GET",
    path: `${P}/:patientId/care-relationships`,
    params: PatientIdParamsSchema,
    response: CareRelationshipListSchema,
  }),
  assignProvider: route({
    method: "POST",
    path: `${P}/:patientId/care-relationships`,
    params: PatientIdParamsSchema,
    body: AssignProviderSchema,
    response: CareRelationshipSchema,
  }),
  endCareRelationship: route({
    method: "POST",
    path: `${P}/:patientId/care-relationships/:relationshipId/end`,
    params: CareRelationshipParamsSchema,
    response: CareRelationshipSchema,
  }),

  // ---- family ----
  listFamily: route({
    method: "GET",
    path: `${P}/:patientId/family`,
    params: PatientIdParamsSchema,
    response: FamilyListSchema,
  }),
  addFamilyMember: route({
    method: "POST",
    path: `${P}/:patientId/family`,
    params: PatientIdParamsSchema,
    body: AddFamilyMemberSchema,
    response: FamilyMemberSchema,
  }),
  endFamilyLink: route({
    method: "POST",
    path: `${P}/:patientId/family/:linkId/end`,
    params: FamilyLinkParamsSchema,
    response: OkResponseSchema,
  }),
  createFamilyInvitation: route({
    method: "POST",
    path: `${P}/:patientId/family-invitations`,
    params: PatientIdParamsSchema,
    body: FamilyInvitationCreateSchema,
    response: OkResponseSchema,
  }),
  listFamilyInvitations: route({
    method: "GET",
    path: `${P}/:patientId/family-invitations`,
    params: PatientIdParamsSchema,
    response: FamilyInvitationListSchema,
  }),
  respondFamilyInvitation: route({
    method: "POST",
    path: `${P}/:patientId/family-invitations/:invitationId/respond`,
    params: FamilyInvitationParamsSchema,
    body: RespondInvitationSchema,
    response: OkResponseSchema,
  }),
  cancelFamilyInvitation: route({
    method: "POST",
    path: `${P}/:patientId/family-invitations/:invitationId/cancel`,
    params: FamilyInvitationParamsSchema,
    response: OkResponseSchema,
  }),
  listRepresentatives: route({
    method: "GET",
    path: `${P}/:patientId/representatives`,
    params: PatientIdParamsSchema,
    response: RepresentativeListSchema,
  }),
  revokeRepresentative: route({
    method: "POST",
    path: `${P}/:patientId/representatives/:linkId/revoke`,
    params: FamilyLinkParamsSchema,
    response: OkResponseSchema,
  }),

  // ---- documents (upload is multipart, download is binary: both bypass JSON body parsing) ----
  listDocuments: route({
    method: "GET",
    path: `${P}/:patientId/documents`,
    params: PatientIdParamsSchema,
    response: PatientDocumentListSchema,
  }),
  uploadDocument: route({
    method: "POST",
    path: `${P}/:patientId/documents`,
    params: PatientIdParamsSchema,
    response: PatientDocumentSchema,
  }),
  downloadDocument: route({
    method: "GET",
    path: `${P}/:patientId/documents/:documentId/content`,
    params: DocumentParamsSchema,
    response: z.unknown(),
  }),
  removeDocument: route({
    method: "DELETE",
    path: `${P}/:patientId/documents/:documentId`,
    params: DocumentParamsSchema,
    query: RemoveDocumentQuerySchema,
    response: OkResponseSchema,
  }),
  updateDocument: route({
    method: "PATCH",
    path: `${P}/:patientId/documents/:documentId`,
    params: DocumentParamsSchema,
    body: UpdateDocumentSchema,
    response: PatientDocumentSchema,
  }),

  // ---- audit ----
  accessHistory: route({
    method: "GET",
    path: `${P}/:patientId/access-history`,
    params: PatientIdParamsSchema,
    query: AccessHistoryQuerySchema,
    response: AccessHistorySchema,
  }),

  // ---- platform administration ----
  platformPatients: route({
    method: "GET",
    path: `${API_PREFIX}/platform/patients`,
    query: PlatformPatientQuerySchema,
    response: PlatformPatientListSchema,
  }),
  platformSetPatientStatus: route({
    method: "PATCH",
    path: `${API_PREFIX}/platform/patients/:patientId/status`,
    params: PatientIdParamsSchema,
    body: PlatformPatientStatusSchema,
    response: OkResponseSchema,
  }),
  platformMergeRequests: route({
    method: "GET",
    path: `${API_PREFIX}/platform/merge-requests`,
    query: MergeRequestQuerySchema,
    response: MergeRequestListSchema,
  }),
  platformCreateMergeRequest: route({
    method: "POST",
    path: `${API_PREFIX}/platform/merge-requests`,
    body: MergeRequestCreateSchema,
    response: MergeRequestSchema,
  }),
  platformApproveMergeRequest: route({
    method: "POST",
    path: `${API_PREFIX}/platform/merge-requests/:requestId/approve`,
    params: MergeRequestParamsSchema,
    response: MergeRequestSchema,
  }),
  platformRejectMergeRequest: route({
    method: "POST",
    path: `${API_PREFIX}/platform/merge-requests/:requestId/reject`,
    params: MergeRequestParamsSchema,
    body: MergeRejectSchema,
    response: MergeRequestSchema,
  }),
  platformCancelMergeRequest: route({
    method: "POST",
    path: `${API_PREFIX}/platform/merge-requests/:requestId/cancel`,
    params: MergeRequestParamsSchema,
    response: MergeRequestSchema,
  }),
  platformMergeHistory: route({
    method: "GET",
    path: `${API_PREFIX}/platform/merge-history`,
    response: MergeHistoryListSchema,
  }),
  platformPatientAccessLogs: route({
    method: "GET",
    path: `${API_PREFIX}/platform/patient-access-logs`,
    query: PlatformAccessLogQuerySchema,
    response: PlatformAccessLogSchema,
  }),
} as const;

export type ApiRoutes = typeof apiRoutes;

/** Parsed (server-side) shapes. */
export type RouteBody<R extends RouteDefinition> = R extends { body: infer B extends z.ZodType }
  ? z.infer<B>
  : never;
export type RouteParams<R extends RouteDefinition> = R extends { params: infer P extends z.ZodType }
  ? z.infer<P>
  : never;
export type RouteQuery<R extends RouteDefinition> = R extends { query: infer Q extends z.ZodType }
  ? z.infer<Q>
  : never;
export type RouteResponse<R extends RouteDefinition> = z.infer<R["response"]>;

/** Raw (client-side) shapes: fields with defaults stay optional for the caller. */
export type RouteBodyInput<R extends RouteDefinition> = R extends {
  body: infer B extends z.ZodType;
}
  ? z.input<B>
  : never;
export type RouteParamsInput<R extends RouteDefinition> = R extends {
  params: infer P extends z.ZodType;
}
  ? z.input<P>
  : never;
export type RouteQueryInput<R extends RouteDefinition> = R extends {
  query: infer Q extends z.ZodType;
}
  ? z.input<Q>
  : never;

/** Replace `:name` segments with URL-encoded values. */
export function buildPath(path: string, params?: Record<string, string>): string {
  return path.replace(/:([A-Za-z0-9_]+)/g, (_, key: string) => {
    const value = params?.[key];
    if (value === undefined) throw new Error(`Missing path parameter "${key}" for ${path}`);
    return encodeURIComponent(value);
  });
}
