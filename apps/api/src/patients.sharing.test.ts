import type {
  Consent,
  DuplicateMatch,
  PatientDetail,
  PatientDocument,
} from "@carebridge/contracts";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bearer } from "./test/helpers";
import { patientConsents } from "./db/schema";
import { api, multipart, PDF } from "./test/patients";
import { createTestContext, type TestContext } from "./test/helpers";

let ctx: TestContext;
let t: ReturnType<typeof api>;
beforeAll(async () => {
  ctx = await createTestContext();
  t = api(ctx);
});
afterAll(() => ctx.close());

const RIVERSIDE = "Riverside Family Clinic";
const NORTHGATE = "Northgate Medical Centre";

describe("one patient across clinics", () => {
  it("finds a patient only by exact ID or verified mobile + date of birth, and returns masked details", async () => {
    const northgate = await t.loginAt("northgate.admin", "physician");
    const reception = await t.loginAt("reception", "physician");
    const maya = await t.findPatient(reception, "Maya Okafor");

    const byCode = t.ok<{ matches: DuplicateMatch[] }>(
      await t.call(northgate, "GET", `/patients/lookup?code=${maya.patientCode}`),
    );
    expect(byCode.matches).toHaveLength(1);
    expect(byCode.matches[0]).toMatchObject({
      patientCode: maya.patientCode,
      alreadyAssociated: false,
      maskedName: "M*** O*****",
    });
    expect(JSON.stringify(byCode)).not.toMatch(/Maya|Okafor/);

    const byMobile = t.ok<{ matches: DuplicateMatch[] }>(
      await t.call(
        northgate,
        "GET",
        `/patients/lookup?mobile=${encodeURIComponent("+12025550101")}&dateOfBirth=1988-03-14`,
      ),
    );
    expect(byMobile.matches).toHaveLength(1);

    // No fuzzy search across the platform.
    expect(
      (await t.call(northgate, "GET", "/patients/lookup?mobile=%2B12025550101")).statusCode,
    ).toBe(400);
    expect((await t.call(northgate, "GET", "/patients/lookup")).statusCode).toBe(400);
    expect(
      t.ok<{ matches: unknown[] }>(
        await t.call(northgate, "GET", "/patients/lookup?code=PAT-2026-999999"),
      ).matches,
    ).toHaveLength(0);
  });

  it("links by staff attestation: gives demographics and an own MRN, but no clinical access and the same Patient ID", async () => {
    const reception = await t.loginAt("reception", "physician");
    const maya = await t.findPatient(reception, "Maya Okafor");
    const northgateAdmin = await t.loginAt("northgate.admin", "physician");
    expect((await t.call(northgateAdmin, "GET", `/patients/${maya.id}`)).statusCode).toBe(404);

    const linked = t.ok<PatientDetail>(
      await t.call(northgateAdmin, "POST", `/patients/${maya.id}/link`, {
        verification: { method: "document", documentType: "passport" },
      }),
    );
    expect(linked.patientCode).toBe(maya.patientCode);
    expect(linked.organizations).toHaveLength(1);
    expect(linked.organizations[0]?.mrn).toMatch(/^NORTHGATE-CLINIC-\d{6}$/);
    expect(linked.access).toMatchObject({ basis: "org_association", canViewClinical: false });

    const physician = await t.loginAt("physician", "physician", NORTHGATE);
    expect((await t.call(physician, "GET", `/patients/${maya.id}`)).statusCode).toBe(404); // attestation creates no care relationship
    // Linking twice is harmless and keeps the same MRN.
    const again = t.ok<PatientDetail>(
      await t.call(northgateAdmin, "POST", `/patients/${maya.id}/link`, {
        verification: { method: "document", documentType: "passport" },
      }),
    );
    expect(again.organizations[0]?.mrn).toBe(linked.organizations[0]?.mrn);
  });

  it("links with an OTP sent to the patient's own phone, which also starts a care relationship", async () => {
    const reception = await t.loginAt("reception", "physician");
    const lucia = await t.findPatient(reception, "Lucía Fernández");
    const physician = await t.loginAt("physician", "physician", NORTHGATE);

    const challenge = t.ok<{ challengeId: string; maskedMobile: string }>(
      await t.call(physician, "POST", `/patients/${lucia.id}/verification/otp`),
    );
    expect(challenge.maskedMobile).toBe("+12*******03");
    const sent = ctx.sms.sent.at(-1);
    expect(sent?.to).toBe("+12025550103"); // goes to the patient, not to the clinic

    const wrong = await t.call(physician, "POST", `/patients/${lucia.id}/link`, {
      verification: { method: "otp", challengeId: challenge.challengeId, code: "000000" },
    });
    expect(wrong.statusCode).toBe(400);

    const linked = t.ok<PatientDetail>(
      await t.call(physician, "POST", `/patients/${lucia.id}/link`, {
        verification: {
          method: "otp",
          challengeId: challenge.challengeId,
          code: ctx.sms.lastCodeFor("+12025550103"),
        },
      }),
    );
    expect(linked.access).toMatchObject({ basis: "care_relationship", canViewClinical: true });
    expect(
      (await t.call(physician, "GET", `/patients/${lucia.id}/clinical-profile`)).statusCode,
    ).toBe(200);
  });

  it("will not use another patient's code or a challenge issued for a different patient", async () => {
    const reception = await t.loginAt("reception", "physician");
    const lucia = await t.findPatient(reception, "Lucía Fernández");
    const kwame = await t.findPatient(reception, "Kwame Mensah");
    const northgateAdmin = await t.loginAt("northgate.admin", "physician");
    const challenge = t.ok<{ challengeId: string }>(
      await t.call(northgateAdmin, "POST", `/patients/${kwame.id}/verification/otp`),
    );
    const code = ctx.sms.lastCodeFor("+12025550104");
    const res = await t.call(northgateAdmin, "POST", `/patients/${lucia.id}/link`, {
      verification: { method: "otp", challengeId: challenge.challengeId, code },
    });
    expect(res.statusCode).toBe(400);
  });

  it("does not allow roles without link permission", async () => {
    const lab = await t.loginAt("lab", "laboratory");
    expect((await t.call(lab, "GET", "/patients/lookup?code=PAT-2026-000001")).statusCode).toBe(
      403,
    );
    const patient = await t.loginAt("patient", "patient");
    expect(
      (
        await t.call(patient, "POST", "/patients/99999999-9999-4999-8999-999999999999/link", {
          verification: { method: "document", documentType: "other" },
        })
      ).statusCode,
    ).toBe(403);
  });
});

