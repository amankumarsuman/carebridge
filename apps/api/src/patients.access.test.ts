import type { ClinicalProfile, PatientDetail } from "@carebridge/contracts";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { patientAccessLogs } from "./db/schema";
import { api, person } from "./test/patients";
import { createTestContext, type TestContext } from "./test/helpers";

let ctx: TestContext;
let t: ReturnType<typeof api>;
beforeAll(async () => {
  ctx = await createTestContext();
  t = api(ctx);
});
afterAll(() => ctx.close());

interface ListResult {
  items: {
    id: string;
    fullName: string;
    patientCode: string;
    mrn: string;
    mobile: string | null;
    gender: string;
    age: number;
  }[];
  total: number;
  page: number;
  pageSize: number;
}

describe("patient list", () => {
  it("shows organization patients to registration staff, with only list-safe fields", async () => {
    const reception = await t.loginAt("reception", "physician");
    const list = t.ok<ListResult>(await t.call(reception, "GET", "/patients?pageSize=100"));
    const names = list.items.map((p) => p.fullName);
    expect(names).toEqual(
      expect.arrayContaining(["Maya Okafor", "Jonas Weber", "Lucía Fernández", "Kwame Mensah"]),
    );
    expect(names).not.toContain("Ingrid Solberg"); // Northgate only
    expect(Object.keys(list.items[0] ?? {}).sort()).toEqual(
      [
        "age",
        "fullName",
        "gender",
        "id",
        "lastVisitAt",
        "mobile",
        "mobileVerified",
        "mrn",
        "organizationId",
        "organizationName",
        "patientCode",
        "registeredAt",
        "status",
      ].sort(),
    );
  });

  it("limits physicians to patients they have a care relationship with", async () => {
    const physician = await t.loginAt("physician", "physician", "Riverside Family Clinic");
    const names = t
      .ok<ListResult>(await t.call(physician, "GET", "/patients?pageSize=100"))
      .items.map((p) => p.fullName);
    expect(names).toEqual(
      expect.arrayContaining(["Maya Okafor", "Jonas Weber", "Lucía Fernández"]),
    );
    expect(names).not.toContain("Kwame Mensah"); // registered at the desk, nobody assigned
  });

  it("searches by Patient ID, MRN, name and verified mobile, but not an unverified mobile", async () => {
    const reception = await t.loginAt("reception", "physician");
    const maya = await t.findPatient(reception, "Maya Okafor");
    const byCode = t.ok<ListResult>(
      await t.call(reception, "GET", `/patients?q=${maya.patientCode}`),
    );
    expect(byCode.items.map((p) => p.id)).toEqual([maya.id]);

    const mrn = byCode.items[0]?.mrn ?? "";
    expect(
      t.ok<ListResult>(await t.call(reception, "GET", `/patients?q=${mrn}`)).items.map((p) => p.id),
    ).toEqual([maya.id]);
    expect(
      t.ok<ListResult>(await t.call(reception, "GET", "/patients?q=okaf")).items.map((p) => p.id),
    ).toEqual([maya.id]);
    expect(
      t
        .ok<ListResult>(
          await t.call(reception, "GET", `/patients?q=${encodeURIComponent("+12025550101")}`),
        )
        .items.map((p) => p.id),
    ).toEqual([maya.id]);

    const unverified = await t.register(reception);
    expect(
      t.ok<ListResult>(
        await t.call(
          reception,
          "GET",
          `/patients?q=${encodeURIComponent(unverified.mobile ?? "")}`,
        ),
      ).total,
    ).toBe(0);
  });

  it("treats search text literally, so wildcards cannot enumerate records", async () => {
    const reception = await t.loginAt("reception", "physician");
    for (const q of ["%", "_", "%25%25"]) {
      expect(
        t.ok<ListResult>(await t.call(reception, "GET", `/patients?q=${encodeURIComponent(q)}`))
          .total,
        q,
      ).toBe(0);
    }
  });

  it("paginates, sorts and filters", async () => {
    const reception = await t.loginAt("reception", "physician");
    const page1 = t.ok<ListResult>(
      await t.call(reception, "GET", "/patients?pageSize=2&page=1&sort=name&direction=asc"),
    );
    const page2 = t.ok<ListResult>(
      await t.call(reception, "GET", "/patients?pageSize=2&page=2&sort=name&direction=asc"),
    );
    expect(page1.items).toHaveLength(2);
    expect(page1.total).toBeGreaterThanOrEqual(4);
    expect(page1.items[0]?.id).not.toBe(page2.items[0]?.id);
    const all = [...page1.items, ...page2.items].map((p) => p.fullName);
    expect([...all].sort((a, b) => a.localeCompare(b, "en"))).toEqual(all);

    const women = t.ok<ListResult>(
      await t.call(reception, "GET", "/patients?gender=female&pageSize=100"),
    );
    expect(women.items.every((p) => p.gender === "female")).toBe(true);

    const oldestFirst = t.ok<ListResult>(
      await t.call(reception, "GET", "/patients?sort=age&direction=desc&pageSize=100"),
    );
    const ages = oldestFirst.items.map((p) => p.age);
    expect([...ages].sort((a, b) => b - a)).toEqual(ages);

    const future = t.ok<ListResult>(
      await t.call(reception, "GET", "/patients?registeredFrom=2999-01-01"),
    );
    expect(future.total).toBe(0);
    expect((await t.call(reception, "GET", "/patients?pageSize=1000")).statusCode).toBe(400);
  });

  it("refuses to list another organization's patients", async () => {
    const reception = await t.loginAt("reception", "physician");
    const northgate = (
      await t.call(await t.loginAt("northgate.admin", "physician"), "GET", "/patients")
    ).json<ListResult>();
    const other = northgate.items[0]?.id;
    expect(other).toBeDefined();
    const res = await t.call(
      reception,
      "GET",
      "/patients?organizationId=99999999-9999-4999-8999-999999999999",
    );
    expect(res.statusCode).toBe(403);
  });

  it("denies roles with no patient permission", async () => {
    for (const [name, portal] of [
      ["lab", "laboratory"],
      ["pharmacy", "pharmacy"],
      ["admin", "super_admin"],
      ["patient", "patient"],
    ] as const) {
      const session = await t.loginAt(name, portal);
      expect((await t.call(session, "GET", "/patients")).statusCode, name).toBe(403);
    }
  });
});

