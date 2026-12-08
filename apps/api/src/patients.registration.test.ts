import type { DuplicateMatch, PatientDetail } from "@carebridge/contracts";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { patientConsents, patients } from "./db/schema";
import { classifyMatch, namesSimilar } from "./modules/patients/duplicates";
import { normalizeIdentifier } from "./modules/patients/identity";
import { api, person } from "./test/patients";
import { createTestContext, type TestContext } from "./test/helpers";

let ctx: TestContext;
let t: ReturnType<typeof api>;
beforeAll(async () => {
  ctx = await createTestContext();
  t = api(ctx);
});
afterAll(() => ctx.close());

describe("registration and identifiers", () => {
  it("creates a patient with a permanent Patient ID and an organization MRN", async () => {
    const reception = await t.loginAt("reception", "physician");
    const sentBefore = ctx.sms.sent.length;
    const patient = await t.register(reception);

    expect(patient.patientCode).toMatch(/^PAT-\d{4}-\d{6}$/);
    expect(patient.organizations).toHaveLength(1);
    expect(patient.organizations[0]?.mrn).toMatch(/^RIVERSIDE-CLINIC-\d{6}$/);
    expect(patient.access).toMatchObject({
      basis: "org_association",
      level: "demographics",
      canViewClinical: false,
    });
    expect(patient.hasAccount).toBe(false);
    expect(patient.mobileVerified).toBe(false);
    // Unverified numbers are not texted.
    expect(ctx.sms.sent.length).toBe(sentBefore);
  });

  it("keeps the Patient ID separate from the MRN and never reuses either, even under concurrency", async () => {
    const reception = await t.loginAt("reception", "physician");
    const created = await Promise.all(Array.from({ length: 5 }, () => t.register(reception)));
    expect(new Set(created.map((p) => p.patientCode)).size).toBe(5);
    expect(new Set(created.map((p) => p.organizations[0]?.mrn)).size).toBe(5);
    for (const p of created) expect(p.patientCode).not.toBe(p.organizations[0]?.mrn);
  });

  it("verifies the mobile with a one-time code, texts the patient, and refuses reuse or wrong codes", async () => {
    const reception = await t.loginAt("reception", "physician");
    const data = person();
    const challenge = t.ok<{ challengeId: string }>(
      await t.call(reception, "POST", "/patients/otp", { mobile: data.mobile }),
    );
    const code = ctx.sms.lastCodeFor(data.mobile);

    const wrong = await t.call(reception, "POST", "/patients", {
      ...data,
      mobileVerification: {
        challengeId: challenge.challengeId,
        code: code === "000000" ? "111111" : "000000",
      },
    });
    expect(wrong.statusCode).toBe(400);

    const created = t.ok<PatientDetail>(
      await t.call(reception, "POST", "/patients", {
        ...data,
        mobileVerification: { challengeId: challenge.challengeId, code },
      }),
    );
    expect(created.mobileVerified).toBe(true);
    const text = ctx.sms.sent.at(-1);
    expect(text?.to).toBe(data.mobile);
    expect(text?.message).toContain(created.patientCode);

    const again = await t.call(reception, "POST", "/patients", {
      ...person(),
      mobile: data.mobile,
      mobileVerification: { challengeId: challenge.challengeId, code },
    });
    expect(again.statusCode).toBe(400); // already used
  });

  it("locks a challenge after too many wrong guesses", async () => {
    const reception = await t.loginAt("reception", "physician");
    const data = person();
    const { challengeId } = t.ok<{ challengeId: string }>(
      await t.call(reception, "POST", "/patients/otp", { mobile: data.mobile }),
    );
    const real = ctx.sms.lastCodeFor(data.mobile);
    const bad = real === "123456" ? "654321" : "123456";
    for (let i = 0; i < 5; i++) {
      await t.call(reception, "POST", "/patients", {
        ...data,
        mobileVerification: { challengeId, code: bad },
      });
    }
    const final = await t.call(reception, "POST", "/patients", {
      ...data,
      mobileVerification: { challengeId, code: real },
    });
    expect(final.statusCode).toBe(400);
  });

  it("gives physicians a care relationship when they register, but not receptionists", async () => {
    const physician = await t.loginAt("physician", "physician", "Riverside Family Clinic");
    const reception = await t.loginAt("reception", "physician");
    const byDoctor = await t.register(physician);
    const byReception = await t.register(reception);

    const doctorList = t.ok<{ items: { id: string }[] }>(
      await t.call(physician, "GET", "/patients?pageSize=100"),
    );
    expect(doctorList.items.map((p) => p.id)).toContain(byDoctor.id);
    expect(doctorList.items.map((p) => p.id)).not.toContain(byReception.id);
    expect(byDoctor.access).toMatchObject({ basis: "care_relationship", canViewClinical: true });
  });

  it("rejects invalid input with field paths", async () => {
    const reception = await t.loginAt("reception", "physician");
    const res = await t.call(
      reception,
      "POST",
      "/patients",
      person({ dateOfBirth: "2999-01-01", mobile: "12345", privacyNoticeAcknowledged: false }),
    );
    expect(res.statusCode).toBe(400);
    const paths = res.json().error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(
      expect.arrayContaining(["dateOfBirth", "mobile", "privacyNoticeAcknowledged"]),
    );
  });

  it("normalizes international numbers", async () => {
    const reception = await t.loginAt("reception", "physician");
    const p = await t.register(reception, { mobile: "+44 (7700) 900-123" });
    expect(p.mobile).toBe("+447700900123");
  });

  it("denies roles without registration permission", async () => {
    const lab = await t.loginAt("lab", "laboratory");
    expect((await t.call(lab, "POST", "/patients", person())).statusCode).toBe(403);
    const patient = await t.loginAt("patient", "patient");
    expect((await t.call(patient, "POST", "/patients", person())).statusCode).toBe(403);
  });
});

