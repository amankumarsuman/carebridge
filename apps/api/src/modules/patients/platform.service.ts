import type {
  MergeRequest,
  MergeRequestCreate,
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
  patientMergeRequests,
  patientOrganizations,
  patients,
  users,
} from "../../db/schema";
import { AppError, forbidden } from "../../http/errors";
import { requirePermission } from "../../http/routes";
import type { RequestMeta } from "../auth/auth.service";
import { logPatientAccess } from "./audit";
import { isUniqueViolation, requireAccess } from "./records";
import { escapeLike, type Db } from "./util";

type PlatformQuery = z.infer<typeof PlatformPatientQuerySchema>;
type LogQuery = z.infer<typeof PlatformAccessLogQuerySchema>;

/** Exactly which rows a merge moved. This is what makes a controlled reversal possible. */
interface Manifest {
  organizations: string[];
  previousRecordIdentifiers: string[];
  identifiers: string[];
  careRelationships: { id: string; mode: "moved" | "ended" }[];
  consents: string[];
  documents: string[];
  family: { id: string; side: "ownerPatientId" | "memberPatientId"; mode: "moved" | "ended" }[];
  clinicalProfile: boolean;
  account: string | null;
  previousStatus: "active" | "inactive";
}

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

  // ---- audit views -------------------------------------------------------------------------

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
    return this.pagedLogs(
      inArray(patientAccessLogs.patientId, [patient.id, ...merged.map((m) => m.id)]),
      query,
    );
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

  // ---- account administration -----------------------------------------------------------------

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

  // ---- merge requests: one administrator asks, a different one approves ---------------------------

  async createRequest(
    auth: AuthContext,
    meta: RequestMeta,
    input: MergeRequestCreate,
  ): Promise<MergeRequest> {
    requirePermission(auth, "platform:patients:merge", auth.activeOrganizationId);
    let survivorId: string;
    let duplicateId: string;
    let historyId: string | null = null;

    if (input.kind === "merge") {
      if (input.survivorPatientId === input.duplicatePatientId) {
        throw new AppError("validation_failed", "Choose two different patients", [
          { path: "duplicatePatientId", message: "Must differ from the surviving record" },
        ]);
      }
      const found = await this.db
        .select({ id: patients.id, status: patients.status })
        .from(patients)
        .where(inArray(patients.id, [input.survivorPatientId, input.duplicatePatientId]));
      if (found.length !== 2) throw new AppError("not_found", "Patient not found");
      if (found.some((p) => p.status === "merged"))
        throw new AppError("conflict", "A merged record cannot be merged again");
      survivorId = input.survivorPatientId;
      duplicateId = input.duplicatePatientId;
    } else {
      const history = await this.reversibleHistory(this.db, input.historyId);
      survivorId = history.survivorPatientId;
      duplicateId = history.mergedPatientId;
      historyId = history.id;
    }

    try {
      const [row] = await this.db
        .insert(patientMergeRequests)
        .values({
          kind: input.kind,
          survivorPatientId: survivorId,
          duplicatePatientId: duplicateId,
          historyId,
          reason: input.reason,
          requestedBy: auth.userId,
        })
        .returning({ id: patientMergeRequests.id });
      if (!row) throw new Error("Failed to create merge request");
      for (const id of [survivorId, duplicateId]) {
        await logPatientAccess(this.db, {
          patientId: id,
          auth,
          action: `patient.${input.kind}_requested`,
          basis: "admin",
          meta,
          metadata: { requestId: row.id },
        });
      }
      return this.loadRequest(this.db, row.id);
    } catch (error) {
      if (isUniqueViolation(error))
        throw new AppError(
          "conflict",
          "A request for these records is already waiting for approval",
        );
      throw error;
    }
  }

  async listRequests(
    auth: AuthContext,
    query: { status?: MergeRequest["status"] | undefined; page: number; pageSize: number },
  ) {
    requirePermission(auth, "platform:patients:merge", auth.activeOrganizationId);
    const where = query.status ? eq(patientMergeRequests.status, query.status) : undefined;
    const [ids, [total]] = await Promise.all([
      this.db
        .select({ id: patientMergeRequests.id })
        .from(patientMergeRequests)
        .where(where)
        .orderBy(desc(patientMergeRequests.requestedAt))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ n: count() }).from(patientMergeRequests).where(where),
    ]);
    const items = await Promise.all(ids.map((r) => this.loadRequest(this.db, r.id)));
    return { items, page: query.page, pageSize: query.pageSize, total: total?.n ?? 0 };
  }

  async approve(auth: AuthContext, meta: RequestMeta, requestId: string): Promise<MergeRequest> {
    requirePermission(auth, "platform:patients:merge", auth.activeOrganizationId);
    const outcome = await this.db.transaction(async (tx) => {
      const [request] = await tx
        .select()
        .from(patientMergeRequests)
        .where(eq(patientMergeRequests.id, requestId))
        .for("update");
      if (!request) throw new AppError("not_found", "Request not found");
      if (request.status !== "pending")
        throw new AppError("conflict", "This request was already decided");
      // The rule that matters. The database also refuses it (patient_merge_requests_two_person).
      if (request.requestedBy === auth.userId)
        throw forbidden("A different administrator must approve this request");

      const result =
        request.kind === "merge"
          ? await this.executeMerge(
              tx,
              auth,
              request.survivorPatientId,
              request.duplicatePatientId,
              request.reason,
            )
          : await this.executeUnmerge(tx, auth, request.historyId as string, request.reason);

      await tx
        .update(patientMergeRequests)
        .set({
          status: "approved",
          decidedBy: auth.userId,
          decidedAt: new Date(),
          moved: result.moved,
        })
        .where(eq(patientMergeRequests.id, request.id));
      return { request, kind: request.kind };
    });

    const { request, kind } = outcome;
    const labels =
      kind === "merge"
        ? ["patient.merge_survivor", "patient.merged_away"]
        : ["patient.unmerge_survivor", "patient.unmerged"];
    await logPatientAccess(this.db, {
      patientId: request.survivorPatientId,
      auth,
      action: labels[0] as string,
      basis: "admin",
      meta,
      metadata: { requestId },
    });
    await logPatientAccess(this.db, {
      patientId: request.duplicatePatientId,
      auth,
      action: labels[1] as string,
      basis: "admin",
      meta,
      metadata: { requestId },
    });
    return this.loadRequest(this.db, requestId);
  }

  async reject(
    auth: AuthContext,
    meta: RequestMeta,
    requestId: string,
    note: string,
  ): Promise<MergeRequest> {
    requirePermission(auth, "platform:patients:merge", auth.activeOrganizationId);
    const [request] = await this.db
      .select()
      .from(patientMergeRequests)
      .where(eq(patientMergeRequests.id, requestId));
    if (!request) throw new AppError("not_found", "Request not found");
    if (request.requestedBy === auth.userId) throw forbidden("Use cancel for your own request");
    const rows = await this.db
      .update(patientMergeRequests)
      .set({
        status: "rejected",
        decidedBy: auth.userId,
        decidedAt: new Date(),
        decisionNote: note,
      })
      .where(
        and(eq(patientMergeRequests.id, requestId), eq(patientMergeRequests.status, "pending")),
      )
      .returning({ id: patientMergeRequests.id });
    if (!rows.length) throw new AppError("conflict", "This request was already decided");
    await logPatientAccess(this.db, {
      patientId: request.survivorPatientId,
      auth,
      action: `patient.${request.kind}_rejected`,
      basis: "admin",
      meta,
      metadata: { requestId },
    });
    return this.loadRequest(this.db, requestId);
  }

  async cancel(auth: AuthContext, meta: RequestMeta, requestId: string): Promise<MergeRequest> {
    requirePermission(auth, "platform:patients:merge", auth.activeOrganizationId);
    const [request] = await this.db
      .select()
      .from(patientMergeRequests)
      .where(eq(patientMergeRequests.id, requestId));
    if (!request) throw new AppError("not_found", "Request not found");
    if (request.requestedBy !== auth.userId) throw forbidden("Only the requester can cancel");
    const rows = await this.db
      .update(patientMergeRequests)
      .set({ status: "cancelled", decidedAt: new Date() })
      .where(
        and(eq(patientMergeRequests.id, requestId), eq(patientMergeRequests.status, "pending")),
      )
      .returning({ id: patientMergeRequests.id });
    if (!rows.length) throw new AppError("conflict", "This request was already decided");
    await logPatientAccess(this.db, {
      patientId: request.survivorPatientId,
      auth,
      action: `patient.${request.kind}_cancelled`,
      basis: "admin",
      meta,
      metadata: { requestId },
    });
    return this.loadRequest(this.db, requestId);
  }

  async history(auth: AuthContext) {
    requirePermission(auth, "platform:audit:read", auth.activeOrganizationId);
    const survivor = alias(patients, "survivor");
    const merged = alias(patients, "merged");
    const rows = await this.db
      .select({ h: patientMergeHistory, s: survivor, m: merged, byName: users.fullName })
      .from(patientMergeHistory)
      .innerJoin(survivor, eq(survivor.id, patientMergeHistory.survivorPatientId))
      .innerJoin(merged, eq(merged.id, patientMergeHistory.mergedPatientId))
      .innerJoin(users, eq(users.id, patientMergeHistory.mergedByUserId))
      .orderBy(desc(patientMergeHistory.createdAt))
      .limit(100);
    const reversed = new Set(
      (
        await this.db
          .select({ id: patientMergeHistory.reversesId })
          .from(patientMergeHistory)
          .where(eq(patientMergeHistory.kind, "unmerge"))
      ).map((r) => r.id),
    );
    return {
      items: rows.map(({ h, s, m, byName }) => ({
        id: h.id,
        kind: h.kind,
        survivor: { id: s.id, patientCode: s.patientCode, fullName: s.fullName },
        mergedPatient: { id: m.id, patientCode: m.patientCode, fullName: m.fullName },
        mergedByName: byName,
        reason: h.reason,
        createdAt: h.createdAt.toISOString(),
        reversible: h.kind === "merge" && h.manifest !== null && !reversed.has(h.id),
      })),
    };
  }

  // ---- internals ---------------------------------------------------------------------------------

  private async loadRequest(db: Db, id: string): Promise<MergeRequest> {
    const survivor = alias(patients, "survivor");
    const duplicate = alias(patients, "duplicate");
    const requester = alias(users, "requester");
    const decider = alias(users, "decider");
    const [r] = await db
      .select({
        req: patientMergeRequests,
        s: survivor,
        d: duplicate,
        requesterName: requester.fullName,
        deciderName: decider.fullName,
      })
      .from(patientMergeRequests)
      .innerJoin(survivor, eq(survivor.id, patientMergeRequests.survivorPatientId))
      .innerJoin(duplicate, eq(duplicate.id, patientMergeRequests.duplicatePatientId))
      .innerJoin(requester, eq(requester.id, patientMergeRequests.requestedBy))
      .leftJoin(decider, eq(decider.id, patientMergeRequests.decidedBy))
      .where(eq(patientMergeRequests.id, id));
    if (!r) throw new AppError("not_found", "Request not found");
    const ref = (p: typeof r.s) => ({ id: p.id, patientCode: p.patientCode, fullName: p.fullName });
    return {
      id: r.req.id,
      kind: r.req.kind,
      status: r.req.status,
      reason: r.req.reason,
      requestedByName: r.requesterName,
      requestedByUserId: r.req.requestedBy,
      requestedAt: r.req.requestedAt.toISOString(),
      decidedByName: r.deciderName,
      decidedAt: r.req.decidedAt?.toISOString() ?? null,
      decisionNote: r.req.decisionNote,
      survivor: ref(r.s),
      duplicate: ref(r.d),
      historyId: r.req.historyId,
      moved: r.req.moved,
    };
  }

  private async reversibleHistory(db: Db, historyId: string) {
    const [h] = await db
      .select()
      .from(patientMergeHistory)
      .where(eq(patientMergeHistory.id, historyId));
    if (!h || h.kind !== "merge") throw new AppError("not_found", "Merge record not found");
    if (!h.manifest) {
      throw new AppError("validation_failed", "This merge predates reversal support", [
        { path: "historyId", message: "Needs an engineering-assisted restore from backup" },
      ]);
    }
    const [done] = await db
      .select({ id: patientMergeHistory.id })
      .from(patientMergeHistory)
      .where(eq(patientMergeHistory.reversesId, h.id));
    if (done) throw new AppError("conflict", "This merge was already reversed");
    return h;
  }

  /**
   * One transaction, nothing deleted. The duplicate keeps its ID and resolves to the survivor.
   * The manifest records every row that moved so the merge can be reversed in a controlled way.
   */
  private async executeMerge(
    tx: Db,
    auth: AuthContext,
    survivorId: string,
    duplicateId: string,
    reason: string,
  ) {
    const rows = await tx
      .select()
      .from(patients)
      .where(inArray(patients.id, [survivorId, duplicateId]))
      .for("update");
    const survivor = rows.find((r) => r.id === survivorId);
    const dup = rows.find((r) => r.id === duplicateId);
    if (!survivor || !dup) throw new AppError("not_found", "Patient not found");
    if (survivor.status === "merged" || dup.status === "merged")
      throw new AppError("conflict", "A merged record cannot be merged again");
    if (survivor.userId && dup.userId)
      throw new AppError(
        "conflict",
        "Both records have their own sign-in account. Resolve the accounts first.",
      );

    const manifest: Manifest = {
      organizations: [],
      previousRecordIdentifiers: [],
      identifiers: [],
      careRelationships: [],
      consents: [],
      documents: [],
      family: [],
      clinicalProfile: false,
      account: null,
      previousStatus: dup.status === "inactive" ? "inactive" : "active",
    };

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

    for (const link of dupLinks) {
      if (survivorLinks.some((l) => l.organizationId === link.organizationId)) {
        // Keep the survivor's MRN; remember the other one so old paperwork still resolves.
        const [org] = await tx
          .select({ name: organizations.name })
          .from(organizations)
          .where(eq(organizations.id, link.organizationId));
        const [added] = await tx
          .insert(patientIdentifiers)
          .values({
            patientId: survivor.id,
            type: "previous_record",
            issuer: (org?.name ?? "").toUpperCase(),
            value: link.mrn,
            valueNormalized: link.mrn.toUpperCase().replace(/[\s-]/g, ""),
            createdBy: auth.userId,
          })
          .onConflictDoNothing()
          .returning({ id: patientIdentifiers.id });
        if (added) manifest.previousRecordIdentifiers.push(added.id);
      } else {
        await tx
          .update(patientOrganizations)
          .set({ patientId: survivor.id, linkMethod: "merge", updatedBy: auth.userId })
          .where(eq(patientOrganizations.id, link.id));
        manifest.organizations.push(link.id);
      }
    }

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
      manifest.identifiers.push(id.id);
    }

    const dupRels = await tx
      .select()
      .from(patientCareRelationships)
      .where(
        and(
          eq(patientCareRelationships.patientId, dup.id),
          isNull(patientCareRelationships.endedAt),
        ),
      );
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
        manifest.careRelationships.push({ id: rel.id, mode: "ended" });
      } else {
        await tx
          .update(patientCareRelationships)
          .set({ patientId: survivor.id })
          .where(eq(patientCareRelationships.id, rel.id));
        manifest.careRelationships.push({ id: rel.id, mode: "moved" });
      }
    }

    manifest.consents = (
      await tx
        .update(patientConsents)
        .set({ patientId: survivor.id })
        .where(eq(patientConsents.patientId, dup.id))
        .returning({ id: patientConsents.id })
    ).map((r) => r.id);
    manifest.documents = (
      await tx
        .update(patientDocuments)
        .set({ patientId: survivor.id })
        .where(eq(patientDocuments.patientId, dup.id))
        .returning({ id: patientDocuments.id })
    ).map((r) => r.id);

    for (const side of ["ownerPatientId", "memberPatientId"] as const) {
      const links = await tx
        .select()
        .from(patientFamilyMembers)
        .where(and(eq(patientFamilyMembers[side], dup.id), isNull(patientFamilyMembers.endedAt)));
      for (const link of links) {
        const other = side === "ownerPatientId" ? link.memberPatientId : link.ownerPatientId;
        const [clash] =
          other === survivor.id
            ? [{ id: link.id }]
            : await tx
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
          manifest.family.push({ id: link.id, side, mode: "ended" });
        } else {
          await tx
            .update(patientFamilyMembers)
            .set({ [side]: survivor.id })
            .where(eq(patientFamilyMembers.id, link.id));
          manifest.family.push({ id: link.id, side, mode: "moved" });
        }
      }
    }

    const [survivorProfile] = await tx
      .select({ id: patientClinicalProfiles.patientId })
      .from(patientClinicalProfiles)
      .where(eq(patientClinicalProfiles.patientId, survivor.id));
    if (!survivorProfile) {
      const moved = await tx
        .update(patientClinicalProfiles)
        .set({ patientId: survivor.id })
        .where(eq(patientClinicalProfiles.patientId, dup.id))
        .returning({ id: patientClinicalProfiles.patientId });
      manifest.clinicalProfile = moved.length > 0;
    }

    if (!survivor.userId && dup.userId) {
      manifest.account = dup.userId;
      await tx.update(patients).set({ userId: null }).where(eq(patients.id, dup.id)); // unique column: clear first
      await tx
        .update(patients)
        .set({ userId: dup.userId, updatedBy: auth.userId })
        .where(eq(patients.id, survivor.id));
    }

    await tx
      .update(patients)
      .set({ status: "merged", mergedIntoPatientId: survivor.id, updatedBy: auth.userId })
      .where(eq(patients.id, dup.id));

    const moved: Record<string, number> = {
      organizations: manifest.organizations.length,
      identifiers: manifest.identifiers.length,
      careRelationships: manifest.careRelationships.filter((r) => r.mode === "moved").length,
      consents: manifest.consents.length,
      documents: manifest.documents.length,
      familyLinks: manifest.family.filter((f) => f.mode === "moved").length,
      clinicalProfile: manifest.clinicalProfile ? 1 : 0,
      account: manifest.account ? 1 : 0,
    };
    await tx.insert(patientMergeHistory).values({
      survivorPatientId: survivor.id,
      mergedPatientId: dup.id,
      mergedByUserId: auth.userId,
      reason,
      moved,
      manifest: manifest as unknown as Record<string, unknown>,
      kind: "merge",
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
    return { moved };
  }

  /** Reverses a merge using its manifest. Anything created after the merge stays with the survivor and is reported. */
  private async executeUnmerge(tx: Db, auth: AuthContext, historyId: string, reason: string) {
    const history = await this.reversibleHistory(tx, historyId);
    const manifest = history.manifest as unknown as Manifest;
    const survivorId = history.survivorPatientId;
    const dupId = history.mergedPatientId;

    const rows = await tx
      .select()
      .from(patients)
      .where(inArray(patients.id, [survivorId, dupId]))
      .for("update");
    const survivor = rows.find((r) => r.id === survivorId);
    const dup = rows.find((r) => r.id === dupId);
    if (!survivor || !dup) throw new AppError("not_found", "Patient not found");
    if (dup.status !== "merged" || dup.mergedIntoPatientId !== survivorId)
      throw new AppError("conflict", "The merged record is no longer in the merged state");
    if (survivor.status === "merged")
      throw new AppError(
        "conflict",
        "The surviving record was itself merged. Reverse that merge first.",
      );

    const back = async (
      table:
        | typeof patientOrganizations
        | typeof patientConsents
        | typeof patientDocuments
        | typeof patientIdentifiers
        | typeof patientCareRelationships,
      ids: string[],
    ) => {
      if (!ids.length) return 0;
      const done = await tx
        .update(table)
        .set({ patientId: dupId } as never)
        .where(and(inArray(table.id, ids), eq(table.patientId, survivorId)))
        .returning({ id: table.id });
      return done.length;
    };

    const moved: Record<string, number> = {};
    moved["organizations"] = await back(patientOrganizations, manifest.organizations);
    moved["identifiers"] = await back(patientIdentifiers, manifest.identifiers);
    moved["consents"] = await back(patientConsents, manifest.consents);
    moved["documents"] = await back(patientDocuments, manifest.documents);
    moved["careRelationships"] = await back(
      patientCareRelationships,
      manifest.careRelationships.filter((r) => r.mode === "moved").map((r) => r.id),
    );

    if (manifest.previousRecordIdentifiers.length) {
      await tx
        .update(patientIdentifiers)
        .set({ removedAt: new Date(), removedBy: auth.userId })
        .where(inArray(patientIdentifiers.id, manifest.previousRecordIdentifiers));
    }
    const ended = manifest.careRelationships.filter((r) => r.mode === "ended").map((r) => r.id);
    if (ended.length)
      await tx
        .update(patientCareRelationships)
        .set({ endedAt: null })
        .where(inArray(patientCareRelationships.id, ended));

    let familyRestored = 0;
    for (const entry of manifest.family) {
      if (entry.mode === "ended") {
        await tx
          .update(patientFamilyMembers)
          .set({ endedAt: null })
          .where(eq(patientFamilyMembers.id, entry.id));
        familyRestored++;
      } else {
        const done = await tx
          .update(patientFamilyMembers)
          .set({ [entry.side]: dupId })
          .where(
            and(
              eq(patientFamilyMembers.id, entry.id),
              eq(patientFamilyMembers[entry.side], survivorId),
            ),
          )
          .returning({ id: patientFamilyMembers.id });
        familyRestored += done.length;
      }
    }
    moved["familyLinks"] = familyRestored;

    if (manifest.clinicalProfile) {
      moved["clinicalProfile"] = (
        await tx
          .update(patientClinicalProfiles)
          .set({ patientId: dupId })
          .where(eq(patientClinicalProfiles.patientId, survivorId))
          .returning({ id: patientClinicalProfiles.patientId })
      ).length;
    }
    if (manifest.account && survivor.userId === manifest.account) {
      await tx.update(patients).set({ userId: null }).where(eq(patients.id, survivorId));
      await tx
        .update(patients)
        .set({ userId: manifest.account, updatedBy: auth.userId })
        .where(eq(patients.id, dupId));
      moved["account"] = 1;
    }
    await tx
      .update(patients)
      .set({ status: manifest.previousStatus, mergedIntoPatientId: null, updatedBy: auth.userId })
      .where(eq(patients.id, dupId));

    // Anything created after the merge is not in the manifest, so it stays put and needs a person to review it.
    const since = history.createdAt;
    const countSince = async (
      table: typeof patientDocuments | typeof patientConsents,
      column: typeof patientDocuments.createdAt | typeof patientConsents.createdAt,
    ) => {
      const [r] = await tx
        .select({ n: count() })
        .from(table)
        .where(and(eq(table.patientId, survivorId), sql`${column} > ${since}`));
      return r?.n ?? 0;
    };
    moved["review_documents_created_since"] = await countSince(
      patientDocuments,
      patientDocuments.createdAt,
    );
    moved["review_consents_created_since"] = await countSince(
      patientConsents,
      patientConsents.createdAt,
    );

    await tx.insert(patientMergeHistory).values({
      survivorPatientId: survivorId,
      mergedPatientId: dupId,
      mergedByUserId: auth.userId,
      reason,
      moved,
      kind: "unmerge",
      reversesId: history.id,
      snapshot: { reverses: history.id },
    });
    return { moved };
  }
}
