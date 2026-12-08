import type { MergeRequest, PatientDetail, PatientDocument } from "@carebridge/contracts";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  patientIdentifiers,
  patientMergeHistory,
  patientMergeRequests,
  patientOrganizations,
  patients,
} from "./db/schema";
import { bearer, createTestContext, type TestContext } from "./test/helpers";
import { PDF, api, multipart } from "./test/patients";

let ctx: TestContext;
let t: ReturnType<typeof api>;
beforeAll(async () => {
  ctx = await createTestContext();
  t = api(ctx);
});
afterAll(() => ctx.close());

const REASON = "Same person registered twice; ID card checked at the front desk";

/** Admin A requests, admin B approves. Returns the approved request. */
async function mergeWithApproval(survivorId: string, duplicateId: string) {
  const a = await t.loginAt("admin", "super_admin");
  const b = await t.loginAt("admin2", "super_admin");
  const request = t.ok<MergeRequest>(
    await t.call(a, "POST", "/platform/merge-requests", {
      kind: "merge",
      survivorPatientId: survivorId,
      duplicatePatientId: duplicateId,
      reason: REASON,
    }),
  );
  return t.ok<MergeRequest>(
    await t.call(b, "POST", `/platform/merge-requests/${request.id}/approve`),
  );
}

describe("platform patient administration", () => {
  it("lists patients with minimal details only", async () => {
    const admin = await t.loginAt("admin", "super_admin");
    const res = t.ok<{ items: Record<string, unknown>[]; total: number }>(
      await t.call(admin, "GET", "/platform/patients?pageSize=100"),
    );
    expect(res.total).toBeGreaterThanOrEqual(6);
    expect(Object.keys(res.items[0] ?? {}).sort()).toEqual(
      [
        "birthYear",
        "createdAt",
        "fullName",
        "hasAccount",
        "id",
        "mergedIntoPatientId",
        "organizationCount",
        "patientCode",
        "status",
      ].sort(),
    );
    expect(JSON.stringify(res)).not.toMatch(/\+1202|okafor@|1988-03-14/);
  });

  it("is closed to everyone else, including the old one-step merge route", async () => {
    const ids = {
      survivorPatientId: "99999999-9999-4999-8999-999999999999",
      duplicatePatientId: "88888888-8888-4888-8888-888888888888",
      reason: "x".repeat(25),
    };
    for (const [name, portal] of [
      ["clinic.admin", "physician"],
      ["reception", "physician"],
      ["patient", "patient"],
      ["lab", "laboratory"],
    ] as const) {
      const session = await t.loginAt(name, portal);
      for (const path of [
        "/platform/patients",
        "/platform/patient-access-logs",
        "/platform/merge-requests",
        "/platform/merge-history",
      ]) {
        expect((await t.call(session, "GET", path)).statusCode, `${name} ${path}`).toBe(403);
      }
      expect(
        (await t.call(session, "POST", "/platform/merge-requests", { kind: "merge", ...ids }))
          .statusCode,
        name,
      ).toBe(403);
    }
    const admin = await t.loginAt("admin", "super_admin");
    expect((await t.call(admin, "POST", "/platform/patients/merge", ids)).statusCode).toBe(404); // the single-admin route no longer exists
  });

  it("deactivates and reactivates an account with a recorded reason, freezing edits meanwhile", async () => {
    const reception = await t.loginAt("reception", "physician");
    const admin = await t.loginAt("admin", "super_admin");
    const created = await t.register(reception);
    expect(
      (
        await t.call(admin, "PATCH", `/platform/patients/${created.id}/status`, {
          status: "inactive",
          reason: "short",
        })
      ).statusCode,
    ).toBe(400);
    t.ok(
      await t.call(admin, "PATCH", `/platform/patients/${created.id}/status`, {
        status: "inactive",
        reason: "Verified request from the patient to close the account",
      }),
    );
    const frozen = t.ok<PatientDetail>(await t.call(reception, "GET", `/patients/${created.id}`));
    expect(frozen.access.canEdit).toBe(false);
    expect(
      (
        await t.call(reception, "PATCH", `/patients/${created.id}`, {
          expectedUpdatedAt: frozen.updatedAt,
          preferredLanguage: "hi",
        })
      ).statusCode,
    ).toBe(403);
    t.ok(
      await t.call(admin, "PATCH", `/platform/patients/${created.id}/status`, {
        status: "active",
        reason: "Patient confirmed identity and asked to reopen",
      }),
    );
    expect(
      t.ok<PatientDetail>(await t.call(reception, "GET", `/patients/${created.id}`)).access.canEdit,
    ).toBe(true);
  });
});

