import { PRIVACY_NOTICE_VERSION, can, type GrantConsentSchema } from "@carebridge/contracts";
import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { z } from "zod";
import type { AuthContext } from "../../context";
import { organizations, patientConsents, users } from "../../db/schema";
import { AppError, forbidden } from "../../http/errors";
import type { RequestMeta } from "../auth/auth.service";
import { recordConsent, requireAccess } from "./records";
import type { Db } from "./util";
type GrantInput = z.infer<typeof GrantConsentSchema>;

const DAY = 86_400_000;

// -----------------------------------------------------------------------------------------
// Consent
// -----------------------------------------------------------------------------------------

export class ConsentService {
  constructor(private readonly db: Db) {}

  async list(auth: AuthContext, meta: RequestMeta, patientId: string) {
    const { patient } = await requireAccess(this.db, auth, patientId, meta, {
      action: "consent.list",
      need: "consents",
      log: false,
    });
    const grantee = alias(organizations, "grantee_org");
    const source = alias(organizations, "source_org");
    const rows = await this.db
      .select({
        consent: patientConsents,
        granteeName: grantee.name,
        sourceName: source.name,
        grantedByName: users.fullName,
      })
      .from(patientConsents)
      .leftJoin(grantee, eq(grantee.id, patientConsents.granteeOrganizationId))
      .leftJoin(source, eq(source.id, patientConsents.sourceOrganizationId))
      .leftJoin(users, eq(users.id, patientConsents.grantedByUserId))
      .where(eq(patientConsents.patientId, patient.id))
      .orderBy(desc(patientConsents.grantedAt));
    return {
      items: rows.map((r) => this.map(r.consent, r.granteeName, r.sourceName, r.grantedByName)),
    };
  }

  async grant(auth: AuthContext, meta: RequestMeta, patientId: string, input: GrantInput) {
    const { patient, access } = await requireAccess(this.db, auth, patientId, meta, {
      action: "consent.grant",
      need: "consents",
    });
    if (!can(auth.subject, "own_consent:manage", auth.activeOrganizationId)) throw forbidden();

    const orgIds = [
      input.granteeOrganizationId,
      ...(input.sourceOrganizationId ? [input.sourceOrganizationId] : []),
    ];
    const found = await this.db
      .select({ id: organizations.id, type: organizations.type, status: organizations.status })
      .from(organizations)
      .where(inArray(organizations.id, orgIds));
    const grantee = found.find((o) => o.id === input.granteeOrganizationId);
    if (!grantee || grantee.status !== "active" || grantee.type === "platform") {
      throw new AppError("validation_failed", "Choose a clinic, laboratory or pharmacy", [
        { path: "granteeOrganizationId", message: "Organization not found" },
      ]);
    }
    if (input.sourceOrganizationId && !found.some((o) => o.id === input.sourceOrganizationId)) {
      throw new AppError("validation_failed", "Source organization not found", [
        { path: "sourceOrganizationId", message: "Organization not found" },
      ]);
    }

    const now = Date.now();
    const expiresAt = input.expiresAt ? new Date(input.expiresAt) : new Date(now + 365 * DAY);
    if (expiresAt.getTime() <= now || expiresAt.getTime() > now + 730 * DAY) {
      throw new AppError(
        "validation_failed",
        "Consent must expire in the future, within 24 months",
        [{ path: "expiresAt", message: "Choose a date within the next 24 months" }],
      );
    }
    const id = await recordConsent(this.db, {
      patientId: patient.id,
      purpose: "data_sharing",
      granteeOrganizationId: input.granteeOrganizationId,
      scope: [...new Set(input.scope)],
      sourceOrganizationId: input.sourceOrganizationId ?? null,
      noticeVersion: PRIVACY_NOTICE_VERSION,
      method: access.basis === "self" ? "self" : "representative",
      grantedByUserId: auth.userId,
      expiresAt,
    });
    return this.one(patient.id, id);
  }

  async revoke(auth: AuthContext, meta: RequestMeta, patientId: string, consentId: string) {
    const { patient } = await requireAccess(this.db, auth, patientId, meta, {
      action: "consent.revoke",
      need: "consents",
    });
    const rows = await this.db
      .update(patientConsents)
      .set({ revokedAt: new Date(), revokedByUserId: auth.userId })
      .where(
        and(
          eq(patientConsents.id, consentId),
          eq(patientConsents.patientId, patient.id),
          isNull(patientConsents.revokedAt),
          // The privacy notice acknowledgement is a record of what was accepted, not a sharing grant.
          or(
            eq(patientConsents.purpose, "data_sharing"),
            eq(patientConsents.purpose, "break_glass"),
            eq(patientConsents.purpose, "abha_linking"),
          ),
        ),
      )
      .returning({ id: patientConsents.id });
    if (!rows.length) throw new AppError("not_found", "Consent not found or already revoked");
    return this.one(patient.id, consentId);
  }

  private async one(patientId: string, consentId: string) {
    const grantee = alias(organizations, "grantee_org");
    const source = alias(organizations, "source_org");
    const [r] = await this.db
      .select({
        consent: patientConsents,
        granteeName: grantee.name,
        sourceName: source.name,
        grantedByName: users.fullName,
      })
      .from(patientConsents)
      .leftJoin(grantee, eq(grantee.id, patientConsents.granteeOrganizationId))
      .leftJoin(source, eq(source.id, patientConsents.sourceOrganizationId))
      .leftJoin(users, eq(users.id, patientConsents.grantedByUserId))
      .where(and(eq(patientConsents.id, consentId), eq(patientConsents.patientId, patientId)));
    if (!r) throw new AppError("not_found", "Consent not found");
    return this.map(r.consent, r.granteeName, r.sourceName, r.grantedByName);
  }

  private map(
    c: typeof patientConsents.$inferSelect,
    granteeName: string | null,
    sourceName: string | null,
    grantedByName: string | null,
  ) {
    const now = Date.now();
    const status = c.revokedAt
      ? ("revoked" as const)
      : c.expiresAt && c.expiresAt.getTime() <= now
        ? ("expired" as const)
        : ("active" as const);
    return {
      id: c.id,
      purpose: c.purpose,
      granteeOrganizationId: c.granteeOrganizationId,
      granteeOrganizationName: granteeName,
      scope: c.scope,
      sourceOrganizationId: c.sourceOrganizationId,
      sourceOrganizationName: sourceName,
      grantedAt: c.grantedAt.toISOString(),
      expiresAt: c.expiresAt?.toISOString() ?? null,
      revokedAt: c.revokedAt?.toISOString() ?? null,
      status,
      noticeVersion: c.noticeVersion,
      justification: c.justification,
      grantedByName,
    };
  }
}