describe("Aadhaar and ABHA handling", () => {
  it("refuses anything shaped like an Aadhaar number, however it is typed", async () => {
    const reception = await t.loginAt("reception", "physician");
    for (const value of ["123456789012", "1234 5678 9012", "1234-5678-9012"]) {
      const res = await t.call(
        reception,
        "POST",
        "/patients",
        person({ identifiers: [{ type: "national_id", value }] }),
      );
      expect(res.statusCode, value).toBe(400);
      expect(res.json().error.details[0].message).toMatch(/Aadhaar/);
    }
    expect(() => normalizeIdentifier({ type: "other" as never, value: "123456789012" })).toThrow();
  });

  it("also blocks Aadhaar-shaped values at the database, for code paths that skip validation", async () => {
    const [p] = await ctx.database.db.select({ id: patients.id }).from(patients).limit(1);
    await expect(
      ctx.database.db.execute(
        sql`insert into patient_identifiers (patient_id, type, issuer, value, value_normalized) values (${p?.id}, 'national_id', '', 'x', '123456789012')`,
      ),
    ).rejects.toThrow();
  });

  it("requires explicit consent to link ABHA, records it, and masks the number for staff", async () => {
    const reception = await t.loginAt("reception", "physician");
    const without = await t.call(
      reception,
      "POST",
      "/patients",
      person({ identifiers: [{ type: "abha_id", value: "91-1234-5678-9012" }] }),
    );
    expect(without.statusCode).toBe(400);

    const created = await t.register(reception, {
      identifiers: [{ type: "abha_id", value: "91-1234-5678-9012", consentConfirmed: true }],
    });
    const abha = created.identifiers.find((i) => i.type === "abha_id");
    expect(abha?.value).toBe("••••9012");
    const consents = await ctx.database.db
      .select()
      .from(patientConsents)
      .where(eq(patientConsents.patientId, created.id));
    expect(consents.map((c) => c.purpose).sort()).toEqual(["abha_linking", "privacy_notice"]);
  });

  it("does not let the same identifier attach to two patients, without saying whose it is", async () => {
    const reception = await t.loginAt("reception", "physician");
    const identifiers = [{ type: "passport", value: "P1234567", issuer: "IN" }];
    await t.register(reception, { identifiers });
    const second = await t.call(reception, "POST", "/patients", person({ identifiers }));
    expect(second.statusCode).toBe(409);
    expect(second.body).not.toMatch(/PAT-/);
  });
});

describe("immutability", () => {
  it("never lets the Patient ID or row id change", async () => {
    const [p] = await ctx.database.db.select({ id: patients.id }).from(patients).limit(1);
    await expect(
      ctx.database.db
        .update(patients)
        .set({ patientCode: "PAT-2099-000001" })
        .where(eq(patients.id, p?.id ?? "")),
    ).rejects.toThrow();
  });

  it("never lets a patient be deleted", async () => {
    const [p] = await ctx.database.db.select({ id: patients.id }).from(patients).limit(1);
    await expect(
      ctx.database.db.delete(patients).where(eq(patients.id, p?.id ?? "")),
    ).rejects.toThrow();
  });
});