describe("two-person merge approval", () => {
  it("changes nothing until a different administrator approves", async () => {
    const reception = await t.loginAt("reception", "physician");
    const a = await t.loginAt("admin", "super_admin");
    const survivor = await t.register(reception);
    const duplicate = await t.register(reception);

    const request = t.ok<MergeRequest>(
      await t.call(a, "POST", "/platform/merge-requests", {
        kind: "merge",
        survivorPatientId: survivor.id,
        duplicatePatientId: duplicate.id,
        reason: REASON,
      }),
    );
    expect(request).toMatchObject({
      status: "pending",
      kind: "merge",
      requestedByName: "Priya Raman",
    });
    const [row] = await ctx.database.db
      .select()
      .from(patients)
      .where(eq(patients.id, duplicate.id));
    expect(row?.status).toBe("active"); // nothing happened yet
    expect(
      t.ok<PatientDetail>(await t.call(reception, "GET", `/patients/${duplicate.id}`)).id,
    ).toBe(duplicate.id);

    // The requester cannot approve their own request, and neither can anyone without the permission.
    const self = await t.call(a, "POST", `/platform/merge-requests/${request.id}/approve`);
    expect(self.statusCode).toBe(403);
    expect(self.json().error.message).toMatch(/different administrator/);
    expect(
      (await t.call(reception, "POST", `/platform/merge-requests/${request.id}/approve`))
        .statusCode,
    ).toBe(403);

    // The database refuses it as well, whatever the application does.
    await expect(
      ctx.database.db
        .update(patientMergeRequests)
        .set({ status: "approved", decidedBy: a.user.id })
        .where(eq(patientMergeRequests.id, request.id)),
    ).rejects.toThrow();

    // A duplicate request for the same pair is refused while one is waiting.
    const again = await t.call(a, "POST", "/platform/merge-requests", {
      kind: "merge",
      survivorPatientId: survivor.id,
      duplicatePatientId: duplicate.id,
      reason: REASON,
    });
    expect(again.statusCode).toBe(409);

    const b = await t.loginAt("admin2", "super_admin");
    const approved = t.ok<MergeRequest>(
      await t.call(b, "POST", `/platform/merge-requests/${request.id}/approve`),
    );
    expect(approved).toMatchObject({ status: "approved", decidedByName: "Marcus Lindqvist" });
    expect(
      t.ok<PatientDetail>(await t.call(reception, "GET", `/patients/${duplicate.id}`)).id,
    ).toBe(survivor.id); // old ID resolves
    expect(
      (await t.call(b, "POST", `/platform/merge-requests/${request.id}/approve`)).statusCode,
    ).toBe(409); // cannot run twice
  });

  it("supports rejection with a note and cancellation by the requester only", async () => {
    const reception = await t.loginAt("reception", "physician");
    const a = await t.loginAt("admin", "super_admin");
    const b = await t.loginAt("admin2", "super_admin");
    const [p, q, r] = [
      await t.register(reception),
      await t.register(reception),
      await t.register(reception),
    ];

    const toReject = t.ok<MergeRequest>(
      await t.call(a, "POST", "/platform/merge-requests", {
        kind: "merge",
        survivorPatientId: p.id,
        duplicatePatientId: q.id,
        reason: REASON,
      }),
    );
    expect(
      (await t.call(b, "POST", `/platform/merge-requests/${toReject.id}/reject`, { note: "" }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await t.call(a, "POST", `/platform/merge-requests/${toReject.id}/reject`, {
          note: "I changed my mind",
        })
      ).statusCode,
    ).toBe(403); // use cancel for your own
    const rejected = t.ok<MergeRequest>(
      await t.call(b, "POST", `/platform/merge-requests/${toReject.id}/reject`, {
        note: "Different dates of birth",
      }),
    );
    expect(rejected).toMatchObject({
      status: "rejected",
      decisionNote: "Different dates of birth",
    });
    expect(
      (await t.call(b, "POST", `/platform/merge-requests/${toReject.id}/approve`)).statusCode,
    ).toBe(409);

    const toCancel = t.ok<MergeRequest>(
      await t.call(a, "POST", "/platform/merge-requests", {
        kind: "merge",
        survivorPatientId: p.id,
        duplicatePatientId: r.id,
        reason: REASON,
      }),
    );
    expect(
      (await t.call(b, "POST", `/platform/merge-requests/${toCancel.id}/cancel`)).statusCode,
    ).toBe(403);
    expect(
      t.ok<MergeRequest>(await t.call(a, "POST", `/platform/merge-requests/${toCancel.id}/cancel`))
        .status,
    ).toBe("cancelled");

    const pending = t.ok<{ items: MergeRequest[] }>(
      await t.call(b, "GET", "/platform/merge-requests?status=pending"),
    );
    expect(pending.items.map((x) => x.id)).not.toContain(toCancel.id);
  });

  it("moves links and identifiers, keeps both IDs resolving and keeps a complete audit trail", async () => {
    const reception = await t.loginAt("reception", "physician");
    const northgateAdmin = await t.loginAt("northgate.admin", "physician");
    const admin = await t.loginAt("admin", "super_admin");

    const survivor = await t.register(reception, {
      identifiers: [{ type: "passport", value: "MERGE-A1", issuer: "IN" }],
    });
    const duplicate = await t.register(reception, {
      identifiers: [{ type: "national_id", value: "MERGE-B2", issuer: "IN" }],
    });
    const linked = t.ok<PatientDetail>(
      await t.call(northgateAdmin, "POST", `/patients/${duplicate.id}/link`, {
        verification: { method: "document", documentType: "passport" },
      }),
    );
    const northgateMrn = linked.organizations[0]?.mrn;

    const done = await mergeWithApproval(survivor.id, duplicate.id);
    expect(done.moved).toMatchObject({ organizations: 1, identifiers: 1 });

    const atNorthgate = t.ok<PatientDetail>(
      await t.call(northgateAdmin, "GET", `/patients/${survivor.id}`),
    );
    expect(atNorthgate.organizations[0]?.mrn).toBe(northgateMrn);
    const rows = await ctx.database.db
      .select()
      .from(patientIdentifiers)
      .where(eq(patientIdentifiers.patientId, survivor.id));
    expect(
      rows.some((r) => r.type === "previous_record" && r.value === duplicate.organizations[0]?.mrn),
    ).toBe(true);

    const [row] = await ctx.database.db
      .select()
      .from(patients)
      .where(eq(patients.id, duplicate.id));
    expect(row).toMatchObject({
      status: "merged",
      mergedIntoPatientId: survivor.id,
      patientCode: duplicate.patientCode,
    });

    const [history] = await ctx.database.db
      .select()
      .from(patientMergeHistory)
      .where(eq(patientMergeHistory.mergedPatientId, duplicate.id));
    expect(history?.kind).toBe("merge");
    expect(history?.manifest).toMatchObject({
      organizations: expect.any(Array),
      identifiers: expect.any(Array),
    }); // enough to reverse it
    expect(history?.snapshot).toMatchObject({
      patientCode: duplicate.patientCode,
      fullName: duplicate.fullName,
    });
    await expect(
      ctx.database.db
        .update(patientMergeHistory)
        .set({ reason: "edited" })
        .where(eq(patientMergeHistory.id, history?.id ?? "")),
    ).rejects.toThrow();

    const logs = t.ok<{ items: { action: string }[] }>(
      await t.call(
        admin,
        "GET",
        `/platform/patient-access-logs?patientId=${duplicate.id}&pageSize=100`,
      ),
    );
    expect(logs.items.map((l) => l.action)).toEqual(
      expect.arrayContaining(["patient.merge_requested", "patient.merged_away"]),
    );
    const again = await t.call(admin, "POST", "/platform/merge-requests", {
      kind: "merge",
      survivorPatientId: survivor.id,
      duplicatePatientId: duplicate.id,
      reason: REASON,
    });
    expect(again.statusCode).toBe(409); // a merged record cannot be merged again
  });
});

describe("recovering from an incorrect merge", () => {
  async function incorrectMerge() {
    const reception = await t.loginAt("reception", "physician");
    const northgateAdmin = await t.loginAt("northgate.admin", "physician");
    const physician = await t.loginAt("physician", "physician", "Riverside Family Clinic");
    const survivor = await t.register(reception);
    const duplicate = await t.register(physician, {
      identifiers: [
        {
          type: "national_id",
          value: `UNM-${Math.random().toString(36).slice(2, 9)}`,
          issuer: "IN",
        },
      ],
    });
    t.ok(
      await t.call(northgateAdmin, "POST", `/patients/${duplicate.id}/link`, {
        verification: { method: "document", documentType: "passport" },
      }),
    );
    const { payload, contentType } = multipart(
      { kind: "medical_report", title: "Before the merge" },
      { name: "a.pdf", type: "application/pdf", data: PDF },
    );
    const doc = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/patients/${duplicate.id}/documents`,
      headers: { ...bearer(physician), "content-type": contentType },
      payload,
    });
    expect(doc.statusCode).toBe(200);
    const merged = await mergeWithApproval(survivor.id, duplicate.id);
    const [history] = await ctx.database.db
      .select()
      .from(patientMergeHistory)
      .where(eq(patientMergeHistory.mergedPatientId, duplicate.id));
    return {
      reception,
      northgateAdmin,
      physician,
      survivor,
      duplicate,
      merged,
      history,
      docId: (doc.json() as PatientDocument).id,
    };
  }

  it("restores the merged record through a second two-person request, keeping anything created since", async () => {
    const { reception, northgateAdmin, survivor, duplicate, history, docId } =
      await incorrectMerge();
    const admin2 = await t.loginAt("admin2", "super_admin");
    const admin = await t.loginAt("admin", "super_admin");

    // After the merge, the survivor gets a new document of its own. A reversal must not take it away.
    const [afterMerge] = await ctx.database.db
      .select()
      .from(patients)
      .where(eq(patients.id, survivor.id));
    expect(afterMerge?.status).toBe("active");
    const newer = await ctx.database.db.execute(
      sql`insert into patient_documents (patient_id, uploaded_by_user_id, kind, title, file_name, mime_type, size_bytes, storage_key, sha256) values (${survivor.id}, ${admin.user.id}, 'other', 'created after merge', 'x.pdf', 'application/pdf', 4, ${`k-${Date.now()}`}, 'abc') returning id`,
    );
    expect(newer).toBeTruthy();

    // Requested by admin2, so admin (a different person) approves.
    const request = t.ok<MergeRequest>(
      await t.call(admin2, "POST", "/platform/merge-requests", {
        kind: "unmerge",
        historyId: history?.id,
        reason: "The two people turned out to be different patients",
      }),
    );
    expect(request.kind).toBe("unmerge");
    expect(
      (await t.call(admin2, "POST", `/platform/merge-requests/${request.id}/approve`)).statusCode,
    ).toBe(403);
    const done = t.ok<MergeRequest>(
      await t.call(admin, "POST", `/platform/merge-requests/${request.id}/approve`),
    );
    expect(done.moved).toMatchObject({ organizations: expect.any(Number), documents: 1 });
    expect(done.moved?.["review_documents_created_since"]).toBe(1);

    // The duplicate is its own record again, with its own clinic links, document and identifier.
    const [restored] = await ctx.database.db
      .select()
      .from(patients)
      .where(eq(patients.id, duplicate.id));
    expect(restored).toMatchObject({ status: "active", mergedIntoPatientId: null });
    const detail = t.ok<PatientDetail>(
      await t.call(northgateAdmin, "GET", `/patients/${duplicate.id}`),
    );
    expect(detail.id).toBe(duplicate.id);
    expect(
      t.ok<PatientDetail>(await t.call(reception, "GET", `/patients/${duplicate.id}`)).patientCode,
    ).toBe(duplicate.patientCode);
    const links = await ctx.database.db
      .select()
      .from(patientOrganizations)
      .where(eq(patientOrganizations.patientId, duplicate.id));
    expect(links.length).toBeGreaterThanOrEqual(1);
    void docId;

    const log = await ctx.database.db
      .select()
      .from(patientMergeHistory)
      .where(eq(patientMergeHistory.reversesId, history?.id ?? ""));
    expect(log).toHaveLength(1);
    expect(log[0]?.kind).toBe("unmerge");

    // It cannot be reversed twice, and the history shows it is no longer reversible.
    const second = await t.call(admin2, "POST", "/platform/merge-requests", {
      kind: "unmerge",
      historyId: history?.id,
      reason: "Trying again after it was already reversed",
    });
    expect(second.statusCode).toBe(409);
    const list = t.ok<{ items: { id: string; reversible: boolean }[] }>(
      await t.call(admin, "GET", "/platform/merge-history"),
    );
    expect(list.items.find((h) => h.id === history?.id)?.reversible).toBe(false);
  });

  it("explains that merges without a manifest need an engineering-assisted restore", async () => {
    const { history } = await incorrectMerge();
    // Simulate an old merge by creating one with no manifest.
    const [old] = await ctx.database.db
      .insert(patientMergeHistory)
      .values({
        survivorPatientId: history?.survivorPatientId ?? "",
        mergedPatientId: history?.mergedPatientId ?? "",
        mergedByUserId: history?.mergedByUserId ?? "",
        reason: "legacy",
        moved: {},
        snapshot: {},
      })
      .returning();
    const admin = await t.loginAt("admin", "super_admin");
    const res = await t.call(admin, "POST", "/platform/merge-requests", {
      kind: "unmerge",
      historyId: old?.id,
      reason: "Trying to reverse a merge from before reversal existed",
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details[0].message).toMatch(/backup/);
  });
});

describe("account moves with a merge", () => {
  it("carries the sign-in account to the survivor, and refuses to merge two accounts", async () => {
    const reception = await t.loginAt("reception", "physician");
    const maya = await t.findPatient(reception, "Maya Okafor");
    const plain = await t.register(reception);
    await mergeWithApproval(maya.id, plain.id); // account-less record merges into Maya

    const survivor = await t.register(reception);
    await mergeWithApproval(survivor.id, maya.id); // the account follows the survivor
    const [moved] = await ctx.database.db
      .select()
      .from(patients)
      .where(eq(patients.id, survivor.id));
    expect(moved?.userId).not.toBeNull();
    const patient = await t.loginAt("patient", "patient");
    expect(t.ok<PatientDetail>(await t.call(patient, "GET", "/patients/mine")).id).toBe(
      survivor.id,
    );
    const history = t.ok<{ items: { action: string }[] }>(
      await t.call(patient, "GET", `/patients/${survivor.id}/access-history?pageSize=100`),
    );
    expect(history.items.map((e) => e.action)).toContain("patient.merged_away");
  });
});
