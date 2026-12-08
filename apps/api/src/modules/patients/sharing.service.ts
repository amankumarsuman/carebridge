import {
  DOCUMENT_KINDS,
  MAX_DOCUMENT_BYTES,
  PRIVACY_NOTICE_VERSION,
  can,
  type AddFamilyMemberSchema,
  type DOCUMENT_MIME_TYPES,
  type GrantConsentSchema,
} from "@carebridge/contracts";
import { createHash, randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import type { AuthContext } from "../../context";
import {
  organizations,
  patientConsents,
  patientDocuments,
  patientFamilyMembers,
  patients,
  users,
} from "../../db/schema";
import { AppError, forbidden } from "../../http/errors";
import type { FileStorage } from "../../infra/storage";
import type { RequestMeta } from "../auth/auth.service";
import { canReadRecordFromOrigin } from "./access";
import { logPatientAccess } from "./audit";
import { createPatientRecord, recordConsent, requireAccess } from "./records";
import { computeAge, type Db } from "./util";

type GrantInput = z.infer<typeof GrantConsentSchema>;
type AddFamilyInput = z.infer<typeof AddFamilyMemberSchema>;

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

// -----------------------------------------------------------------------------------------
// Family members
// -----------------------------------------------------------------------------------------

export class FamilyService {
  constructor(private readonly db: Db) {}

  async list(auth: AuthContext, meta: RequestMeta, patientId: string) {
    const { patient } = await requireAccess(this.db, auth, patientId, meta, {
      action: "family.list",
      need: "family",
      log: false,
    });
    const rows = await this.db
      .select({ link: patientFamilyMembers, member: patients })
      .from(patientFamilyMembers)
      .innerJoin(patients, eq(patients.id, patientFamilyMembers.memberPatientId))
      .where(
        and(
          eq(patientFamilyMembers.ownerPatientId, patient.id),
          isNull(patientFamilyMembers.endedAt),
        ),
      )
      .orderBy(asc(patients.fullName));
    return {
      items: rows.map(({ link, member }) => ({
        linkId: link.id,
        patientId: member.id,
        patientCode: member.patientCode,
        fullName: member.fullName,
        age: computeAge(member.dateOfBirth),
        relationship: link.relationship,
        representation: link.representation,
        startedAt: link.startedAt.toISOString(),
      })),
    };
  }

  async add(auth: AuthContext, meta: RequestMeta, ownerPatientId: string, input: AddFamilyInput) {
    const { patient: owner } = await requireAccess(this.db, auth, ownerPatientId, meta, {
      action: "family.add",
      need: "family",
      log: false,
    });
    const age = computeAge(input.member.dateOfBirth);
    if (
      age >= 18 &&
      (input.representation === "guardian" || input.authorizationAttested !== true)
    ) {
      // Adults decide for themselves. Managing one needs the manager to state their authority (recorded).
      throw new AppError(
        "validation_failed",
        "Adults can only be managed as an authorized representative",
        [
          {
            path: "representation",
            message:
              "Use authorized representative and confirm you are authorized to act for this person",
          },
        ],
      );
    }

    const now = new Date();
    const result = await this.db.transaction(async (tx) => {
      const record = await createPatientRecord(
        tx,
        { ...input.member },
        { createdBy: auth.userId, now },
      );
      await recordConsent(tx, {
        patientId: record.id,
        purpose: "privacy_notice",
        noticeVersion: PRIVACY_NOTICE_VERSION,
        method: "representative",
        grantedByUserId: auth.userId,
      });
      const [link] = await tx
        .insert(patientFamilyMembers)
        .values({
          ownerPatientId: owner.id,
          memberPatientId: record.id,
          relationship: input.relationship,
          representation: input.representation,
          authorizationAttestedAt: input.authorizationAttested ? now : null,
          createdBy: auth.userId,
        })
        .returning();
      if (!link) throw new Error("Failed to link family member");
      return { record, link };
    });

    await logPatientAccess(this.db, {
      patientId: owner.id,
      auth,
      action: "family.add",
      basis: "self",
      meta,
      metadata: { memberPatientId: result.record.id },
    });
    await logPatientAccess(this.db, {
      patientId: result.record.id,
      auth,
      action: "patient.created_as_family_member",
      basis: "self",
      meta,
    });
    return {
      linkId: result.link.id,
      patientId: result.record.id,
      patientCode: result.record.patientCode,
      fullName: `${input.member.firstName} ${input.member.lastName}`.trim(),
      age,
      relationship: result.link.relationship,
      representation: result.link.representation,
      startedAt: result.link.startedAt.toISOString(),
    };
  }

  async end(auth: AuthContext, meta: RequestMeta, ownerPatientId: string, linkId: string) {
    const { patient: owner } = await requireAccess(this.db, auth, ownerPatientId, meta, {
      action: "family.end",
      need: "family",
    });
    const rows = await this.db
      .update(patientFamilyMembers)
      .set({ endedAt: new Date() })
      .where(
        and(
          eq(patientFamilyMembers.id, linkId),
          eq(patientFamilyMembers.ownerPatientId, owner.id),
          isNull(patientFamilyMembers.endedAt),
        ),
      )
      .returning({ id: patientFamilyMembers.id });
    if (!rows.length) throw new AppError("not_found", "Family link not found");
    // The member's record is kept. Only the manager's access ends.
    return { ok: true as const };
  }
}

// -----------------------------------------------------------------------------------------
// Documents
// -----------------------------------------------------------------------------------------

const UploadFieldsSchema = z.object({
  kind: z.enum(DOCUMENT_KINDS),
  title: z.string().trim().min(1).max(120),
});

/** Checks the first bytes against the declared type so a renamed executable is not stored as a PDF. */
export function sniffMime(buffer: Buffer): (typeof DOCUMENT_MIME_TYPES)[number] | null {
  if (buffer.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return "image/png";
  if (buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "image/jpeg";
  if (
    buffer.subarray(0, 4).toString("latin1") === "RIFF" &&
    buffer.subarray(8, 12).toString("latin1") === "WEBP"
  )
    return "image/webp";
  return null;
}

/** Strips path separators, quotes and control characters from a client-supplied file name. */
const safeFileName = (name: string) =>
  [...name]
    .filter((ch) => ch.charCodeAt(0) >= 32 && ch !== '"')
    .join("")
    .replace(/[/\\]/g, "_")
    .trim()
    .slice(0, 120) || "document";
export class DocumentService {
  constructor(
    private readonly db: Db,
    private readonly storage: FileStorage,
  ) {}

  async upload(auth: AuthContext, meta: RequestMeta, patientId: string, request: FastifyRequest) {
    const { patient, access } = await requireAccess(this.db, auth, patientId, meta, {
      action: "document.upload",
      log: false,
    });
    const allowed =
      access.level === "self"
        ? can(auth.subject, "own_document:write", auth.activeOrganizationId)
        : access.canWriteClinical;
    if (!allowed) throw forbidden();

    const fields: Record<string, string> = {};
    let file: { data: Buffer; name: string; mime: string } | undefined;
    for await (const part of request.parts({
      limits: { fileSize: MAX_DOCUMENT_BYTES, files: 1, fields: 10 },
    })) {
      if (part.type === "file") {
        file = { data: await part.toBuffer(), name: part.filename, mime: part.mimetype };
      } else if (typeof part.value === "string") {
        fields[part.fieldname] = part.value;
      }
    }
    if (!file || file.data.length === 0) {
      throw new AppError("validation_failed", "A file is required", [
        { path: "file", message: "Choose a file to upload" },
      ]);
    }
    const parsed = UploadFieldsSchema.parse(fields);
    const sniffed = sniffMime(file.data);
    if (!sniffed || sniffed !== file.mime) {
      throw new AppError("validation_failed", "Unsupported or mismatched file type", [
        { path: "file", message: "Upload a PDF, JPEG, PNG or WebP file" },
      ]);
    }
    if (parsed.kind === "profile_photo" && !sniffed.startsWith("image/")) {
      throw new AppError("validation_failed", "A profile photograph must be an image", [
        { path: "file", message: "Choose an image" },
      ]);
    }

    const storageKey = `${patient.id}/${randomUUID()}`;
    await this.storage.put(storageKey, file.data);
    const [row] = await this.db
      .insert(patientDocuments)
      .values({
        patientId: patient.id,
        originOrganizationId: access.level === "self" ? null : auth.activeOrganizationId,
        uploadedByUserId: auth.userId,
        kind: parsed.kind,
        title: parsed.title,
        fileName: safeFileName(file.name),
        mimeType: sniffed,
        sizeBytes: file.data.length,
        storageKey,
        sha256: createHash("sha256").update(file.data).digest("hex"),
      })
      .returning({ id: patientDocuments.id });
    if (!row) throw new Error("Failed to save document");
    await logPatientAccess(this.db, {
      patientId: patient.id,
      auth,
      action: "document.upload",
      basis: access.basis,
      meta,
      metadata: { documentId: row.id, kind: parsed.kind },
    });
    const [saved] = await this.visibleDocuments(auth, patient.id, access, [row.id]);
    if (!saved) throw new Error("Saved document is not visible");
    return saved;
  }

  async list(auth: AuthContext, meta: RequestMeta, patientId: string) {
    const { patient, access } = await requireAccess(this.db, auth, patientId, meta, {
      action: "document.list",
      need: "clinical",
    });
    return { items: await this.visibleDocuments(auth, patient.id, access) };
  }

  async download(auth: AuthContext, meta: RequestMeta, patientId: string, documentId: string) {
    const { patient, access } = await requireAccess(this.db, auth, patientId, meta, {
      action: "document.download",
      need: "clinical",
      log: false,
    });
    const [doc] = await this.db
      .select()
      .from(patientDocuments)
      .where(
        and(
          eq(patientDocuments.id, documentId),
          eq(patientDocuments.patientId, patient.id),
          isNull(patientDocuments.removedAt),
        ),
      );
    const readable =
      doc &&
      (await canReadRecordFromOrigin(
        this.db,
        auth,
        access,
        patient.id,
        "documents",
        doc.originOrganizationId,
      ));
    if (!doc || !readable) {
      await logPatientAccess(this.db, {
        patientId: patient.id,
        auth,
        action: "document.download",
        basis: access.basis,
        outcome: "denied",
        meta,
        metadata: { documentId },
      });
      throw new AppError("not_found", "Document not found");
    }
    await logPatientAccess(this.db, {
      patientId: patient.id,
      auth,
      action: "document.download",
      basis: access.basis,
      meta,
      metadata: { documentId },
    });
    return { doc, data: await this.storage.get(doc.storageKey) };
  }

  async remove(auth: AuthContext, meta: RequestMeta, patientId: string, documentId: string) {
    const { patient, access } = await requireAccess(this.db, auth, patientId, meta, {
      action: "document.remove",
      need: "clinical",
    });
    const [doc] = await this.db
      .select()
      .from(patientDocuments)
      .where(
        and(
          eq(patientDocuments.id, documentId),
          eq(patientDocuments.patientId, patient.id),
          isNull(patientDocuments.removedAt),
        ),
      );
    if (!doc) throw new AppError("not_found", "Document not found");
    // Authors can withdraw their own uploads; the patient can withdraw anything on their record.
    if (access.level !== "self" && doc.uploadedByUserId !== auth.userId) throw forbidden();
    // Soft removal: the stored bytes stay for legal retention.
    await this.db
      .update(patientDocuments)
      .set({ removedAt: new Date(), removedBy: auth.userId })
      .where(eq(patientDocuments.id, doc.id));
    return { ok: true as const };
  }

  private async visibleDocuments(
    auth: AuthContext,
    patientId: string,
    access: Parameters<typeof canReadRecordFromOrigin>[2],
    onlyIds?: string[],
  ) {
    const origin = alias(organizations, "origin_org");
    const rows = await this.db
      .select({ doc: patientDocuments, originName: origin.name, uploaderName: users.fullName })
      .from(patientDocuments)
      .leftJoin(origin, eq(origin.id, patientDocuments.originOrganizationId))
      .innerJoin(users, eq(users.id, patientDocuments.uploadedByUserId))
      .where(
        and(
          eq(patientDocuments.patientId, patientId),
          isNull(patientDocuments.removedAt),
          onlyIds ? inArray(patientDocuments.id, onlyIds) : undefined,
        ),
      )
      .orderBy(desc(patientDocuments.createdAt));

    const items = [];
    for (const r of rows) {
      if (
        !(await canReadRecordFromOrigin(
          this.db,
          auth,
          access,
          patientId,
          "documents",
          r.doc.originOrganizationId,
        ))
      )
        continue;
      items.push({
        id: r.doc.id,
        kind: r.doc.kind,
        title: r.doc.title,
        fileName: r.doc.fileName,
        mimeType: r.doc.mimeType,
        sizeBytes: r.doc.sizeBytes,
        originOrganizationId: r.doc.originOrganizationId,
        originOrganizationName: r.originName,
        uploadedByName: r.uploaderName,
        uploadedAt: r.doc.createdAt.toISOString(),
      });
    }
    return items;
  }
}