describe("duplicate detection", () => {
  it("warns on a verified mobile + date of birth + similar name, with masked details", async () => {
    const reception = await t.loginAt("reception", "physician");
    const res = t.ok<{ matches: DuplicateMatch[] }>(
      await t.call(reception, "POST", "/patients/duplicate-check", {
        firstName: "Maia", // spelling variant
        lastName: "Okafor",
        dateOfBirth: "1988-03-14",
        mobile: "+12025550101",
      }),
    );
    expect(res.matches).toHaveLength(1);
    const match = res.matches[0] as DuplicateMatch;
    expect(match.confidence).toBe("high");
    expect(match.reasons).toEqual(expect.arrayContaining(["mobile", "date_of_birth", "name"]));
    expect(match.maskedName).toBe("M*** O*****");
    expect(match.maskedMobile).toBe("+12*******01");
    expect(JSON.stringify(match)).not.toMatch(/Maya|Okafor|20255501/);
  });

  it("blocks registration of a likely duplicate until staff confirm it is a different person, then records why", async () => {
    const reception = await t.loginAt("reception", "physician");
    const dup = person({
      firstName: "Maya",
      lastName: "Okafor",
      dateOfBirth: "1988-03-14",
      mobile: "+12025550101",
    });

    const blocked = await t.call(reception, "POST", "/patients", dup);
    expect(blocked.statusCode).toBe(409);

    const tooShort = await t.call(reception, "POST", "/patients", {
      ...dup,
      duplicateReview: { confirmedDistinct: true, reason: "no" },
    });
    expect(tooShort.statusCode).toBe(400);

    const allowed = await t.call(reception, "POST", "/patients", {
      ...dup,
      duplicateReview: {
        confirmedDistinct: true,
        reason: "Patient is the cousin, different person, ID checked",
      },
    });
    expect(allowed.statusCode).toBe(200);
  });

  it("ignores weak evidence: shared surname, shared phone alone, or an unverified phone", async () => {
    const reception = await t.loginAt("reception", "physician");
    const probe = async (body: Record<string, unknown>) =>
      t.ok<{ matches: DuplicateMatch[] }>(
        await t.call(reception, "POST", "/patients/duplicate-check", {
          firstName: "Zed",
          lastName: "Quill",
          dateOfBirth: "1970-02-02",
          ...body,
        }),
      ).matches;
    expect(await probe({ lastName: "Okafor" })).toHaveLength(0);
    expect(await probe({ mobile: "+12025550101" })).toHaveLength(0); // phone alone
    const unverified = await t.register(reception);
    expect(await probe({ mobile: unverified.mobile ?? "" })).toHaveLength(0);
  });

  it("flags twins who share a parent's phone and birth date as a medium match to review", async () => {
    const reception = await t.loginAt("reception", "physician");
    const res = t.ok<{ matches: DuplicateMatch[] }>(
      await t.call(reception, "POST", "/patients/duplicate-check", {
        firstName: "Different",
        lastName: "Name",
        dateOfBirth: "1988-03-14",
        mobile: "+12025550101",
      }),
    );
    expect(res.matches[0]?.confidence).toBe("medium");
  });

  it("matches on a voluntarily linked ABHA number", async () => {
    const reception = await t.loginAt("reception", "physician");
    await t.register(reception, {
      identifiers: [{ type: "abha_id", value: "92-0000-1111-2222", consentConfirmed: true }],
    });
    const res = t.ok<{ matches: DuplicateMatch[] }>(
      await t.call(reception, "POST", "/patients/duplicate-check", {
        firstName: "Someone",
        lastName: "Else",
        dateOfBirth: "1960-01-01",
        identifiers: [{ type: "abha_id", value: "92000011112222", consentConfirmed: true }],
      }),
    );
    expect(res.matches[0]).toMatchObject({ confidence: "high", reasons: ["identifier"] });
  });
});

describe("duplicate scoring rules", () => {
  it("tolerates spelling variants and diacritics but not a shared surname alone", () => {
    expect(
      namesSimilar(
        { firstName: "Lucia", lastName: "Fernandez" },
        { firstName: "Lucía", lastName: "Fernández" },
      ),
    ).toBe(true);
    expect(
      namesSimilar(
        { firstName: "Maia", lastName: "Okafor" },
        { firstName: "Maya", lastName: "Okafor" },
      ),
    ).toBe(true);
    expect(
      namesSimilar(
        { firstName: "Okafor", lastName: "Maya" },
        { firstName: "Maya", lastName: "Okafor" },
      ),
    ).toBe(true);
    expect(
      namesSimilar(
        { firstName: "John", lastName: "Okafor" },
        { firstName: "Maya", lastName: "Okafor" },
      ),
    ).toBe(false);
  });

  it("never reports a match from a phone number or a name alone", () => {
    const none = { identifier: false, mobile: false, dateOfBirth: false, name: false };
    expect(classifyMatch({ ...none, mobile: true })).toBeNull();
    expect(classifyMatch({ ...none, name: true })).toBeNull();
    expect(classifyMatch({ ...none, dateOfBirth: true })).toBeNull();
    expect(classifyMatch({ ...none, identifier: true })).toBe("high");
    expect(classifyMatch({ ...none, mobile: true, dateOfBirth: true, name: true })).toBe("high");
  });
});

