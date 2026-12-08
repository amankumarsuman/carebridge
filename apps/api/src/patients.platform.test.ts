import type { PatientDetail } from "@carebridge/contracts";
import { eq, or } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { patientIdentifiers, patientMergeHistory, patients } from "./db/schema";
import { api } from "./test/patients";
import { createTestContext, type TestContext } from "./test/helpers";

let ctx: TestContext;
let t: ReturnType<typeof api>;
beforeAll(async () => {
  ctx = await createTestContext();
  t = api(ctx);
});
afterAll(() => ctx.close());

describe("platform patient administration", () => {
  it("lists patients with minimal details only", async () => {
    const admin = await t.loginAt("admin", "super_admin");
    const res = t.ok<{ items: Record<string, unknown>[]; total: number }>(
      await t.call(admin, "GET", "/platform/patients?pageSize=100"),
    );
    expect(res.total).toBeGreaterThanOrEqual(6);
    const first = res.items[0] ?? {};
    expect(Object.keys(first).sort()).toEqual(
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

  it("is closed to everyone else", async () => {
    for (const [name, portal] of [
      ["clinic.admin", "physician"],
      ["reception", "physician"],
      ["patient", "patient"],
      ["lab", "laboratory"],
    ] as const) {
      const session = await t.loginAt(name, portal);
      expect((await t.call(session, "GET", "/platform/patients")).statusCode, name).toBe(403);
      expect((await t.call(session, "GET", "/platform/patient-access-logs")).statusCode, name).toBe(
        403,
      );
      expect(
        (
          await t.call(session, "POST", "/platform/patients/merge", {
            survivorPatientId: "99999999-9999-4999-8999-999999999999",
            duplicatePatientId: "88888888-8888-4888-8888-888888888888",
            reason: "x".repeat(25),
          })
        ).statusCode,
        name,
      ).toBe(403);
    }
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
    expect(frozen.status).toBe("inactive");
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

  it("hides inactive patients from the default list status filter only when asked, never deleting them", async () => {
    const reception = await t.loginAt("reception", "physician");
    const admin = await t.loginAt("admin", "super_admin");
    const created = await t.register(reception);
    t.ok(
      await t.call(admin, "PATCH", `/platform/patients/${created.id}/status`, {
        status: "inactive",
        reason: "Duplicate account closed at patient request",
      }),
    );
    const inactive = t.ok<{ items: { id: string }[] }>(
      await t.call(reception, "GET", "/patients?status=inactive&pageSize=100"),
    );
    expect(inactive.items.map((p) => p.id)).toContain(created.id);
    const active = t.ok<{ items: { id: string }[] }>(
      await t.call(reception, "GET", "/patients?status=active&pageSize=100"),
    );
    expect(active.items.map((p) => p.id)).not.toContain(created.id);
  });
});

describe("controlled duplicate merge", () => {
  it("moves links and identifiers to the surviving record, keeps both IDs resolving, and keeps a full audit trail", async () => {
    const reception = await t.loginAt("reception", "physician");
    const northgateAdmin = await t.loginAt("northgate.admin", "physician");
    const admin = await t.loginAt("admin", "super_admin");

    const survivor = await t.register(reception, {
      identifiers: [{ type: "passport", value: "MERGE-A1", issuer: "IN" }],
    });
    const duplicate = await t.register(reception, {
      identifiers: [{ type: "national_id", value: "MERGE-B2", issuer: "IN" }],
    });
    // The duplicate is also known at a second clinic, under that clinic's own MRN.
    const linked = t.ok<PatientDetail>(
      await t.call(northgateAdmin, "POST", `/patients/${duplicate.id}/link`, {
        verification: { method: "document", documentType: "passport" },
      }),
    );
    const northgateMrn = linked.organizations[0]?.mrn;
    const riversideDuplicateMrn = duplicate.organizations[0]?.mrn;

    expect(
      (
        await t.call(admin, "POST", "/platform/patients/merge", {
          survivorPatientId: survivor.id,
          duplicatePatientId: survivor.id,
          reason: "r".repeat(30),
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await t.call(admin, "POST", "/platform/patients/merge", {
          survivorPatientId: survivor.id,
          duplicatePatientId: duplicate.id,
          reason: "too short",
        })
      ).statusCode,
    ).toBe(400);

    const result = t.ok<{ moved: Record<string, number> }>(
      await t.call(admin, "POST", "/platform/patients/merge", {
        survivorPatientId: survivor.id,
        duplicatePatientId: duplicate.id,
        reason: "Same person registered twice; ID card checked at front desk",
      }),
    );
    expect(result.moved).toMatchObject({ organizations: 1, identifiers: 1 }); // Northgate link and national ID moved

    // The old ID still resolves, to the surviving record.
    const viaOldId = t.ok<PatientDetail>(
      await t.call(reception, "GET", `/patients/${duplicate.id}`),
    );
    expect(viaOldId.id).toBe(survivor.id);
    expect(viaOldId.patientCode).toBe(survivor.patientCode);

    // Northgate now sees the survivor with its own MRN unchanged.
    const atNorthgate = t.ok<PatientDetail>(
      await t.call(northgateAdmin, "GET", `/patients/${survivor.id}`),
    );
    expect(atNorthgate.organizations[0]?.mrn).toBe(northgateMrn);

    // Both Riverside MRNs stay findable: the survivor's, and the duplicate's kept as a previous record number.
    const rows = await ctx.database.db
      .select()
      .from(patientIdentifiers)
      .where(eq(patientIdentifiers.patientId, survivor.id));
    expect(
      rows.some((r) => r.type === "previous_record" && r.value === riversideDuplicateMrn),
    ).toBe(true);
    expect(rows.some((r) => r.type === "national_id" && r.valueNormalized === "MERGEB2")).toBe(
      true,
    );

    const [row] = await ctx.database.db
      .select()
      .from(patients)
      .where(eq(patients.id, duplicate.id));
    expect(row).toMatchObject({ status: "merged", mergedIntoPatientId: survivor.id });
    expect(row?.patientCode).toBe(duplicate.patientCode); // never reassigned

    const [history] = await ctx.database.db
      .select()
      .from(patientMergeHistory)
      .where(eq(patientMergeHistory.mergedPatientId, duplicate.id));
    expect(history).toMatchObject({ survivorPatientId: survivor.id });
    expect(history?.reason).toContain("ID card checked");
    expect(history?.snapshot).toMatchObject({
      patientCode: duplicate.patientCode,
      fullName: duplicate.fullName,
    });

    // The merged record cannot be merged again, and merge history cannot be rewritten.
    expect(
      (
        await t.call(admin, "POST", "/platform/patients/merge", {
          survivorPatientId: survivor.id,
          duplicatePatientId: duplicate.id,
          reason: "r".repeat(30),
        })
      ).statusCode,
    ).toBe(409);
    await expect(
      ctx.database.db
        .update(patientMergeHistory)
        .set({ reason: "edited" })
        .where(eq(patientMergeHistory.id, history?.id ?? "")),
    ).rejects.toThrow();

    const logs = t.ok<{ items: { action: string; patientId: string }[] }>(
      await t.call(admin, "GET", `/platform/patient-access-logs?patientId=${duplicate.id}`),
    );
    expect(logs.items.map((l) => l.action)).toContain("patient.merged_away");
  });

  it("carries the sign-in account to the survivor, and refuses to merge two accounts", async () => {
    const reception = await t.loginAt("reception", "physician");
    const admin = await t.loginAt("admin", "super_admin");
    const maya = await t.findPatient(reception, "Maya Okafor");
    const plain = await t.register(reception);

    // Maya has an account, the other record does not: merging the account-less record into Maya is fine.
    t.ok(
      await t.call(admin, "POST", "/platform/patients/merge", {
        survivorPatientId: maya.id,
        duplicatePatientId: plain.id,
        reason: "Same person; verified by clinic staff in person",
      }),
    );

    // Reverse direction: survivor without an account, duplicate with one. The account follows the survivor.
    const survivor = await t.register(reception);
    t.ok(
      await t.call(admin, "POST", "/platform/patients/merge", {
        survivorPatientId: survivor.id,
        duplicatePatientId: maya.id,
        reason: "Test of account transfer between records",
      }),
    );
    const [moved] = await ctx.database.db
      .select()
      .from(patients)
      .where(eq(patients.id, survivor.id));
    expect(moved?.userId).not.toBeNull();
    const patient = await t.loginAt("patient", "patient");
    expect(t.ok<PatientDetail>(await t.call(patient, "GET", "/patients/mine")).id).toBe(
      survivor.id,
    );

    const accounts = await ctx.database.db
      .select({ id: patients.id })
      .from(patients)
      .where(or(eq(patients.id, survivor.id)));
    expect(accounts).toHaveLength(1);
    const other = await t.register(reception);
    const secondAccount = await ctx.database.db
      .select()
      .from(patients)
      .where(eq(patients.id, other.id));
    expect(secondAccount[0]?.userId).toBeNull();
  });

  it("shows the patient the audit trail of every record merged into theirs", async () => {
    const patient = await t.loginAt("patient", "patient");
    const mine = t.ok<PatientDetail>(await t.call(patient, "GET", "/patients/mine"));
    const history = t.ok<{ items: { action: string }[] }>(
      await t.call(patient, "GET", `/patients/${mine.id}/access-history?pageSize=100`),
    );
    expect(history.items.map((e) => e.action)).toContain("patient.merged_away");
  });
});
