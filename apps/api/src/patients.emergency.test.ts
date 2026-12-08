import type { PatientDetail } from "@carebridge/contracts";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { patientAccessLogs, patientConsents } from "./db/schema";
import { TEST_PASSWORD, createTestContext, type TestContext } from "./test/helpers";
import { api } from "./test/patients";

let ctx: TestContext;
let t: ReturnType<typeof api>;
beforeAll(async () => {
  ctx = await createTestContext();
  t = api(ctx);
});
afterAll(() => ctx.close());

const NORTHGATE = "Northgate Medical Centre";
const RIVERSIDE = "Riverside Family Clinic";
const REASON = "Patient collapsed in the waiting room and cannot speak";

describe("emergency (break-glass) access: one hour, read-only, reauthorized to extend", () => {
  it("lasts one hour from the grant and shows that end time", async () => {
    const riverside = await t.loginAt("physician", "physician", RIVERSIDE);
    const ingrid = await t.findPatient(
      await t.loginAt("physician", "physician", NORTHGATE),
      "Ingrid Solberg",
    );
    const before = Date.now();
    const opened = t.ok<PatientDetail>(
      await t.call(riverside, "POST", `/patients/${ingrid.id}/break-glass`, {
        justification: REASON,
      }),
    );
    const ends = new Date(opened.access.expiresAt ?? 0).getTime();
    expect(opened.access.basis).toBe("break_glass");
    expect(ends - before).toBeGreaterThan(59 * 60_000);
    expect(ends - before).toBeLessThanOrEqual(61 * 60_000);
  });

  it("ends at one hour even for a grant that was issued under the older four-hour window", async () => {
    const riverside = await t.loginAt("physician", "physician", RIVERSIDE);
    const target = await t.findPatient(
      await t.loginAt("physician", "physician", NORTHGATE),
      "Ingrid Solberg",
    );
    const lucia = await t.findPatient(await t.loginAt("reception", "physician"), "Lucía Fernández"); // Riverside, has a relationship
    void lucia;
    const northgate = await t.loginAt("physician", "physician", NORTHGATE);
    const kwameLike = await t.findPatient(
      await t.loginAt("reception", "physician"),
      "Kwame Mensah",
    ); // no relationship anywhere for this physician
    // Open emergency access at Northgate (Kwame is a Riverside-only patient there), then age the grant to 61 minutes
    // while leaving its stored expiry in the future, as a four-hour grant would have.
    t.ok(
      await t.call(northgate, "POST", `/patients/${kwameLike.id}/break-glass`, {
        justification: REASON,
      }),
    );
    expect((await t.call(northgate, "GET", `/patients/${kwameLike.id}`)).statusCode).toBe(200);
    await ctx.database.db
      .update(patientConsents)
      .set({
        grantedAt: new Date(Date.now() - 61 * 60_000),
        expiresAt: new Date(Date.now() + 3 * 3_600_000),
      })
      .where(
        and(
          eq(patientConsents.patientId, kwameLike.id),
          eq(patientConsents.purpose, "break_glass"),
        ),
      );
    expect((await t.call(northgate, "GET", `/patients/${kwameLike.id}`)).statusCode).toBe(404);
    void riverside;
    void target;
  });

  it("needs a documented reason of real length", async () => {
    const riverside = await t.loginAt("physician", "physician", RIVERSIDE);
    const ingrid = await t.findPatient(
      await t.loginAt("physician", "physician", NORTHGATE),
      "Ingrid Solberg",
    );
    for (const justification of ["", "urgent", "x".repeat(19)]) {
      expect(
        (await t.call(riverside, "POST", `/patients/${ingrid.id}/break-glass`, { justification }))
          .statusCode,
      ).toBe(400);
    }
  });

  it("needs the password again to extend, and records the extension and any failed attempt as alerts", async () => {
    const riverside = await t.loginAt("physician", "physician", RIVERSIDE);
    const ingrid = await t.findPatient(
      await t.loginAt("physician", "physician", NORTHGATE),
      "Ingrid Solberg",
    );
    // The earlier test already opened access to Ingrid, so this is an extension.
    const missing = await t.call(riverside, "POST", `/patients/${ingrid.id}/break-glass`, {
      justification: REASON,
    });
    expect(missing.statusCode).toBe(403);
    expect(missing.json().error.message).toMatch(/password/i);
    const wrong = await t.call(riverside, "POST", `/patients/${ingrid.id}/break-glass`, {
      justification: REASON,
      password: "not-the-password",
    });
    expect(wrong.statusCode).toBe(403);

    const extended = t.ok<PatientDetail>(
      await t.call(riverside, "POST", `/patients/${ingrid.id}/break-glass`, {
        justification: `${REASON}, still unresponsive`,
        password: TEST_PASSWORD,
      }),
    );
    expect(extended.access.basis).toBe("break_glass");

    const logs = await ctx.database.db
      .select()
      .from(patientAccessLogs)
      .where(eq(patientAccessLogs.patientId, ingrid.id));
    const failed = logs.filter((l) => l.action === "patient.break_glass_reauth_failed");
    expect(failed.length).toBeGreaterThanOrEqual(2);
    expect(failed.every((l) => l.alert && l.outcome === "denied")).toBe(true);
    expect(logs.some((l) => l.action === "patient.break_glass_extended" && l.alert)).toBe(true);
  });

  it("is read-only and creates no association or care relationship", async () => {
    const riverside = await t.loginAt("physician", "physician", RIVERSIDE);
    const ingrid = await t.findPatient(
      await t.loginAt("physician", "physician", NORTHGATE),
      "Ingrid Solberg",
    );
    const detail = t.ok<PatientDetail>(await t.call(riverside, "GET", `/patients/${ingrid.id}`));
    expect(detail.access).toMatchObject({
      canEdit: false,
      canWriteClinical: false,
      canManageConsents: false,
      canManageFamily: false,
    });
    expect(detail.organizations).toHaveLength(0);
    expect(
      (
        await t.call(riverside, "PATCH", `/patients/${ingrid.id}`, {
          expectedUpdatedAt: detail.updatedAt,
          preferredLanguage: "fr",
        })
      ).statusCode,
    ).toBe(403);
    const list = t.ok<{ items: { id: string }[] }>(
      await t.call(riverside, "GET", "/patients?pageSize=100"),
    );
    expect(list.items.map((p) => p.id)).not.toContain(ingrid.id); // not in the organization's patient list either
  });

  it("is available only to roles that hold the permission, and always raises an alert", async () => {
    const ingrid = await t.findPatient(
      await t.loginAt("physician", "physician", NORTHGATE),
      "Ingrid Solberg",
    );
    for (const [name, portal] of [
      ["reception", "physician"],
      ["clinic.admin", "physician"],
      ["lab", "laboratory"],
      ["patient", "patient"],
      ["admin", "super_admin"],
    ] as const) {
      const session = await t.loginAt(name, portal);
      expect(
        (
          await t.call(session, "POST", `/patients/${ingrid.id}/break-glass`, {
            justification: REASON,
          })
        ).statusCode,
        name,
      ).toBe(403);
    }
    const alerts = await ctx.database.db
      .select()
      .from(patientAccessLogs)
      .where(and(eq(patientAccessLogs.patientId, ingrid.id), eq(patientAccessLogs.alert, true)));
    expect(alerts.length).toBeGreaterThan(0);
    const admin = await t.loginAt("admin", "super_admin");
    const seen = t.ok<{ items: { alert: boolean }[] }>(
      await t.call(
        admin,
        "GET",
        `/platform/patient-access-logs?patientId=${ingrid.id}&alertsOnly=true`,
      ),
    );
    expect(seen.items.length).toBeGreaterThan(0);
  });
});
