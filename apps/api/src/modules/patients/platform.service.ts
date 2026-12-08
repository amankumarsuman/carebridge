import type {
  MergePatientsSchema,
  PlatformAccessLogQuerySchema,
  PlatformPatientQuerySchema,
} from "@carebridge/contracts";
import { and, count, desc, eq, ilike, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { z } from "zod";
import type { AuthContext } from "../../context";
import {
  organizations,
  patientAccessLogs,
  patientCareRelationships,
  patientClinicalProfiles,
  patientConsents,
  patientContacts,
  patientDocuments,
  patientFamilyMembers,
  patientIdentifiers,
  patientMergeHistory,
  patientOrganizations,
  patients,
  users,
} from "../../db/schema";
import { AppError } from "../../http/errors";
import { requirePermission } from "../../http/routes";
import type { RequestMeta } from "../auth/auth.service";
import { logPatientAccess } from "./audit";
import { requireAccess } from "./records";
import { escapeLike, type Db } from "./util";

type MergeInput = z.infer<typeof MergePatientsSchema>;
type PlatformQuery = z.infer<typeof PlatformPatientQuerySchema>;
type LogQuery = z.infer<typeof PlatformAccessLogQuerySchema>;

const logEntry = (r: {
  id: string;
  occurredAt: Date;
  actorName: string | null;
  actorRole: (typeof patientAccessLogs.$inferSelect)["actorRole"];
  organizationName: string | null;
  action: string;
  basis: (typeof patientAccessLogs.$inferSelect)["basis"];
  outcome: "allowed" | "denied";
  alert: boolean;
}) => ({
  id: r.id,
  occurredAt: r.occurredAt.toISOString(),
  actorName: r.actorName,
  actorRole: r.actorRole,
  organizationName: r.organizationName,
  action: r.action,
  basis: r.basis,
  outcome: r.outcome,
  alert: r.alert,
});

export class PlatformPatientService {
  constructor(private readonly db: Db) {}

  /** What the patient (or their representative) sees: every access to the record, including merged-in records. */
  async accessHistory(
    auth: AuthContext,
    meta: RequestMeta,
    patientId: string,
    query: { page: number; pageSize: number },
  ) {
    const { patient } = await requireAccess(this.db, auth, patientId, meta, {
      action: "access_history.view",
      need: "consents",
      log: false,
    });
    const merged = await this.db
      .select({ id: patientMergeHistory.mergedPatientId })
      .from(patientMergeHistory)
      .where(eq(patientMergeHistory.survivorPatientId, patient.id));
    const ids = [patient.id, ...merged.map((m) => m.id)];
    return this.pagedLogs(and(inArray(patientAccessLogs.patientId, ids)), query);
  }

  async listPatients(auth: AuthContext, query: PlatformQuery) {
    requirePermission(auth, "platform:patients:manage", auth.activeOrganizationId);
    const where = and(
      query.status ? eq(patients.status, query.status) : undefined,
      query.q
        ? or(
            ilike(patients.patientCode, `${escapeLike(query.q)}%`),
            ilike(patients.fullName, `%${escapeLike(query.q)}%`),
          )
        : undefined,
    );
    const [rows, [total]] = await Promise.all([
      this.db
        .select({
          id: patients.id,
          patientCode: patients.patientCode,
          fullName: patients.fullName,
          dateOfBirth: patients.dateOfBirth,
          status: patients.status,
          mergedInto: patients.mergedIntoPatientId,
          userId: patients.userId,
          createdAt: patients.createdAt,
          organizationCount: sql<number>`(select count(*)::int from ${patientOrganizations} po where po.patient_id = ${patients.id})`,
        })
        .from(patients)
        .where(where)
        .orderBy(desc(patients.createdAt))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ n: count() }).from(patients).where(where),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        patientCode: r.patientCode,
        fullName: r.fullName,
        birthYear: Number(r.dateOfBirth.slice(0, 4)),
        status: r.status,
        mergedIntoPatientId: r.mergedInto,
        organizationCount: r.organizationCount,
        hasAccount: r.userId !== null,
        createdAt: r.createdAt.toISOString(),
      })),
      page: query.page,
      pageSize: query.pageSize,
      total: total?.n ?? 0,
    };
  }

  async setStatus(
    auth: AuthContext,
    meta: RequestMeta,
    patientId: string,
    input: { status: "active" | "inactive"; reason: string },
  ) {
    requirePermission(auth, "platform:patients:manage", auth.activeOrganizationId);
    const rows = await this.db
      .update(patients)
      .set({ status: input.status, updatedBy: auth.userId })
      .where(and(eq(patients.id, patientId), ne(patients.status, "merged")))
      .returning({ id: patients.id });
    if (!rows.length) throw new AppError("not_found", "Patient not found");
    await logPatientAccess(this.db, {
      patientId,
      auth,
      action: "patient.status_change",
      basis: "admin",
      meta,
      metadata: { to: input.status, reason: input.reason },
    });
    return { ok: true as const };
  }

  async accessLogs(auth: AuthContext, query: LogQuery) {
    requirePermission(auth, "platform:audit:read", auth.activeOrganizationId);
    return this.pagedLogs(
      and(
        query.patientId ? eq(patientAccessLogs.patientId, query.patientId) : undefined,
        query.alertsOnly === "true" ? eq(patientAccessLogs.alert, true) : undefined,
      ),
      query,
    );
  }

  private async pagedLogs(
    where: ReturnType<typeof and>,
    query: { page: number; pageSize: number },
  ) {
    const org = alias(organizations, "actor_org");
    const [rows, [total]] = await Promise.all([
      this.db
        .select({
          id: patientAccessLogs.id,
          occurredAt: patientAccessLogs.occurredAt,
          actorName: users.fullName,
          actorRole: patientAccessLogs.actorRole,
          organizationName: org.name,
          action: patientAccessLogs.action,
          basis: patientAccessLogs.basis,
          outcome: patientAccessLogs.outcome,
          alert: patientAccessLogs.alert,
          patientId: patientAccessLogs.patientId,
          patientCode: patients.patientCode,
        })
        .from(patientAccessLogs)
        .innerJoin(patients, eq(patients.id, patientAccessLogs.patientId))
        .leftJoin(users, eq(users.id, patientAccessLogs.actorUserId))
        .leftJoin(org, eq(org.id, patientAccessLogs.actorOrganizationId))
        .where(where)
        .orderBy(desc(patientAccessLogs.occurredAt), desc(patientAccessLogs.id))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ n: count() }).from(patientAccessLogs).where(where),
    ]);
    return {
      items: rows.map((r) => ({
        ...logEntry(r),
        patientId: r.patientId,
        patientCode: r.patientCode,
      })),
      page: query.page,
      pageSize: query.pageSize,
      total: total?.n ?? 0,
    };
  }

  /**
   * Controlled merge: one transaction, mandatory reason, snapshot of the duplicate, nothing deleted.
   * The duplicate keeps its ID and resolves to the survivor. There is no automatic merging anywhere.
   */
  async merge(auth: AuthContext, meta: RequestMeta, input: MergeInput) {
    requirePermission(auth, "platform:patients:merge", auth.activeOrganizationId);
    if (input.survivorPatientId === input.duplicatePatientId) {
      throw new AppError("validation_failed", "Choose two different patients", [
        { path: "duplicatePatientId", message: "Must differ from the surviving record" },
      ]);
    }

    const moved: Record<string, number> = {};
    await this.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(patients)
        .where(inArray(patients.id, [input.survivorPatientId, input.duplicatePatientId]))
        .for("update");
      const survivor = rows.find((r) => r.id === input.survivorPatientId);
      const dup = rows.find((r) => r.id === input.duplicatePatientId);
      if (!survivor || !dup) throw new AppError("not_found", "Patient not found");
      if (survivor.status === "merged" || dup.status === "merged") {
        throw new AppError("conflict", "A merged record cannot be merged again");
      }
      if (survivor.userId && dup.userId) {
        throw new AppError(
          "conflict",
          "Both records have their own sign-in account. Resolve the accounts first.",
        );
      }

      const contacts = await tx
        .select()
        .from(patientContacts)
        .where(eq(patientContacts.patientId, dup.id));
      const identifiers = await tx
        .select()
        .from(patientIdentifiers)
        .where(and(eq(patientIdentifiers.patientId, dup.id), isNull(patientIdentifiers.removedAt)));
      const dupLinks = await tx
        .select()
        .from(patientOrganizations)
        .where(eq(patientOrganizations.patientId, dup.id));
      const survivorLinks = await tx
        .select()
        .from(patientOrganizations)
        .where(eq(patientOrganizations.patientId, survivor.id));

      // Organization links: move unless the survivor already has one for that organization.
      let linkMoves = 0;
      for (const link of dupLinks) {
        const same = survivorLinks.find((l) => l.organizationId === link.organizationId);
        if (same) {
          // Keep the survivor's MRN; remember the other one so old paperwork still resolves.
          const [org] = await tx
            .select({ name: organizations.name })
            .from(organizations)
            .where(eq(organizations.id, link.organizationId));
          await tx
            .insert(patientIdentifiers)
            .values({
              patientId: survivor.id,
              type: "previous_record",
              issuer: (org?.name ?? "").toUpperCase(),
              value: link.mrn,
              valueNormalized: link.mrn.toUpperCase().replace(/[\s-]/g, ""),
              createdBy: auth.userId,
            })
            .onConflictDoNothing();
        } else {
          await tx
            .update(patientOrganizations)
            .set({ patientId: survivor.id, linkMethod: "merge", updatedBy: auth.userId })
            .where(eq(patientOrganizations.id, link.id));
          linkMoves++;
        }
      }
      moved["organizations"] = linkMoves;

      // Identifiers: move those the survivor does not already hold.
      let idMoves = 0;
      for (const id of identifiers) {
        const [clash] = await tx
          .select({ id: patientIdentifiers.id })
          .from(patientIdentifiers)
          .where(
            and(
              eq(patientIdentifiers.patientId, survivor.id),
              eq(patientIdentifiers.type, id.type),
              eq(patientIdentifiers.issuer, id.issuer),
              eq(patientIdentifiers.valueNormalized, id.valueNormalized),
              isNull(patientIdentifiers.removedAt),
            ),
          );
        if (clash) continue;
        await tx
          .update(patientIdentifiers)
          .set({ patientId: survivor.id })
          .where(eq(patientIdentifiers.id, id.id));
        idMoves++;
      }
      moved["identifiers"] = idMoves;

      // Care relationships: move unless the same provider already has an active one with the survivor.
      const dupRels = await tx
        .select()
        .from(patientCareRelationships)
        .where(
          and(
            eq(patientCareRelationships.patientId, dup.id),
            isNull(patientCareRelationships.endedAt),
          ),
        );
      let relMoves = 0;
      for (const rel of dupRels) {
        const [clash] = await tx
          .select({ id: patientCareRelationships.id })
          .from(patientCareRelationships)
          .where(
            and(
              eq(patientCareRelationships.patientId, survivor.id),
              eq(patientCareRelationships.organizationId, rel.organizationId),
              eq(patientCareRelationships.providerUserId, rel.providerUserId),
              isNull(patientCareRelationships.endedAt),
            ),
          );
        if (clash) {
          await tx
            .update(patientCareRelationships)
            .set({ endedAt: new Date() })
            .where(eq(patientCareRelationships.id, rel.id));
        } else {
          await tx
            .update(patientCareRelationships)
            .set({ patientId: survivor.id })
            .where(eq(patientCareRelationships.id, rel.id));
          relMoves++;
        }
      }
      moved["careRelationships"] = relMoves;

      moved["consents"] = (
        await tx
          .update(patientConsents)
          .set({ patientId: survivor.id })
          .where(eq(patientConsents.patientId, dup.id))
          .returning({ id: patientConsents.id })
      ).length;
      moved["documents"] = (
        await tx
          .update(patientDocuments)
          .set({ patientId: survivor.id })
          .where(eq(patientDocuments.patientId, dup.id))
          .returning({ id: patientDocuments.id })
      ).length;

      // Family links: re-point, and end any link that would make a person manage themselves.
      let familyMoves = 0;
      for (const side of ["ownerPatientId", "memberPatientId"] as const) {
        const links = await tx
          .select()
          .from(patientFamilyMembers)
          .where(and(eq(patientFamilyMembers[side], dup.id), isNull(patientFamilyMembers.endedAt)));
        for (const link of links) {
          const other = side === "ownerPatientId" ? link.memberPatientId : link.ownerPatientId;
          if (other === survivor.id) {
            await tx
              .update(patientFamilyMembers)
              .set({ endedAt: new Date() })
              .where(eq(patientFamilyMembers.id, link.id));
            continue;
          }
          const [clash] = await tx
            .select({ id: patientFamilyMembers.id })
            .from(patientFamilyMembers)
            .where(
              and(
                eq(
                  patientFamilyMembers.ownerPatientId,
                  side === "ownerPatientId" ? survivor.id : other,
                ),
                eq(
                  patientFamilyMembers.memberPatientId,
                  side === "ownerPatientId" ? other : survivor.id,
                ),
                isNull(patientFamilyMembers.endedAt),
              ),
            );
          if (clash) {
            await tx
              .update(patientFamilyMembers)
              .set({ endedAt: new Date() })
              .where(eq(patientFamilyMembers.id, link.id));
          } else {
            await tx
              .update(patientFamilyMembers)
              .set({ [side]: survivor.id })
              .where(eq(patientFamilyMembers.id, link.id));
            familyMoves++;
          }
        }
      }
      moved["familyLinks"] = familyMoves;

      const [survivorProfile] = await tx
        .select({ id: patientClinicalProfiles.patientId })
        .from(patientClinicalProfiles)
        .where(eq(patientClinicalProfiles.patientId, survivor.id));
      moved["clinicalProfile"] = 0;
      if (!survivorProfile) {
        moved["clinicalProfile"] = (
          await tx
            .update(patientClinicalProfiles)
            .set({ patientId: survivor.id })
            .where(eq(patientClinicalProfiles.patientId, dup.id))
            .returning({ id: patientClinicalProfiles.patientId })
        ).length;
      }

      // Move the sign-in account to the survivor if only the duplicate had one (unique column: clear first).
      let userId = survivor.userId;
      if (!survivor.userId && dup.userId) {
        userId = dup.userId;
        await tx.update(patients).set({ userId: null }).where(eq(patients.id, dup.id));
        await tx
          .update(patients)
          .set({ userId, updatedBy: auth.userId })
          .where(eq(patients.id, survivor.id));
        moved["account"] = 1;
      }

      await tx
        .update(patients)
        .set({ status: "merged", mergedIntoPatientId: survivor.id, updatedBy: auth.userId })
        .where(eq(patients.id, dup.id));
      await tx.insert(patientMergeHistory).values({
        survivorPatientId: survivor.id,
        mergedPatientId: dup.id,
        mergedByUserId: auth.userId,
        reason: input.reason,
        moved,
        snapshot: {
          patientCode: dup.patientCode,
          fullName: dup.fullName,
          dateOfBirth: dup.dateOfBirth,
          gender: dup.gender,
          contacts: contacts.map((c) => ({
            kind: c.kind,
            value: c.value,
            verified: Boolean(c.verifiedAt),
          })),
          identifiers: identifiers.map((i) => ({
            type: i.type,
            issuer: i.issuer,
            value: i.valueNormalized,
          })),
          organizations: dupLinks.map((l) => ({ organizationId: l.organizationId, mrn: l.mrn })),
        },
      });
    });

    await logPatientAccess(this.db, {
      patientId: input.survivorPatientId,
      auth,
      action: "patient.merge_survivor",
      basis: "admin",
      meta,
      metadata: { mergedPatientId: input.duplicatePatientId },
    });
    await logPatientAccess(this.db, {
      patientId: input.duplicatePatientId,
      auth,
      action: "patient.merged_away",
      basis: "admin",
      meta,
      metadata: { survivorPatientId: input.survivorPatientId },
    });
    return {
      survivorPatientId: input.survivorPatientId,
      mergedPatientId: input.duplicatePatientId,
      moved,
    };
  }
}