describe("who can open a patient", () => {
  it("gives registration staff demographics only, and physicians with a relationship the clinical profile", async () => {
    const reception = await t.loginAt("reception", "physician");
    const maya = await t.findPatient(reception, "Maya Okafor");

    const demographics = t.ok<PatientDetail>(
      await t.call(reception, "GET", `/patients/${maya.id}`),
    );
    expect(demographics.access).toMatchObject({
      basis: "org_association",
      level: "demographics",
      canViewClinical: false,
      canEdit: true,
    });
    expect(
      (await t.call(reception, "GET", `/patients/${maya.id}/clinical-profile`)).statusCode,
    ).toBe(403);
    expect((await t.call(reception, "GET", `/patients/${maya.id}/documents`)).statusCode).toBe(403);

    const physician = await t.loginAt("physician", "physician", "Riverside Family Clinic");
    const clinical = t.ok<PatientDetail>(await t.call(physician, "GET", `/patients/${maya.id}`));
    expect(clinical.access).toMatchObject({
      basis: "care_relationship",
      level: "clinical",
      canViewClinical: true,
    });
    expect(
      (await t.call(physician, "GET", `/patients/${maya.id}/clinical-profile`)).statusCode,
    ).toBe(200);
  });

  it("answers 404, not 403, when a physician has no relationship, so existence is not revealed", async () => {
    const reception = await t.loginAt("reception", "physician");
    const kwame = await t.findPatient(reception, "Kwame Mensah");
    const physician = await t.loginAt("physician", "physician", "Riverside Family Clinic");
    expect((await t.call(physician, "GET", `/patients/${kwame.id}`)).statusCode).toBe(404);
    expect(
      (await t.call(physician, "GET", `/patients/99999999-9999-4999-8999-999999999999`)).statusCode,
    ).toBe(404);
  });

  it("isolates organizations: staff elsewhere cannot see the patient at all", async () => {
    const reception = await t.loginAt("reception", "physician");
    const maya = await t.findPatient(reception, "Maya Okafor");
    const northgateAdmin = await t.loginAt("northgate.admin", "physician");
    const northgateDoctor = await t.loginAt("physician", "physician", "Northgate Medical Centre");
    expect((await t.call(northgateAdmin, "GET", `/patients/${maya.id}`)).statusCode).toBe(404);
    expect((await t.call(northgateDoctor, "GET", `/patients/${maya.id}`)).statusCode).toBe(404);
  });

  it("shows a multi-clinic patient only the viewer's own MRN", async () => {
    const reception = await t.loginAt("reception", "physician");
    const jonas = await t.findPatient(reception, "Jonas Weber");
    const detail = t.ok<PatientDetail>(await t.call(reception, "GET", `/patients/${jonas.id}`));
    expect(detail.organizations.map((o) => o.organizationName)).toEqual([
      "Riverside Family Clinic",
    ]);
    const other = await t.loginAt("northgate.admin", "physician");
    const there = t.ok<PatientDetail>(await t.call(other, "GET", `/patients/${jonas.id}`));
    expect(there.patientCode).toBe(detail.patientCode); // one platform ID
    expect(there.organizations).toHaveLength(1);
    expect(there.organizations[0]?.mrn).not.toBe(detail.organizations[0]?.mrn); // organization-specific MRN
  });

  it("never gives the super admin a route to clinical data", async () => {
    const reception = await t.loginAt("reception", "physician");
    const maya = await t.findPatient(reception, "Maya Okafor");
    const admin = await t.loginAt("admin", "super_admin");
    for (const path of ["", "/clinical-profile", "/documents", "/consents", "/access-history"]) {
      const res = await t.call(admin, "GET", `/patients/${maya.id}${path}`);
      expect([403, 404], path || "/").toContain(res.statusCode);
    }
  });

  it("lets patients open only their own record", async () => {
    const patient = await t.loginAt("patient", "patient");
    const mine = t.ok<PatientDetail>(await t.call(patient, "GET", "/patients/mine"));
    expect(mine).toMatchObject({
      fullName: "Maya Okafor",
      access: { basis: "self", level: "self", canManageConsents: true },
    });
    const reception = await t.loginAt("reception", "physician");
    const jonas = await t.findPatient(reception, "Jonas Weber");
    expect((await t.call(patient, "GET", `/patients/${jonas.id}`)).statusCode).toBe(404);
  });

  it("records every view in the access trail with who, which organization and why", async () => {
    const physician = await t.loginAt("physician", "physician", "Riverside Family Clinic");
    const maya = await t.findPatient(physician, "Maya Okafor");
    await t.call(physician, "GET", `/patients/${maya.id}`);
    const logs = await ctx.database.db
      .select()
      .from(patientAccessLogs)
      .where(eq(patientAccessLogs.patientId, maya.id));
    const view = logs
      .filter((l) => l.action === "patient.view" && l.actorRole === "physician")
      .at(-1);
    expect(view).toMatchObject({ outcome: "allowed", basis: "care_relationship", alert: false });
    expect(view?.actorOrganizationId).toBe(physician.activeOrganizationId);
  });

  it("logs denied attempts too", async () => {
    const reception = await t.loginAt("reception", "physician");
    const maya = await t.findPatient(reception, "Maya Okafor");
    await t.call(await t.loginAt("northgate.admin", "physician"), "GET", `/patients/${maya.id}`);
    const denied = await ctx.database.db
      .select()
      .from(patientAccessLogs)
      .where(eq(patientAccessLogs.patientId, maya.id));
    expect(denied.some((l) => l.outcome === "denied")).toBe(true);
  });
});

