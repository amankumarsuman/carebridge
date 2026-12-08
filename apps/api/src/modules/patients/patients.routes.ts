import { apiRoutes } from "@carebridge/contracts";
import type { FastifyInstance } from "fastify";
import { protectedRoute, publicRoute } from "../../http/routes";
import { meta, setRefreshCookie } from "../auth/auth.routes";

const LOOKUP_LIMIT = { max: 30, timeWindow: "1 minute" };

export function registerPatientRoutes(app: FastifyInstance): void {
  const { patients, consents, family, documents, platform } = app.deps.patientModule;
  const { config } = app.deps;
  const OTP_LIMIT = { max: config.OTP_RATE_LIMIT_MAX, timeWindow: "1 minute" };

  // ---- registration ----
  publicRoute(
    app,
    apiRoutes.requestSelfRegistrationOtp,
    ({ body }) => patients.requestSelfRegistrationOtp(body.mobile),
    {
      rateLimit: OTP_LIMIT,
    },
  );
  publicRoute(
    app,
    apiRoutes.selfRegisterPatient,
    async ({ request, reply, body }) => {
      const { session, refreshToken } = await patients.selfRegister(meta(request), body);
      setRefreshCookie(app, reply, "patient", refreshToken);
      return session;
    },
    { rateLimit: { max: config.OTP_RATE_LIMIT_MAX * 2, timeWindow: "1 minute" } },
  );
  protectedRoute(app, apiRoutes.requestStaffOtp, { rateLimit: OTP_LIMIT }, ({ auth, body }) =>
    patients.requestStaffOtp(auth, body.mobile),
  );
  protectedRoute(app, apiRoutes.checkDuplicates, {}, ({ auth, request, body }) =>
    patients.checkDuplicates(auth, meta(request), body),
  );
  protectedRoute(
    app,
    apiRoutes.lookupPatient,
    { rateLimit: LOOKUP_LIMIT },
    ({ auth, request, query }) => patients.lookup(auth, meta(request), query),
  );
  protectedRoute(app, apiRoutes.registerPatient, {}, ({ auth, request, body }) =>
    patients.registerByStaff(auth, meta(request), body),
  );

  // ---- reading and editing ----
  protectedRoute(app, apiRoutes.listPatients, {}, ({ auth, request, query }) =>
    patients.list(auth, meta(request), query),
  );
  protectedRoute(app, apiRoutes.myPatient, {}, ({ auth, request }) =>
    patients.mine(auth, meta(request)),
  );
  protectedRoute(app, apiRoutes.getPatient, {}, ({ auth, request, params }) =>
    patients.detailFor(auth, meta(request), params.patientId, "patient.view"),
  );
  protectedRoute(app, apiRoutes.updatePatient, {}, ({ auth, request, params, body }) =>
    patients.update(auth, meta(request), params.patientId, body),
  );
  protectedRoute(
    app,
    apiRoutes.requestLinkOtp,
    { rateLimit: OTP_LIMIT },
    ({ auth, request, params }) => patients.requestLinkOtp(auth, meta(request), params.patientId),
  );
  protectedRoute(app, apiRoutes.linkPatient, {}, ({ auth, request, params, body }) =>
    patients.link(auth, meta(request), params.patientId, body),
  );
  protectedRoute(app, apiRoutes.getClinicalProfile, {}, ({ auth, request, params }) =>
    patients.getClinicalProfile(auth, meta(request), params.patientId),
  );
  protectedRoute(app, apiRoutes.updateClinicalProfile, {}, ({ auth, request, params, body }) =>
    patients.updateClinicalProfile(auth, meta(request), params.patientId, body),
  );
  protectedRoute(app, apiRoutes.addIdentifier, {}, ({ auth, request, params, body }) =>
    patients.addIdentifier(auth, meta(request), params.patientId, body),
  );
  protectedRoute(app, apiRoutes.removeIdentifier, {}, ({ auth, request, params }) =>
    patients.removeIdentifier(auth, meta(request), params.patientId, params.identifierId),
  );
  protectedRoute(app, apiRoutes.breakGlass, {}, ({ auth, request, params, body }) =>
    patients.breakGlass(auth, meta(request), params.patientId, body),
  );

  // ---- care relationships, directories ----
  protectedRoute(app, apiRoutes.listCareRelationships, {}, ({ auth, request, params }) =>
    patients.listCareRelationships(auth, meta(request), params.patientId),
  );
  protectedRoute(app, apiRoutes.assignProvider, {}, ({ auth, request, params, body }) =>
    patients.assignProvider(auth, meta(request), params.patientId, body.providerUserId),
  );
  protectedRoute(app, apiRoutes.endCareRelationship, {}, ({ auth, request, params }) =>
    patients.endCareRelationship(auth, meta(request), params.patientId, params.relationshipId),
  );
  protectedRoute(app, apiRoutes.listOrganizationProviders, {}, ({ auth, params }) =>
    patients.listProviders(auth, params.organizationId),
  );
  protectedRoute(app, apiRoutes.directoryOrganizations, {}, ({ query }) =>
    patients.directory(query),
  );

  // ---- consent ----
  protectedRoute(app, apiRoutes.listConsents, {}, ({ auth, request, params }) =>
    consents.list(auth, meta(request), params.patientId),
  );
  protectedRoute(app, apiRoutes.grantConsent, {}, ({ auth, request, params, body }) =>
    consents.grant(auth, meta(request), params.patientId, body),
  );
  protectedRoute(app, apiRoutes.revokeConsent, {}, ({ auth, request, params }) =>
    consents.revoke(auth, meta(request), params.patientId, params.consentId),
  );

  // ---- family ----
  protectedRoute(app, apiRoutes.listFamily, {}, ({ auth, request, params }) =>
    family.list(auth, meta(request), params.patientId),
  );
  protectedRoute(app, apiRoutes.addFamilyMember, {}, ({ auth, request, params, body }) =>
    family.add(auth, meta(request), params.patientId, body),
  );
  protectedRoute(app, apiRoutes.endFamilyLink, {}, ({ auth, request, params }) =>
    family.end(auth, meta(request), params.patientId, params.linkId),
  );
  protectedRoute(app, apiRoutes.createFamilyInvitation, {}, ({ auth, request, params, body }) =>
    family.invite(auth, meta(request), params.patientId, body),
  );
  protectedRoute(app, apiRoutes.listFamilyInvitations, {}, ({ auth, request, params }) =>
    family.listInvitations(auth, meta(request), params.patientId),
  );
  protectedRoute(app, apiRoutes.respondFamilyInvitation, {}, ({ auth, request, params, body }) =>
    family.respond(auth, meta(request), params.patientId, params.invitationId, body.decision),
  );
  protectedRoute(app, apiRoutes.cancelFamilyInvitation, {}, ({ auth, request, params }) =>
    family.cancelInvitation(auth, meta(request), params.patientId, params.invitationId),
  );
  protectedRoute(app, apiRoutes.listRepresentatives, {}, ({ auth, request, params }) =>
    family.listRepresentatives(auth, meta(request), params.patientId),
  );
  protectedRoute(app, apiRoutes.revokeRepresentative, {}, ({ auth, request, params }) =>
    family.revokeRepresentative(auth, meta(request), params.patientId, params.linkId),
  );

  // ---- documents ----
  protectedRoute(app, apiRoutes.listDocuments, {}, ({ auth, request, params }) =>
    documents.list(auth, meta(request), params.patientId),
  );
  protectedRoute(app, apiRoutes.uploadDocument, {}, ({ auth, request, params }) =>
    documents.upload(auth, meta(request), params.patientId, request),
  );
  protectedRoute(app, apiRoutes.downloadDocument, {}, async ({ auth, request, reply, params }) => {
    const { doc, data } = await documents.download(
      auth,
      meta(request),
      params.patientId,
      params.documentId,
    );
    // Never render uploaded content inline: force a download and forbid type sniffing.
    const asciiName = doc.fileName.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "");
    await reply
      .header("content-type", doc.mimeType)
      .header(
        "content-disposition",
        `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(doc.fileName)}`,
      )
      .header("x-content-type-options", "nosniff")
      .header("cache-control", "no-store")
      .send(data);
    return reply;
  });
  protectedRoute(app, apiRoutes.removeDocument, {}, ({ auth, request, params, query }) =>
    documents.remove(
      auth,
      meta(request),
      params.patientId,
      params.documentId,
      query.expectedUpdatedAt,
    ),
  );
  protectedRoute(app, apiRoutes.updateDocument, {}, ({ auth, request, params, body }) =>
    documents.update(auth, meta(request), params.patientId, params.documentId, body),
  );

  // ---- audit and platform administration ----
  protectedRoute(app, apiRoutes.accessHistory, {}, ({ auth, request, params, query }) =>
    platform.accessHistory(auth, meta(request), params.patientId, query),
  );
  protectedRoute(app, apiRoutes.platformPatients, {}, ({ auth, query }) =>
    platform.listPatients(auth, query),
  );
  protectedRoute(app, apiRoutes.platformSetPatientStatus, {}, ({ auth, request, params, body }) =>
    platform.setStatus(auth, meta(request), params.patientId, body),
  );
  protectedRoute(app, apiRoutes.platformMergeRequests, {}, ({ auth, query }) =>
    platform.listRequests(auth, query),
  );
  protectedRoute(app, apiRoutes.platformCreateMergeRequest, {}, ({ auth, request, body }) =>
    platform.createRequest(auth, meta(request), body),
  );
  protectedRoute(app, apiRoutes.platformApproveMergeRequest, {}, ({ auth, request, params }) =>
    platform.approve(auth, meta(request), params.requestId),
  );
  protectedRoute(app, apiRoutes.platformRejectMergeRequest, {}, ({ auth, request, params, body }) =>
    platform.reject(auth, meta(request), params.requestId, body.note),
  );
  protectedRoute(app, apiRoutes.platformCancelMergeRequest, {}, ({ auth, request, params }) =>
    platform.cancel(auth, meta(request), params.requestId),
  );
  protectedRoute(app, apiRoutes.platformMergeHistory, {}, ({ auth }) => platform.history(auth));
  protectedRoute(app, apiRoutes.platformPatientAccessLogs, {}, ({ auth, query }) =>
    platform.accessLogs(auth, query),
  );
}