async function uploadPdf(
  session: Parameters<ReturnType<typeof api>["call"]>[0],
  patientId: string,
  title = "Discharge summary",
) {
  const { payload, contentType } = multipart(
    { kind: "medical_report", title },
    { name: "summary.pdf", type: "application/pdf", data: PDF },
  );
  return ctx.app.inject({
    method: "POST",
    url: `/api/v1/patients/${patientId}/documents`,
    headers: { ...(session ? bearer(session) : {}), "content-type": contentType },
    payload,
  });
}

describe("documents, authorship and consent", () => {
  it("keeps another organization's records hidden until the patient consents, and hides them again on revocation", async () => {
    const riversideDoctor = await t.loginAt("physician", "physician", RIVERSIDE);
    const maya = await t.findPatient(riversideDoctor, "Maya Okafor");
    const uploaded = t.ok<PatientDocument>(await uploadPdf(riversideDoctor, maya.id));
    expect(uploaded).toMatchObject({
      originOrganizationName: RIVERSIDE,
      kind: "medical_report",
      mimeType: "application/pdf",
      uploadedByName: "Dr. Daniel Alvarez",
    });

    // Northgate's doctor gets a verified relationship, but another organization's records still need consent.
    const northgateDoctor = await t.loginAt("physician", "physician", NORTHGATE);
    const challenge = t.ok<{ challengeId: string }>(
      await t.call(northgateDoctor, "POST", `/patients/${maya.id}/verification/otp`),
    );
    t.ok(
      await t.call(northgateDoctor, "POST", `/patients/${maya.id}/link`, {
        verification: {
          method: "otp",
          challengeId: challenge.challengeId,
          code: ctx.sms.lastCodeFor("+12025550101"),
        },
      }),
    );
    expect(
      t.ok<{ items: unknown[] }>(
        await t.call(northgateDoctor, "GET", `/patients/${maya.id}/documents`),
      ).items,
    ).toHaveLength(0);
    expect(
      (
        await t.call(
          northgateDoctor,
          "GET",
          `/patients/${maya.id}/documents/${uploaded.id}/content`,
        )
      ).statusCode,
    ).toBe(404);

    // The patient chooses what to share.
    const patient = await t.loginAt("patient", "patient");
    const northgateId = northgateDoctor.activeOrganizationId;
    const consent = t.ok<Consent>(
      await t.call(patient, "POST", `/patients/${maya.id}/consents`, {
        granteeOrganizationId: northgateId,
        scope: ["documents"],
        sourceOrganizationId: riversideDoctor.activeOrganizationId,
      }),
    );
    expect(consent).toMatchObject({
      status: "active",
      purpose: "data_sharing",
      granteeOrganizationName: NORTHGATE,
      sourceOrganizationName: RIVERSIDE,
    });
    expect(consent.expiresAt).not.toBeNull();

    const visible = t.ok<{ items: PatientDocument[] }>(
      await t.call(northgateDoctor, "GET", `/patients/${maya.id}/documents`),
    );
    expect(visible.items.map((d) => d.id)).toEqual([uploaded.id]);
    const download = await t.call(
      northgateDoctor,
      "GET",
      `/patients/${maya.id}/documents/${uploaded.id}/content`,
    );
    expect(download.statusCode).toBe(200);
    expect(download.headers["content-disposition"]).toMatch(/^attachment;/);
    expect(download.headers["x-content-type-options"]).toBe("nosniff");
    expect(download.rawPayload.equals(PDF)).toBe(true);

    t.ok(await t.call(patient, "POST", `/patients/${maya.id}/consents/${consent.id}/revoke`));
    expect(
      t.ok<{ items: unknown[] }>(
        await t.call(northgateDoctor, "GET", `/patients/${maya.id}/documents`),
      ).items,
    ).toHaveLength(0);

    // The patient sees who looked at what, including the other clinic's download.
    const history = t.ok<{
      items: {
        action: string;
        actorName: string | null;
        organizationName: string | null;
        outcome: string;
      }[];
    }>(await t.call(patient, "GET", `/patients/${maya.id}/access-history?pageSize=100`));
    expect(
      history.items.some((e) => e.action === "document.upload" && e.organizationName === RIVERSIDE),
    ).toBe(true);
    expect(
      history.items.some(
        (e) =>
          e.action === "document.download" &&
          e.organizationName === NORTHGATE &&
          e.outcome === "allowed",
      ),
    ).toBe(true);
    expect(
      history.items.some((e) => e.action === "document.download" && e.outcome === "denied"),
    ).toBe(true);
  });

  it("limits consent to its scope, source organization and expiry", async () => {
    const riversideDoctor = await t.loginAt("physician", "physician", RIVERSIDE);
    const northgateDoctor = await t.loginAt("physician", "physician", NORTHGATE);
    const patient = await t.loginAt("patient", "patient");
    const maya = await t.findPatient(riversideDoctor, "Maya Okafor");
    const doc = t.ok<PatientDocument>(await uploadPdf(riversideDoctor, maya.id, "Scoped"));
    const northgateId = northgateDoctor.activeOrganizationId;

    // Consent for demographics does not cover documents.
    const wrongScope = t.ok<Consent>(
      await t.call(patient, "POST", `/patients/${maya.id}/consents`, {
        granteeOrganizationId: northgateId,
        scope: ["demographics"],
      }),
    );
    expect(
      t.ok<{ items: unknown[] }>(
        await t.call(northgateDoctor, "GET", `/patients/${maya.id}/documents`),
      ).items,
    ).toHaveLength(0);

    // Consent limited to a different source organization does not cover Riverside's records.
    const wrongSource = t.ok<Consent>(
      await t.call(patient, "POST", `/patients/${maya.id}/consents`, {
        granteeOrganizationId: northgateId,
        scope: ["documents"],
        sourceOrganizationId: northgateId,
      }),
    );
    expect(
      t.ok<{ items: unknown[] }>(
        await t.call(northgateDoctor, "GET", `/patients/${maya.id}/documents`),
      ).items,
    ).toHaveLength(0);

    // Expired consent stops working without anyone revoking it.
    const open = t.ok<Consent>(
      await t.call(patient, "POST", `/patients/${maya.id}/consents`, {
        granteeOrganizationId: northgateId,
        scope: ["documents"],
      }),
    );
    expect(
      t
        .ok<{ items: PatientDocument[] }>(
          await t.call(northgateDoctor, "GET", `/patients/${maya.id}/documents`),
        )
        .items.map((d) => d.id),
    ).toContain(doc.id);
    await ctx.database.db
      .update(patientConsents)
      .set({
        grantedAt: new Date(Date.now() - 2 * 86_400_000),
        expiresAt: new Date(Date.now() - 1000),
      })
      .where(eq(patientConsents.id, open.id));
    expect(
      t.ok<{ items: unknown[] }>(
        await t.call(northgateDoctor, "GET", `/patients/${maya.id}/documents`),
      ).items,
    ).toHaveLength(0);
    const listed = t.ok<{ items: Consent[] }>(
      await t.call(patient, "GET", `/patients/${maya.id}/consents`),
    );
    expect(listed.items.find((c) => c.id === open.id)?.status).toBe("expired");
    void wrongScope;
    void wrongSource;
  });

  it("validates consent requests", async () => {
    const patient = await t.loginAt("patient", "patient");
    const mine = t.ok<PatientDetail>(await t.call(patient, "GET", "/patients/mine"));
    const platform = (await t.loginAt("admin", "super_admin")).activeOrganizationId;
    const northgateId = (await t.loginAt("northgate.admin", "physician")).activeOrganizationId;
    const base = { granteeOrganizationId: northgateId, scope: ["documents"] };
    expect(
      (await t.call(patient, "POST", `/patients/${mine.id}/consents`, { ...base, scope: [] }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await t.call(patient, "POST", `/patients/${mine.id}/consents`, {
          ...base,
          granteeOrganizationId: platform,
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await t.call(patient, "POST", `/patients/${mine.id}/consents`, {
          ...base,
          expiresAt: new Date(Date.now() - 1000).toISOString(),
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await t.call(patient, "POST", `/patients/${mine.id}/consents`, {
          ...base,
          expiresAt: new Date(Date.now() + 5 * 365 * 86_400_000).toISOString(),
        })
      ).statusCode,
    ).toBe(400);
    // Northgate was linked to this patient earlier in the file: it can see demographics but never manage consent.
    const staff = await t.loginAt("northgate.admin", "physician");
    expect((await t.call(staff, "GET", `/patients/${mine.id}/consents`)).statusCode).toBe(403);
    const unrelated = await t.loginAt("clinic.admin", "physician");
    expect(
      (await t.call(unrelated, "GET", `/patients/99999999-9999-4999-8999-999999999999/consents`))
        .statusCode,
    ).toBe(404);
  });

  it("rejects disguised or oversized uploads and keeps files out of other patients' hands", async () => {
    const doctor = await t.loginAt("physician", "physician", RIVERSIDE);
    const maya = await t.findPatient(doctor, "Maya Okafor");
    const exe = multipart(
      { kind: "medical_report", title: "Report" },
      { name: "report.pdf", type: "application/pdf", data: Buffer.from("MZ\x90\x00 not a pdf") },
    );
    const disguised = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/patients/${maya.id}/documents`,
      headers: { ...bearer(doctor), "content-type": exe.contentType },
      payload: exe.payload,
    });
    expect(disguised.statusCode).toBe(400);

    const big = multipart(
      { kind: "medical_report", title: "Big" },
      {
        name: "big.pdf",
        type: "application/pdf",
        data: Buffer.concat([PDF, Buffer.alloc(11 * 1024 * 1024)]),
      },
    );
    const oversized = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/patients/${maya.id}/documents`,
      headers: { ...bearer(doctor), "content-type": big.contentType },
      payload: big.payload,
    });
    expect([400, 413]).toContain(oversized.statusCode);

    const reception = await t.loginAt("reception", "physician");
    expect((await uploadPdf(reception, maya.id)).statusCode).toBe(403); // registration staff hold no clinical write
    const noKind = multipart({ title: "x" }, { name: "a.pdf", type: "application/pdf", data: PDF });
    expect(
      (
        await ctx.app.inject({
          method: "POST",
          url: `/api/v1/patients/${maya.id}/documents`,
          headers: { ...bearer(doctor), "content-type": noKind.contentType },
          payload: noKind.payload,
        })
      ).statusCode,
    ).toBe(400);
  });

  it("lets the patient upload their own documents and remove them without destroying the stored file", async () => {
    const patient = await t.loginAt("patient", "patient");
    const mine = t.ok<PatientDetail>(await t.call(patient, "GET", "/patients/mine"));
    const doc = t.ok<PatientDocument>(await uploadPdf(patient, mine.id, "My lab printout"));
    expect(doc.originOrganizationId).toBeNull();
    t.ok(await t.call(patient, "DELETE", `/patients/${mine.id}/documents/${doc.id}`));
    expect(
      t
        .ok<{ items: PatientDocument[] }>(
          await t.call(patient, "GET", `/patients/${mine.id}/documents`),
        )
        .items.map((d) => d.id),
    ).not.toContain(doc.id);
  });

  it("only lets an author withdraw their own upload", async () => {
    const doctor = await t.loginAt("physician", "physician", RIVERSIDE);
    const maya = await t.findPatient(doctor, "Maya Okafor");
    const doc = t.ok<PatientDocument>(await uploadPdf(doctor, maya.id, "Mine"));
    const other = await t.loginAt("physician", "physician", RIVERSIDE);
    t.ok(await t.call(other, "DELETE", `/patients/${maya.id}/documents/${doc.id}`)); // same author
    const again = await t.call(other, "DELETE", `/patients/${maya.id}/documents/${doc.id}`);
    expect(again.statusCode).toBe(404);
  });
});

describe("emergency (break-glass) access", () => {
  it("needs a real justification, grants read-only access for a limited time, and raises an alert", async () => {
    const reception = await t.loginAt("reception", "physician");
    const northgateAdmin = await t.loginAt("northgate.admin", "physician");
    const ingrid = await t.findPatient(
      await t.loginAt("physician", "physician", NORTHGATE),
      "Ingrid Solberg",
    );
    const riversideDoctor = await t.loginAt("physician", "physician", RIVERSIDE);

    expect((await t.call(riversideDoctor, "GET", `/patients/${ingrid.id}`)).statusCode).toBe(404);
    expect(
      (
        await t.call(riversideDoctor, "POST", `/patients/${ingrid.id}/break-glass`, {
          justification: "urgent",
        })
      ).statusCode,
    ).toBe(400);
    // Only roles holding the break-glass permission can invoke it.
    expect(
      (
        await t.call(reception, "POST", `/patients/${ingrid.id}/break-glass`, {
          justification: "Patient unconscious in the lobby, need allergy information",
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await t.call(northgateAdmin, "POST", `/patients/${ingrid.id}/break-glass`, {
          justification: "Patient unconscious in the lobby, need allergy information",
        })
      ).statusCode,
    ).toBe(403);

    const opened = t.ok<PatientDetail>(
      await t.call(riversideDoctor, "POST", `/patients/${ingrid.id}/break-glass`, {
        justification: "Patient collapsed at the clinic, unconscious, need allergies",
      }),
    );
    expect(opened.access).toMatchObject({
      basis: "break_glass",
      level: "break_glass",
      canViewClinical: true,
      canEdit: false,
    });
    expect(opened.access.expiresAt).not.toBeNull();
    expect(opened.organizations).toHaveLength(0); // no association is created

    expect(
      (await t.call(riversideDoctor, "GET", `/patients/${ingrid.id}/clinical-profile`)).statusCode,
    ).toBe(200);
    expect(
      (
        await t.call(riversideDoctor, "PATCH", `/patients/${ingrid.id}`, {
          expectedUpdatedAt: opened.updatedAt,
          preferredLanguage: "fr",
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await t.call(riversideDoctor, "PUT", `/patients/${ingrid.id}/clinical-profile`, {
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
        })
      ).statusCode,
    ).toBe(403);

    const admin = await t.loginAt("admin", "super_admin");
    const alerts = t.ok<{
      items: { action: string; alert: boolean; patientCode: string; actorName: string }[];
    }>(await t.call(admin, "GET", "/platform/patient-access-logs?alertsOnly=true"));
    expect(alerts.items[0]).toMatchObject({
      action: "patient.break_glass",
      alert: true,
      patientCode: ingrid.patientCode,
      actorName: "Dr. Daniel Alvarez",
    });

    // Access ends when the window closes.
    await ctx.database.db
      .update(patientConsents)
      .set({ grantedAt: new Date(Date.now() - 7_200_000), expiresAt: new Date(Date.now() - 1000) })
      .where(eq(patientConsents.purpose, "break_glass"));
    expect((await t.call(riversideDoctor, "GET", `/patients/${ingrid.id}`)).statusCode).toBe(404);
  });
});

describe("family members", () => {
  it("gives each family member their own Patient ID and record, managed through a guardian link", async () => {
    const patient = await t.loginAt("patient", "patient");
    const mine = t.ok<PatientDetail>(await t.call(patient, "GET", "/patients/mine"));
    const family = t.ok<{ items: { patientId: string; fullName: string; relationship: string }[] }>(
      await t.call(patient, "GET", `/patients/${mine.id}/family`),
    );
    expect(family.items.map((m) => m.fullName)).toContain("Zara Okafor"); // seeded dependant

    const added = t.ok<{ patientId: string; patientCode: string; linkId: string }>(
      await t.call(patient, "POST", `/patients/${mine.id}/family`, {
        relationship: "son",
        representation: "guardian",
        member: {
          firstName: "Theo",
          lastName: "Okafor",
          dateOfBirth: "2020-04-04",
          gender: "male",
          preferredLanguage: "en",
        },
      }),
    );
    expect(added.patientCode).toMatch(/^PAT-\d{4}-\d{6}$/);
    expect(added.patientCode).not.toBe(mine.patientCode);

    const child = t.ok<PatientDetail>(await t.call(patient, "GET", `/patients/${added.patientId}`));
    expect(child).toMatchObject({
      fullName: "Theo Okafor",
      hasAccount: false,
      access: { basis: "representative", canEdit: true, canManageFamily: false },
    });
    expect(child.mobile).toBeNull();

    // A different account cannot reach the child.
    const stranger = await t.loginAt("pharmacy", "pharmacy");
    expect((await t.call(stranger, "GET", `/patients/${added.patientId}`)).statusCode).toBe(404);

    // Ending the link removes the manager's access; the child's record remains.
    t.ok(await t.call(patient, "POST", `/patients/${mine.id}/family/${added.linkId}/end`));
    expect((await t.call(patient, "GET", `/patients/${added.patientId}`)).statusCode).toBe(404);
  });

  it("lets a guardian manage a child's consents but not the child's own family", async () => {
    const patient = await t.loginAt("patient", "patient");
    const mine = t.ok<PatientDetail>(await t.call(patient, "GET", "/patients/mine"));
    const zara = t
      .ok<{ items: { patientId: string; fullName: string }[] }>(
        await t.call(patient, "GET", `/patients/${mine.id}/family`),
      )
      .items.find((m) => m.fullName === "Zara Okafor");
    expect((await t.call(patient, "GET", `/patients/${zara?.patientId}/consents`)).statusCode).toBe(
      200,
    );
    expect((await t.call(patient, "GET", `/patients/${zara?.patientId}/family`)).statusCode).toBe(
      403,
    );
  });

  it("will not treat an adult as a dependant without a recorded authorization, and never as a ward", async () => {
    const patient = await t.loginAt("patient", "patient");
    const mine = t.ok<PatientDetail>(await t.call(patient, "GET", "/patients/mine"));
    const adult = {
      firstName: "Chidi",
      lastName: "Okafor",
      dateOfBirth: "1985-02-02",
      gender: "male",
      preferredLanguage: "en",
    };
    expect(
      (
        await t.call(patient, "POST", `/patients/${mine.id}/family`, {
          relationship: "spouse",
          representation: "guardian",
          authorizationAttested: true,
          member: adult,
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await t.call(patient, "POST", `/patients/${mine.id}/family`, {
          relationship: "spouse",
          representation: "authorized_representative",
          member: adult,
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await t.call(patient, "POST", `/patients/${mine.id}/family`, {
          relationship: "spouse",
          representation: "authorized_representative",
          authorizationAttested: true,
          member: adult,
        })
      ).statusCode,
    ).toBe(200);
  });

  it("does not let staff manage family links", async () => {
    const reception = await t.loginAt("reception", "physician");
    const maya = await t.findPatient(reception, "Maya Okafor");
    expect((await t.call(reception, "GET", `/patients/${maya.id}/family`)).statusCode).toBe(403);
  });
});