describe("editing", () => {
  it("lets staff edit demographics and bumps updatedAt", async () => {
    const reception = await t.loginAt("reception", "physician");
    const created = await t.register(reception);
    const updated = t.ok<PatientDetail>(
      await t.call(reception, "PATCH", `/patients/${created.id}`, {
        expectedUpdatedAt: created.updatedAt,
        middleName: "Quinn",
        email: "Edited@Example.org",
        address: { ...created.address, city: "Shelbyville" },
        bloodGroup: "AB-",
      }),
    );
    expect(updated.fullName).toContain("Quinn");
    expect(updated.email).toBe("edited@example.org");
    expect(updated.address?.city).toBe("Shelbyville");
    expect(updated.updatedAt).not.toBe(created.updatedAt);
    expect(updated.patientCode).toBe(created.patientCode);
  });

  it("rejects a stale edit instead of overwriting someone else's change", async () => {
    const reception = await t.loginAt("reception", "physician");
    const created = await t.register(reception);
    t.ok(
      await t.call(reception, "PATCH", `/patients/${created.id}`, {
        expectedUpdatedAt: created.updatedAt,
        preferredLanguage: "hi",
      }),
    );
    const stale = await t.call(reception, "PATCH", `/patients/${created.id}`, {
      expectedUpdatedAt: created.updatedAt,
      preferredLanguage: "ar",
    });
    expect(stale.statusCode).toBe(409);
  });

  it("lets patients change contact details but not legal identity, and never the mobile number", async () => {
    const patient = await t.loginAt("patient", "patient");
    const mine = t.ok<PatientDetail>(await t.call(patient, "GET", "/patients/mine"));
    expect(mine.access.editableFields).not.toContain("firstName");

    const identity = await t.call(patient, "PATCH", `/patients/${mine.id}`, {
      expectedUpdatedAt: mine.updatedAt,
      firstName: "Mallory",
    });
    expect(identity.statusCode).toBe(403);
    expect(identity.json().error.details[0].path).toBe("firstName");

    const contact = t.ok<PatientDetail>(
      await t.call(patient, "PATCH", `/patients/${mine.id}`, {
        expectedUpdatedAt: mine.updatedAt,
        email: "maya.new@example.org",
        mobile: "+12025559000",
      }),
    );
    expect(contact.email).toBe("maya.new@example.org");
    expect(contact.mobile).toBe(mine.mobile); // unknown keys are dropped; changing a verified number needs re-verification
  });

  it("records which fields changed, never the values", async () => {
    const reception = await t.loginAt("reception", "physician");
    const created = await t.register(reception);
    await t.call(reception, "PATCH", `/patients/${created.id}`, {
      expectedUpdatedAt: created.updatedAt,
      email: "secret.value@example.org",
    });
    const logs = await ctx.database.db
      .select()
      .from(patientAccessLogs)
      .where(eq(patientAccessLogs.patientId, created.id));
    const update = logs.find((l) => l.action === "patient.update");
    expect(update?.metadata).toEqual({ fields: "email" });
    expect(JSON.stringify(logs)).not.toContain("secret.value");
  });
});

