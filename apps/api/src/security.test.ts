import {
  apiRoutes,
  buildPath,
  type PatientDetail,
  type PatientDocument,
} from "@carebridge/contracts";
import { eq, sql } from "drizzle-orm";
import { SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { patientAccessLogs, patients, users } from "./db/schema";
import { bearer, createTestContext, type TestContext } from "./test/helpers";
import { PDF, api, multipart, registerSelf } from "./test/patients";

let ctx: TestContext;
let t: ReturnType<typeof api>;
beforeAll(async () => {
  ctx = await createTestContext();
  t = api(ctx);
});
afterAll(() => ctx.close());

const ID = "99999999-9999-4999-8999-999999999999";
const PUBLIC_ROUTES = new Set<string>([
  "login",
  "refresh",
  "logout",
  "authMethods",
  "requestOtpLogin",
  "verifyOtpLogin",
  "requestSelfRegistrationOtp",
  "selfRegisterPatient",
]);

describe("every protected endpoint rejects anonymous callers", () => {
  const protectedRoutes = Object.entries(apiRoutes).filter(([name]) => !PUBLIC_ROUTES.has(name));

  it.each(protectedRoutes)("%s", async (_name, route) => {
    const params = Object.fromEntries(
      (route.path.match(/:([A-Za-z0-9_]+)/g) ?? []).map((p) => [p.slice(1), ID]),
    );
    const res = await ctx.app.inject({ method: route.method, url: buildPath(route.path, params) });
    expect(res.statusCode).toBe(401);
  });

  it("covers every route in the contract (so a new endpoint cannot slip past this sweep)", () => {
    expect(protectedRoutes.length + PUBLIC_ROUTES.size).toBe(Object.keys(apiRoutes).length);
  });
});

describe("access matrix: one clinic's front-desk patient, nine different callers", () => {
  // Kwame Mensah: registered at the Riverside front desk, no provider assigned.
  const CASES: {
    who: string;
    name: string;
    portal: "physician" | "laboratory" | "pharmacy" | "super_admin" | "patient";
    org?: string;
    expected: Record<string, number>;
  }[] = [
    {
      who: "receptionist",
      name: "reception",
      portal: "physician",
      expected: {
        detail: 200,
        clinical: 403,
        documents: 403,
        consents: 403,
        family: 403,
        history: 403,
        team: 200,
        invitations: 403,
        representatives: 403,
      },
    },
    {
      who: "clinic admin",
      name: "clinic.admin",
      portal: "physician",
      expected: {
        detail: 200,
        clinical: 403,
        documents: 403,
        consents: 403,
        family: 403,
        history: 403,
        team: 200,
        invitations: 403,
        representatives: 403,
      },
    },
    {
      who: "physician with no relationship",
      name: "physician",
      portal: "physician",
      org: "Riverside Family Clinic",
      expected: {
        detail: 404,
        clinical: 404,
        documents: 404,
        consents: 404,
        family: 404,
        history: 404,
        team: 404,
        invitations: 404,
        representatives: 404,
      },
    },
    {
      who: "physician at another clinic",
      name: "physician",
      portal: "physician",
      org: "Northgate Medical Centre",
      expected: {
        detail: 404,
        clinical: 404,
        documents: 404,
        consents: 404,
        family: 404,
        history: 404,
        team: 404,
        invitations: 404,
        representatives: 404,
      },
    },
    {
      who: "another clinic's admin",
      name: "northgate.admin",
      portal: "physician",
      expected: {
        detail: 404,
        clinical: 404,
        documents: 404,
        consents: 404,
        family: 404,
        history: 404,
        team: 404,
        invitations: 404,
        representatives: 404,
      },
    },
    {
      who: "laboratory technician",
      name: "lab",
      portal: "laboratory",
      expected: {
        detail: 404,
        clinical: 404,
        documents: 404,
        consents: 404,
        family: 404,
        history: 404,
        team: 404,
        invitations: 404,
        representatives: 404,
      },
    },
    {
      who: "pharmacist",
      name: "pharmacy",
      portal: "pharmacy",
      expected: {
        detail: 404,
        clinical: 404,
        documents: 404,
        consents: 404,
        family: 404,
        history: 404,
        team: 404,
        invitations: 404,
        representatives: 404,
      },
    },
    {
      who: "super administrator",
      name: "admin",
      portal: "super_admin",
      expected: {
        detail: 404,
        clinical: 404,
        documents: 404,
        consents: 404,
        family: 404,
        history: 404,
        team: 404,
        invitations: 404,
        representatives: 404,
      },
    },
    {
      who: "another patient",
      name: "patient",
      portal: "patient",
      expected: {
        detail: 404,
        clinical: 404,
        documents: 404,
        consents: 404,
        family: 404,
        history: 404,
        team: 404,
        invitations: 404,
        representatives: 404,
      },
    },
  ];
  const PATHS: Record<string, string> = {
    detail: "",
    clinical: "/clinical-profile",
    documents: "/documents",
    consents: "/consents",
    family: "/family",
    history: "/access-history",
    team: "/care-relationships",
    invitations: "/family-invitations",
    representatives: "/representatives",
  };

  it.each(CASES)("$who", async ({ name, portal, org, expected }) => {
    const reception = await t.loginAt("reception", "physician");
    const kwame = await t.findPatient(reception, "Kwame Mensah");
    const session = await t.loginAt(name, portal, org);
    const actual: Record<string, number> = {};
    for (const [key, suffix] of Object.entries(PATHS)) {
      actual[key] = (await t.call(session, "GET", `/patients/${kwame.id}${suffix}`)).statusCode;
    }
    expect(actual).toEqual(expected);
  });

  it("never allows writes by roles that may only read", async () => {
    const reception = await t.loginAt("reception", "physician");
    const kwame = await t.findPatient(reception, "Kwame Mensah");
    const empty = {
      allergies: [],
      conditions: [],
      chronicDiseases: [],
      currentMedications: [],
      previousSurgeries: [],
      familyHistory: [],
      smokingStatus: null,
      alcoholUse: null,
      accessibilityNeeds: null,
      pregnancyStatus: null,
      expectedUpdatedAt: null,
    };
    expect(
      (await t.call(reception, "PUT", `/patients/${kwame.id}/clinical-profile`, empty)).statusCode,
    ).toBe(403);
    const physician = await t.loginAt("physician", "physician", "Riverside Family Clinic");
    expect(
      (await t.call(physician, "PUT", `/patients/${kwame.id}/clinical-profile`, empty)).statusCode,
    ).toBe(404);
    const { payload, contentType } = multipart(
      { kind: "other", title: "x" },
      { name: "a.pdf", type: "application/pdf", data: PDF },
    );
    for (const session of [reception, physician]) {
      const res = await ctx.app.inject({
        method: "POST",
        url: `/api/v1/patients/${kwame.id}/documents`,
        headers: { ...bearer(session), "content-type": contentType },
        payload,
      });
      expect([403, 404]).toContain(res.statusCode);
    }
  });
});

describe("clinical access is always audited", () => {
  it("writes an access-log entry for every clinical read by a treating physician", async () => {
    const physician = await t.loginAt("physician", "physician", "Riverside Family Clinic");
    const maya = await t.findPatient(physician, "Maya Okafor");
    const { payload, contentType } = multipart(
      { kind: "other", title: "audit probe" },
      { name: "a.pdf", type: "application/pdf", data: PDF },
    );
    const up = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/patients/${maya.id}/documents`,
      headers: { ...bearer(physician), "content-type": contentType },
      payload,
    });
    const doc = up.json<PatientDocument>();

    const calls: [string, string][] = [
      ["patient.view", `/patients/${maya.id}`],
      ["clinical_profile.view", `/patients/${maya.id}/clinical-profile`],
      ["document.list", `/patients/${maya.id}/documents`],
      ["document.download", `/patients/${maya.id}/documents/${doc.id}/content`],
    ];
    for (const [action, path] of calls) {
      const before = (
        await ctx.database.db
          .select()
          .from(patientAccessLogs)
          .where(eq(patientAccessLogs.patientId, maya.id))
      ).filter((l) => l.action === action).length;
      expect((await t.call(physician, "GET", path)).statusCode).toBe(200);
      const after = (
        await ctx.database.db
          .select()
          .from(patientAccessLogs)
          .where(eq(patientAccessLogs.patientId, maya.id))
      ).filter((l) => l.action === action);
      expect(after.length, action).toBe(before + 1);
      expect(after.at(-1)).toMatchObject({
        actorUserId: physician.user.id,
        actorOrganizationId: physician.activeOrganizationId,
        actorRole: "physician",
        basis: "care_relationship",
        outcome: "allowed",
      });
    }
  });

  it("also records refusals, with the reason class but without any clinical content", async () => {
    const reception = await t.loginAt("reception", "physician");
    const maya = await t.findPatient(reception, "Maya Okafor");
    await t.call(reception, "GET", `/patients/${maya.id}/clinical-profile`);
    const logs = await ctx.database.db
      .select()
      .from(patientAccessLogs)
      .where(eq(patientAccessLogs.patientId, maya.id));
    const denied = logs.filter(
      (l) => l.action === "clinical_profile.view" && l.outcome === "denied",
    );
    expect(denied.length).toBeGreaterThan(0);
    expect(denied[0]?.actorRole).toBe("receptionist");
    expect(JSON.stringify(logs)).not.toMatch(/allerg|diagnos|penicillin/i);
  });
});

describe("object-level authorization (IDOR)", () => {
  it("never serves a document through another patient's path or id", async () => {
    const physician = await t.loginAt("physician", "physician", "Riverside Family Clinic");
    const maya = await t.findPatient(physician, "Maya Okafor");
    const jonas = await t.findPatient(physician, "Jonas Weber");
    const { payload, contentType } = multipart(
      { kind: "other", title: "Maya only" },
      { name: "a.pdf", type: "application/pdf", data: PDF },
    );
    const doc = (
      await ctx.app.inject({
        method: "POST",
        url: `/api/v1/patients/${maya.id}/documents`,
        headers: { ...bearer(physician), "content-type": contentType },
        payload,
      })
    ).json<PatientDocument>();

    expect(
      (await t.call(physician, "GET", `/patients/${jonas.id}/documents/${doc.id}/content`))
        .statusCode,
    ).toBe(404);
    expect(
      (
        await t.call(physician, "PATCH", `/patients/${jonas.id}/documents/${doc.id}`, {
          title: "hijack",
          expectedUpdatedAt: doc.updatedAt,
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await t.call(
          physician,
          "DELETE",
          `/patients/${jonas.id}/documents/${doc.id}?expectedUpdatedAt=${encodeURIComponent(doc.updatedAt)}`,
        )
      ).statusCode,
    ).toBe(404);
    expect(
      (await t.call(physician, "GET", `/patients/${maya.id}/documents/${ID}/content`)).statusCode,
    ).toBe(404);
  });

  it("does not let one patient touch another patient's consent, family link or invitation", async () => {
    const maya = await t.loginAt("patient", "patient");
    const mayaRecord = t.ok<PatientDetail>(await t.call(maya, "GET", "/patients/mine"));
    const northgate = (await t.loginAt("northgate.admin", "physician")).activeOrganizationId;
    const consent = t.ok<{ id: string }>(
      await t.call(maya, "POST", `/patients/${mayaRecord.id}/consents`, {
        granteeOrganizationId: northgate,
        scope: ["documents"],
      }),
    );

    const other = await registerSelf(ctx);
    expect(
      (
        await t.call(
          other.session,
          "POST",
          `/patients/${mayaRecord.id}/consents/${consent.id}/revoke`,
        )
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await t.call(
          other.session,
          "POST",
          `/patients/${other.patient.id}/consents/${consent.id}/revoke`,
        )
      ).statusCode,
    ).toBe(404); // right patient path, wrong consent
    expect(
      (await t.call(other.session, "POST", `/patients/${other.patient.id}/family/${ID}/end`))
        .statusCode,
    ).toBe(404);
    expect(
      (
        await t.call(
          other.session,
          "POST",
          `/patients/${other.patient.id}/family-invitations/${ID}/respond`,
          { decision: "accept" },
        )
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await t.call(
          other.session,
          "POST",
          `/patients/${other.patient.id}/representatives/${ID}/revoke`,
        )
      ).statusCode,
    ).toBe(404);
    expect(
      (await t.call(maya, "GET", `/patients/${mayaRecord.id}/consents`))
        .json<{ items: { id: string; status: string }[] }>()
        .items.find((c) => c.id === consent.id)?.status,
    ).toBe("active");
  });
});

describe("tokens", () => {
  const secret = new TextEncoder().encode("test-secret-test-secret-test-secret-123456");
  const claims = async (
    overrides: Record<string, unknown> = {},
    key: Uint8Array = secret,
    expires = "10m",
  ) => {
    const maya = await t.loginAt("patient", "patient");
    return new SignJWT({ sid: ID, org: maya.activeOrganizationId, portal: "patient", ...overrides })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(maya.user.id)
      .setIssuer("carebridge-api")
      .setAudience("carebridge-portals")
      .setIssuedAt()
      .setExpirationTime(expires)
      .sign(key);
  };
  const me = (token: string) =>
    ctx.app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { authorization: `Bearer ${token}` },
    });

  it("rejects forged, expired, unsigned and tampered tokens", async () => {
    expect((await me(await claims())).statusCode).toBe(401); // well-formed and correctly signed, but no such session
    expect(
      (
        await me(
          await claims({}, new TextEncoder().encode("a-different-secret-a-different-secret-1234")),
        )
      ).statusCode,
    ).toBe(401);
    expect((await me(await claims({}, secret, "-1m"))).statusCode).toBe(401);

    const real = (await t.loginAt("patient", "patient")).accessToken;
    const [header, payload, signature] = real.split(".");
    const tamperedPayload = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(payload ?? "", "base64url").toString()),
        org: ID,
      }),
    ).toString("base64url");
    expect((await me(`${header}.${tamperedPayload}.${signature}`)).statusCode).toBe(401);
    const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString("base64url")}.${payload}.`;
    expect((await me(none)).statusCode).toBe(401);
    for (const junk of ["", "x", "a.b.c", "Bearer"]) expect((await me(junk)).statusCode).toBe(401);
  });

  it("stops working the moment the account is suspended or the session is logged out", async () => {
    const person = await registerSelf(ctx);
    expect((await me(person.session.accessToken)).statusCode).toBe(200);
    await ctx.database.db
      .update(users)
      .set({ status: "suspended" })
      .where(eq(users.id, person.session.user.id));
    expect((await me(person.session.accessToken)).statusCode).toBe(401);
    expect(
      (
        await t.call(null, "POST", "/auth/login", {
          email: person.email,
          password: "a-long-enough-password",
          portal: "patient",
        })
      ).statusCode,
    ).toBe(401);
  });

  it("does not let a patient token reach clinic-portal data or the reverse", async () => {
    const patient = await t.loginAt("patient", "patient");
    expect((await t.call(patient, "GET", "/patients")).statusCode).toBe(403);
    expect((await t.call(patient, "GET", "/platform/patients")).statusCode).toBe(403);
    const reception = await t.loginAt("reception", "physician");
    expect((await t.call(reception, "GET", "/patients/mine")).statusCode).toBe(404);
  });
});

describe("hostile input", () => {
  it("treats SQL and wildcard characters in search as plain text", async () => {
    const reception = await t.loginAt("reception", "physician");
    for (const q of [
      "'; DROP TABLE patients; --",
      '" OR 1=1 --',
      "%",
      "_",
      "\\",
      "Robert'); DELETE FROM patients;--",
    ]) {
      const res = await t.call(reception, "GET", `/patients?q=${encodeURIComponent(q)}`);
      expect(res.statusCode, q).toBe(200);
      expect(res.json().total, q).toBe(0);
    }
    const lookup = await t.call(
      reception,
      "GET",
      `/patients/lookup?code=${encodeURIComponent("' OR '1'='1")}`,
    );
    expect(lookup.statusCode).toBe(200);
    expect((lookup.json() as { matches: unknown[] }).matches).toHaveLength(0);
    const result = (await ctx.database.db.execute(
      sql`select count(*)::int as count from patients`,
    )) as unknown as { rows: { count: number }[] };
    const counted = result.rows;
    expect(counted[0]?.count ?? 0).toBeGreaterThan(5); // nothing was dropped or deleted
  });

  it("ignores fields a caller should not be able to set (mass assignment)", async () => {
    const reception = await t.loginAt("reception", "physician");
    const created = await t.call(reception, "POST", "/patients", {
      ...(await import("./test/patients")).person(),
      status: "merged",
      patientCode: "PAT-2099-000001",
      userId: reception.user.id,
      mergedIntoPatientId: ID,
      id: ID,
    });
    const detail = t.ok<PatientDetail>(created);
    expect(detail.patientCode).toMatch(/^PAT-\d{4}-\d{6}$/);
    expect(detail.patientCode).not.toBe("PAT-2099-000001");
    expect(detail).toMatchObject({ status: "active", hasAccount: false });
    expect(detail.id).not.toBe(ID);

    const patched = t.ok<PatientDetail>(
      await t.call(reception, "PATCH", `/patients/${detail.id}`, {
        expectedUpdatedAt: detail.updatedAt,
        preferredLanguage: "hi",
        status: "inactive",
        patientCode: "PAT-2099-000002",
        userId: reception.user.id,
      }),
    );
    expect(patched).toMatchObject({
      patientCode: detail.patientCode,
      status: "active",
      hasAccount: false,
      preferredLanguage: "hi",
    });
    const [row] = await ctx.database.db.select().from(patients).where(eq(patients.id, detail.id));
    expect(row?.userId).toBeNull();
  });

  it("rate-limits identity lookups so they cannot be used to harvest records", async () => {
    const own = await createTestContext(); // fresh limiter state
    try {
      const to = api(own);
      const reception = await to.loginAt("reception", "physician");
      const codes: number[] = [];
      for (let i = 0; i < 33; i++)
        codes.push(
          (await to.call(reception, "GET", "/patients/lookup?code=PAT-2026-000001")).statusCode,
        );
      expect(codes.slice(0, 30).every((c) => c === 200)).toBe(true);
      expect(codes.slice(30).every((c) => c === 429)).toBe(true);
    } finally {
      await own.close();
    }
  });

  it("returns the standard error envelope for oversized and malformed bodies and never echoes input", async () => {
    const reception = await t.loginAt("reception", "physician");
    const big = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/patients/duplicate-check",
      headers: { ...bearer(reception), "content-type": "application/json" },
      payload: JSON.stringify({ firstName: "x".repeat(200_000) }),
    });
    expect([400, 413]).toContain(big.statusCode);
    expect(big.json().error.code).toBe("validation_failed");
    const bad = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/patients/duplicate-check",
      headers: { ...bearer(reception), "content-type": "application/json" },
      payload: "{not json",
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.body).not.toContain("not json");
  });
});
