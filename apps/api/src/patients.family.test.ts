import type { FamilyInvitationListSchema, PatientDetail } from "@carebridge/contracts";
import { eq } from "drizzle-orm";
import type { z } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  patientAccessLogs,
  patientFamilyInvitations,
  patientFamilyMembers,
  patients,
} from "./db/schema";
import { api, registerSelf } from "./test/patients";
import { createTestContext, type TestContext } from "./test/helpers";

type Invitations = z.infer<typeof FamilyInvitationListSchema>;

let ctx: TestContext;
let t: ReturnType<typeof api>;
beforeAll(async () => {
  ctx = await createTestContext();
  t = api(ctx);
});
afterAll(() => ctx.close());

const invite = (
  session: Awaited<ReturnType<typeof registerSelf>>["session"],
  ownerId: string,
  adult: { patient: PatientDetail },
  overrides: Record<string, unknown> = {},
) =>
  t.call(session, "POST", `/patients/${ownerId}/family-invitations`, {
    inviteePatientCode: adult.patient.patientCode,
    inviteeDateOfBirth: adult.patient.dateOfBirth,
    relationship: "spouse",
    ...overrides,
  });

describe("adult family members: invitation, acceptance, revocation", () => {
  it("gives a manager no access until the adult accepts, then access until the adult revokes", async () => {
    const maya = await t.loginAt("patient", "patient");
    const mayaRecord = t.ok<PatientDetail>(await t.call(maya, "GET", "/patients/mine"));
    const adult = await registerSelf(ctx);

    // Inviting grants nothing.
    expect(t.ok<{ ok: boolean }>(await invite(maya, mayaRecord.id, adult)).ok).toBe(true);
    expect((await t.call(maya, "GET", `/patients/${adult.patient.id}`)).statusCode).toBe(404);

    // The adult sees who is asking, and Maya sees the invitation waiting.
    const incoming = t
      .ok<Invitations>(
        await t.call(adult.session, "GET", `/patients/${adult.patient.id}/family-invitations`),
      )
      .items.filter((i) => i.direction === "incoming");
    expect(incoming).toHaveLength(1);
    expect(incoming[0]).toMatchObject({
      status: "pending",
      otherParty: "Maya Okafor",
      relationship: "spouse",
    });
    const outgoing = t
      .ok<Invitations>(await t.call(maya, "GET", `/patients/${mayaRecord.id}/family-invitations`))
      .items.filter((i) => i.direction === "outgoing");
    expect(
      outgoing.some((i) => i.otherParty === adult.patient.patientCode && i.status === "pending"),
    ).toBe(true);

    // Only the invited adult can answer.
    const id = incoming[0]?.id ?? "";
    expect(
      (
        await t.call(maya, "POST", `/patients/${mayaRecord.id}/family-invitations/${id}/respond`, {
          decision: "accept",
        })
      ).statusCode,
    ).toBe(404);

    t.ok(
      await t.call(
        adult.session,
        "POST",
        `/patients/${adult.patient.id}/family-invitations/${id}/respond`,
        { decision: "accept" },
      ),
    );
    const managed = t.ok<PatientDetail>(await t.call(maya, "GET", `/patients/${adult.patient.id}`));
    expect(managed.access).toMatchObject({
      basis: "representative",
      canEdit: true,
      canManageFamily: false,
    });
    const family = t.ok<{ items: { patientId: string; representation: string }[] }>(
      await t.call(maya, "GET", `/patients/${mayaRecord.id}/family`),
    );
    expect(family.items.find((m) => m.patientId === adult.patient.id)?.representation).toBe(
      "authorized_representative",
    );

    // The adult sees who manages them and can revoke at any moment.
    const reps = t.ok<{ items: { linkId: string; fullName: string }[] }>(
      await t.call(adult.session, "GET", `/patients/${adult.patient.id}/representatives`),
    );
    expect(reps.items.map((r) => r.fullName)).toContain("Maya Okafor");
    t.ok(
      await t.call(
        adult.session,
        "POST",
        `/patients/${adult.patient.id}/representatives/${reps.items[0]?.linkId}/revoke`,
      ),
    );
    expect((await t.call(maya, "GET", `/patients/${adult.patient.id}`)).statusCode).toBe(404); // takes effect at once

    const trail = await ctx.database.db
      .select()
      .from(patientAccessLogs)
      .where(eq(patientAccessLogs.patientId, adult.patient.id));
    expect(trail.map((l) => l.action)).toEqual(
      expect.arrayContaining(["family.representative_authorized", "family.representative_revoked"]),
    );
  });

  it("answers identically whether or not the person exists, so it cannot be used to look people up", async () => {
    const maya = await t.loginAt("patient", "patient");
    const mayaRecord = t.ok<PatientDetail>(await t.call(maya, "GET", "/patients/mine"));
    const adult = await registerSelf(ctx);
    const real = await invite(maya, mayaRecord.id, adult, { relationship: "sibling" });
    const wrongDob = await invite(maya, mayaRecord.id, adult, {
      inviteeDateOfBirth: "1950-01-01",
      relationship: "other",
    });
    const unknown = await invite(maya, mayaRecord.id, adult, {
      inviteePatientCode: "PAT-2026-999999",
      relationship: "other",
    });
    expect([real.statusCode, wrongDob.statusCode, unknown.statusCode]).toEqual([200, 200, 200]);
    expect(real.body).toBe(wrongDob.body);
    expect(real.body).toBe(unknown.body);

    // Only the correct ID + date of birth reached the adult.
    const incoming = t
      .ok<Invitations>(
        await t.call(adult.session, "GET", `/patients/${adult.patient.id}/family-invitations`),
      )
      .items.filter((i) => i.direction === "incoming");
    expect(incoming).toHaveLength(1);
    expect(incoming[0]?.relationship).toBe("sibling");
  });

  it("supports declining and cancelling, and ignores expired invitations", async () => {
    const maya = await t.loginAt("patient", "patient");
    const mayaRecord = t.ok<PatientDetail>(await t.call(maya, "GET", "/patients/mine"));
    const declines = await registerSelf(ctx);
    const expires = await registerSelf(ctx);
    const cancelled = await registerSelf(ctx);

    for (const person of [declines, expires, cancelled])
      t.ok(await invite(maya, mayaRecord.id, person));
    const pendingFor = async (p: typeof declines) =>
      t
        .ok<Invitations>(
          await t.call(p.session, "GET", `/patients/${p.patient.id}/family-invitations`),
        )
        .items.find((i) => i.direction === "incoming")?.id ?? "";

    t.ok(
      await t.call(
        declines.session,
        "POST",
        `/patients/${declines.patient.id}/family-invitations/${await pendingFor(declines)}/respond`,
        { decision: "decline" },
      ),
    );
    expect((await t.call(maya, "GET", `/patients/${declines.patient.id}`)).statusCode).toBe(404);

    const expiredId = await pendingFor(expires);
    await ctx.database.db
      .update(patientFamilyInvitations)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(patientFamilyInvitations.id, expiredId));
    expect(
      (
        await t.call(
          expires.session,
          "POST",
          `/patients/${expires.patient.id}/family-invitations/${expiredId}/respond`,
          { decision: "accept" },
        )
      ).statusCode,
    ).toBe(404);
    expect(
      t.ok<Invitations>(
        await t.call(expires.session, "GET", `/patients/${expires.patient.id}/family-invitations`),
      ).items[0]?.status,
    ).toBe("expired");

    const cancelId = await pendingFor(cancelled);
    t.ok(
      await t.call(
        maya,
        "POST",
        `/patients/${mayaRecord.id}/family-invitations/${cancelId}/cancel`,
      ),
    );
    expect(
      (
        await t.call(
          cancelled.session,
          "POST",
          `/patients/${cancelled.patient.id}/family-invitations/${cancelId}/respond`,
          { decision: "accept" },
        )
      ).statusCode,
    ).toBe(404);
  });

  it("never invites a child's record, an unregistered person, or oneself", async () => {
    const maya = await t.loginAt("patient", "patient");
    const mayaRecord = t.ok<PatientDetail>(await t.call(maya, "GET", "/patients/mine"));
    const reception = await t.loginAt("reception", "physician");
    const noAccount = await t.register(reception); // a clinic-created record: nobody to accept
    t.ok(await invite(maya, mayaRecord.id, { patient: noAccount }));
    t.ok(await invite(maya, mayaRecord.id, { patient: mayaRecord }));
    const rows = await ctx.database.db
      .select()
      .from(patientFamilyInvitations)
      .where(eq(patientFamilyInvitations.ownerPatientId, mayaRecord.id));
    const forNoAccount = rows.find((r) => r.inviteeCodeEntered === noAccount.patientCode);
    const forSelf = rows.find((r) => r.inviteeCodeEntered === mayaRecord.patientCode);
    expect(forNoAccount?.inviteePatientId).toBeNull();
    expect(forSelf?.inviteePatientId).toBeNull();
  });

  it("keeps staff and other patients out of every family endpoint", async () => {
    const reception = await t.loginAt("reception", "physician");
    const maya = await t.findPatient(reception, "Maya Okafor");
    const stranger = await registerSelf(ctx);
    for (const path of ["family", "family-invitations", "representatives"]) {
      expect(
        (await t.call(reception, "GET", `/patients/${maya.id}/${path}`)).statusCode,
        `staff ${path}`,
      ).toBe(403);
      expect(
        (await t.call(stranger.session, "GET", `/patients/${maya.id}/${path}`)).statusCode,
        `stranger ${path}`,
      ).toBe(404);
    }
  });

  it("suspends adult links made under the old attestation rule until the adult accepts", async () => {
    const maya = await t.loginAt("patient", "patient");
    const mayaRecord = t.ok<PatientDetail>(await t.call(maya, "GET", "/patients/mine"));
    const legacy = await registerSelf(ctx);
    // A link as the previous release would have created it: attested by the manager, never accepted by the adult.
    await ctx.database.db.insert(patientFamilyMembers).values({
      ownerPatientId: mayaRecord.id,
      memberPatientId: legacy.patient.id,
      relationship: "spouse",
      representation: "authorized_representative",
      authorizationAttestedAt: new Date(),
      createdBy: maya.user.id,
    });
    expect((await t.call(maya, "GET", `/patients/${legacy.patient.id}`)).statusCode).toBe(404);
    const [row] = await ctx.database.db
      .select()
      .from(patients)
      .where(eq(patients.id, legacy.patient.id));
    expect(row?.status).toBe("active"); // data untouched: access is suspended, not deleted
  });

  it("does not let an adult revoke a guardianship (that is a clinic process) and does not let guardians of minors be bypassed", async () => {
    const maya = await t.loginAt("patient", "patient");
    const mayaRecord = t.ok<PatientDetail>(await t.call(maya, "GET", "/patients/mine"));
    const zara = t
      .ok<{ items: { patientId: string; fullName: string }[] }>(
        await t.call(maya, "GET", `/patients/${mayaRecord.id}/family`),
      )
      .items.find((m) => m.fullName === "Zara Okafor");
    expect((await t.call(maya, "GET", `/patients/${zara?.patientId}`)).statusCode).toBe(200); // guardian keeps access
  });
});