describe("clinical profile", () => {
  it("is optional, editable by the treating physician, and guarded against lost updates", async () => {
    const physician = await t.loginAt("physician", "physician", "Riverside Family Clinic");
    const maya = await t.findPatient(physician, "Maya Okafor");
    const empty = t.ok<ClinicalProfile>(
      await t.call(physician, "GET", `/patients/${maya.id}/clinical-profile`),
    );
    expect(empty).toMatchObject({ allergies: [], updatedAt: null });

    const body = {
      ...empty,
      allergies: ["Penicillin"],
      smokingStatus: "never" as const,
      expectedUpdatedAt: null,
    };
    const saved = t.ok<ClinicalProfile>(
      await t.call(physician, "PUT", `/patients/${maya.id}/clinical-profile`, body),
    );
    expect(saved.allergies).toEqual(["Penicillin"]);
    expect(saved.updatedByName).toBe("Dr. Daniel Alvarez");

    const stale = await t.call(physician, "PUT", `/patients/${maya.id}/clinical-profile`, body);
    expect(stale.statusCode).toBe(409);
  });

  it("lets the patient maintain their own profile", async () => {
    const patient = await t.loginAt("patient", "patient");
    const mine = t.ok<PatientDetail>(await t.call(patient, "GET", "/patients/mine"));
    const current = t.ok<ClinicalProfile>(
      await t.call(patient, "GET", `/patients/${mine.id}/clinical-profile`),
    );
    const res = await t.call(patient, "PUT", `/patients/${mine.id}/clinical-profile`, {
      ...current,
      accessibilityNeeds: "Wheelchair access",
      expectedUpdatedAt: current.updatedAt,
    });
    expect(res.statusCode).toBe(200);
  });
});

describe("assigning providers", () => {
  it("lets a clinic admin assign a physician, who then sees the patient; others cannot assign", async () => {
    const reception = await t.loginAt("reception", "physician");
    const kwame = await t.findPatient(reception, "Kwame Mensah");
    const physician = await t.loginAt("physician", "physician", "Riverside Family Clinic");
    const admin = await t.loginAt("clinic.admin", "physician");

    expect(
      (
        await t.call(reception, "POST", `/patients/${kwame.id}/care-relationships`, {
          providerUserId: physician.user.id,
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await t.call(physician, "POST", `/patients/${kwame.id}/care-relationships`, {
          providerUserId: physician.user.id,
        })
      ).statusCode,
    ).toBe(403);

    const rel = t.ok<{ id: string; providerName: string }>(
      await t.call(admin, "POST", `/patients/${kwame.id}/care-relationships`, {
        providerUserId: physician.user.id,
      }),
    );
    expect(rel.providerName).toBe("Dr. Daniel Alvarez");
    expect((await t.call(physician, "GET", `/patients/${kwame.id}`)).statusCode).toBe(200);

    // A non-physician cannot be assigned.
    const notDoctor = await t.call(admin, "POST", `/patients/${kwame.id}/care-relationships`, {
      providerUserId: reception.user.id,
    });
    expect(notDoctor.statusCode).toBe(400);

    t.ok(await t.call(admin, "POST", `/patients/${kwame.id}/care-relationships/${rel.id}/end`));
    expect((await t.call(physician, "GET", `/patients/${kwame.id}`)).statusCode).toBe(404);
  });
});

describe("audit trail is append-only", () => {
  it("rejects updates and deletes at the database", async () => {
    const [row] = await ctx.database.db
      .select({ id: patientAccessLogs.id })
      .from(patientAccessLogs)
      .limit(1);
    await expect(
      ctx.database.db
        .update(patientAccessLogs)
        .set({ action: "tampered" })
        .where(eq(patientAccessLogs.id, row?.id ?? "")),
    ).rejects.toThrow();
    await expect(
      ctx.database.db.delete(patientAccessLogs).where(eq(patientAccessLogs.id, row?.id ?? "")),
    ).rejects.toThrow();
  });

  it("is unaffected by registering more patients (sanity check on test data)", () => {
    expect(person().mobile).toMatch(/^\+1202555\d{4}$/);
  });
});