describe("self-registration", () => {
  it("creates an account and patient after OTP verification and signs the person in", async () => {
    const data = person({ email: "new.patient@demo.carebridge.test" });
    const { challengeId } = t.ok<{ challengeId: string }>(
      await t.call(null, "POST", "/patient-registration/otp", { mobile: data.mobile }),
    );
    const code = ctx.sms.lastCodeFor(data.mobile);

    const wrong = await t.call(null, "POST", "/patient-registration", {
      ...data,
      password: "a-long-enough-password",
      challengeId,
      code: code === "000000" ? "111111" : "000000",
      noticeVersion: "2026-01",
    });
    expect(wrong.statusCode).toBe(400);

    const res = await t.call(null, "POST", "/patient-registration", {
      ...data,
      password: "a-long-enough-password",
      challengeId,
      code,
      noticeVersion: "2026-01",
    });
    expect(res.statusCode).toBe(200);
    expect(res.cookies.find((c) => c.name === "cb_refresh_patient")?.httpOnly).toBe(true);
    const session = res.json<{
      accessToken: string;
      memberships: { role: string; organizationType: string }[];
    }>();
    expect(session.memberships[0]).toMatchObject({ role: "patient", organizationType: "platform" });

    const mine = t.ok<PatientDetail>(
      await ctx.app.inject({
        method: "GET",
        url: "/api/v1/patients/mine",
        headers: { authorization: `Bearer ${session.accessToken}` },
      }),
    );
    expect(mine).toMatchObject({
      access: { basis: "self" },
      mobileVerified: true,
      hasAccount: true,
    });
    expect(mine.patientCode).toMatch(/^PAT-\d{4}-\d{6}$/);
  });

  it("refuses an out-of-date privacy notice, a short password, and a reused code", async () => {
    const data = person({ email: "second@demo.carebridge.test" });
    const { challengeId } = t.ok<{ challengeId: string }>(
      await t.call(null, "POST", "/patient-registration/otp", { mobile: data.mobile }),
    );
    const code = ctx.sms.lastCodeFor(data.mobile);
    expect(
      (
        await t.call(null, "POST", "/patient-registration", {
          ...data,
          password: "short",
          challengeId,
          code,
          noticeVersion: "2026-01",
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await t.call(null, "POST", "/patient-registration", {
          ...data,
          password: "a-long-enough-password",
          challengeId,
          code,
          noticeVersion: "1999-01",
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await t.call(null, "POST", "/patient-registration", {
          ...data,
          password: "a-long-enough-password",
          challengeId,
          code,
          noticeVersion: "2026-01",
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await t.call(null, "POST", "/patient-registration", {
          ...person({ email: "third@demo.carebridge.test" }),
          password: "a-long-enough-password",
          challengeId,
          code,
          noticeVersion: "2026-01",
        })
      ).statusCode,
    ).toBe(400);
  });

  it("blocks a strong match without revealing which record matched", async () => {
    // Maya's number is verified; the attacker (here, the test) controls OTP delivery to it.
    const data = person({
      firstName: "Maya",
      lastName: "Okafor",
      dateOfBirth: "1988-03-14",
      mobile: "+12025550101",
      email: "impostor@demo.carebridge.test",
    });
    const { challengeId } = t.ok<{ challengeId: string }>(
      await t.call(null, "POST", "/patient-registration/otp", { mobile: data.mobile }),
    );
    const code = ctx.sms.lastCodeFor(data.mobile);
    const res = await t.call(null, "POST", "/patient-registration", {
      ...data,
      password: "a-long-enough-password",
      challengeId,
      code,
      noticeVersion: "2026-01",
    });
    expect(res.statusCode).toBe(409);
    expect(res.body).not.toMatch(/PAT-|Okafor/);
  });

  it("does not reveal whether an email already has an account", async () => {
    const data = person({ email: "patient@demo.carebridge.test" });
    const { challengeId } = t.ok<{ challengeId: string }>(
      await t.call(null, "POST", "/patient-registration/otp", { mobile: data.mobile }),
    );
    const code = ctx.sms.lastCodeFor(data.mobile);
    const res = await t.call(null, "POST", "/patient-registration", {
      ...data,
      password: "a-long-enough-password",
      challengeId,
      code,
      noticeVersion: "2026-01",
    });
    expect(res.statusCode).toBe(409);
    expect(res.body).not.toMatch(/email|exists|already/i);
  });
});
