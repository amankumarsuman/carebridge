import {
  DOCUMENT_KINDS,
  MAX_DOCUMENT_BYTES,
  can,
  type DOCUMENT_MIME_TYPES,
  type UpdateDocumentSchema,
} from "@carebridge/contracts";
import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import type { AuthContext } from "../../context";
import { organizations, patientDocuments, users } from "../../db/schema";
import { AppError, forbidden } from "../../http/errors";
import { ScannerUnavailable, type MalwareScanner } from "../../infra/scanner";
import type { FileStorage } from "../../infra/storage";
import type { RequestMeta } from "../auth/auth.service";
import { canReadRecordFromOrigin } from "./access";
import { logPatientAccess } from "./audit";
import { requireAccess } from "./records";
import type { Db } from "./util";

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

type Row = typeof patientDocuments.$inferSelect;
type UpdateInput = z.infer<typeof UpdateDocumentSchema>;

export class DocumentService {
  constructor(
    private readonly db: Db,
    private readonly storage: FileStorage,
    private readonly scanner: MalwareScanner,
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

    // Scan before anything is stored. If a scanner is configured but unreachable, refuse: never store unscanned bytes by accident.
    let scanStatus: "clean" | "unscanned";
    try {
      const scan = await this.scanner.scan(file.data);
      if (scan.status === "infected") {
        await logPatientAccess(this.db, {
          patientId: patient.id,
          auth,
          action: "document.upload_rejected_malware",
          basis: access.basis,
          outcome: "denied",
          alert: true,
          meta,
          metadata: { signature: scan.signature },
        });
        throw new AppError("validation_failed", "The file was rejected by the virus scan", [
          { path: "file", message: "This file cannot be accepted" },
        ]);
      }
      scanStatus = scan.status === "clean" ? "clean" : "unscanned";
    } catch (error) {
      if (error instanceof ScannerUnavailable) {
        await logPatientAccess(this.db, {
          patientId: patient.id,
          auth,
          action: "document.upload_blocked_scanner",
          basis: access.basis,
          outcome: "denied",
          meta,
        });
      }
      throw error;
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
        scanStatus,
      })
      .returning({ id: patientDocuments.id });
    if (!row) throw new Error("Failed to save document");
    await logPatientAccess(this.db, {
      patientId: patient.id,
      auth,
      action: "document.upload",
      basis: access.basis,
      meta,
      metadata: { documentId: row.id, kind: parsed.kind, scan: scanStatus },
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

  /** Rename or re-categorize. Fails with 409 if someone changed the document since the caller loaded it. */
  async update(
    auth: AuthContext,
    meta: RequestMeta,
    patientId: string,
    documentId: string,
    input: UpdateInput,
  ) {
    const { patient, access } = await requireAccess(this.db, auth, patientId, meta, {
      action: "document.update",
      need: "clinical",
    });
    await this.db.transaction(async (tx) => {
      const [doc] = await tx
        .select()
        .from(patientDocuments)
        .where(
          and(
            eq(patientDocuments.id, documentId),
            eq(patientDocuments.patientId, patient.id),
            isNull(patientDocuments.removedAt),
          ),
        )
        .for("update");
      const readable =
        doc &&
        (await canReadRecordFromOrigin(
          tx,
          auth,
          access,
          patient.id,
          "documents",
          doc.originOrganizationId,
        ));
      if (!doc || !readable) throw new AppError("not_found", "Document not found");
      this.assertCanChange(access.level === "self", doc, auth);
      this.assertFresh(doc, input.expectedUpdatedAt);
      await tx
        .update(patientDocuments)
        .set({
          ...(input.title ? { title: input.title } : {}),
          ...(input.kind ? { kind: input.kind } : {}),
          updatedAt: new Date(),
          updatedBy: auth.userId,
        })
        .where(eq(patientDocuments.id, doc.id));
    });
    const [updated] = await this.visibleDocuments(auth, patient.id, access, [documentId]);
    if (!updated) throw new AppError("not_found", "Document not found");
    return updated;
  }

  async remove(
    auth: AuthContext,
    meta: RequestMeta,
    patientId: string,
    documentId: string,
    expectedUpdatedAt: string,
  ) {
    const { patient, access } = await requireAccess(this.db, auth, patientId, meta, {
      action: "document.remove",
      need: "clinical",
    });
    await this.db.transaction(async (tx) => {
      const [doc] = await tx
        .select()
        .from(patientDocuments)
        .where(
          and(
            eq(patientDocuments.id, documentId),
            eq(patientDocuments.patientId, patient.id),
            isNull(patientDocuments.removedAt),
          ),
        )
        .for("update");
      if (!doc) throw new AppError("not_found", "Document not found");
      this.assertCanChange(access.level === "self", doc, auth);
      this.assertFresh(doc, expectedUpdatedAt);
      // Soft removal: the stored bytes stay for legal retention.
      await tx
        .update(patientDocuments)
        .set({
          removedAt: new Date(),
          removedBy: auth.userId,
          updatedAt: new Date(),
          updatedBy: auth.userId,
        })
        .where(eq(patientDocuments.id, doc.id));
    });
    return { ok: true as const };
  }

  /** Authors can change their own uploads; the patient can change anything on their record. */
  private assertCanChange(isSelf: boolean, doc: Row, auth: AuthContext) {
    if (!isSelf && doc.uploadedByUserId !== auth.userId) throw forbidden();
  }

  private assertFresh(doc: Row, expectedUpdatedAt: string) {
    if (doc.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) {
      throw new AppError(
        "conflict",
        "This document was changed by someone else. Reload and try again.",
      );
    }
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
        updatedAt: r.doc.updatedAt.toISOString(),
        scanStatus: r.doc.scanStatus,
      });
    }
    return items;
  }
}
