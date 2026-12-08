import { ROLE_ORGANIZATION_TYPE } from "@carebridge/contracts";
import {
  DEMO_ACCOUNTS,
  DEMO_EMAIL_DOMAIN,
  DEMO_ORGANIZATIONS,
  DEMO_PATIENTS,
} from "@carebridge/demo-data/accounts";
import { and, eq } from "drizzle-orm";
import type { AppConfig } from "../../config";
import { hashPassword } from "../../security/password";
import type { AppDatabase } from "../client";
import { PRIVACY_NOTICE_VERSION } from "@carebridge/contracts";
import {
  associateOrganization,
  createPatientRecord,
  recordConsent,
  startCareRelationship,
} from "../../modules/patients/records";
import { memberships, organizations, patientFamilyMembers, patients, users } from "../schema";

/**
 * Fictional data for development, demos and tests. Idempotent.
 * Lives apart from production code paths and refuses to run when NODE_ENV=production.
 */
export async function seedDemoData(
  db: AppDatabase,
  config: Pick<AppConfig, "NODE_ENV" | "DEMO_SEED_PASSWORD"> &
    Partial<Pick<AppConfig, "DEMO_SEED_ADMINS" | "DEMO_ADMIN_PASSWORD">>,
): Promise<{ organizations: number; users: number; patients: number }> {
  if (config.NODE_ENV === "production") throw new Error("Refusing to seed demo data in production");
  if (!config.DEMO_SEED_PASSWORD)
    throw new Error("DEMO_SEED_PASSWORD is required to seed demo data");

  // Platform-wide accounts are optional and can have their own, longer password.
  const seedAdmins = config.DEMO_SEED_ADMINS ?? true;
  // Outside automated tests an admin account never gets the shared password: it needs its own.
  const adminPassword =
    config.DEMO_ADMIN_PASSWORD ??
    (config.NODE_ENV === "test" ? config.DEMO_SEED_PASSWORD : undefined);
  if (seedAdmins && !adminPassword)
    throw new Error(
      "Seeding the demo super admins requires DEMO_ADMIN_PASSWORD (min 16 characters)",
    );
  const accounts = DEMO_ACCOUNTS.filter(
    (account) => seedAdmins || !account.memberships.some((m) => m.role === "super_admin"),
  );
  const orgIds = new Map<string, string>();
  for (const org of DEMO_ORGANIZATIONS) {
    await db.insert(organizations).values(org).onConflictDoNothing({ target: organizations.slug });
    const [row] = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, org.slug));
    if (!row) throw new Error(`Failed to seed organization ${org.slug}`);
    orgIds.set(org.slug, row.id);
  }

  for (const account of accounts) {
    const [existing] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, account.email));
    const userId =
      existing?.id ??
      (
        await db
          .insert(users)
          .values({
            email: account.email,
            fullName: account.fullName,
            locale: account.locale,
            passwordHash: await hashPassword(
              account.memberships.some((m) => m.role === "super_admin")
                ? (adminPassword as string) // present: checked above whenever admins are seeded
                : config.DEMO_SEED_PASSWORD,
            ),
          })
          .returning({ id: users.id })
      )[0]?.id;
    if (!userId) throw new Error(`Failed to seed user ${account.email}`);

    for (const membership of account.memberships) {
      const organizationId = orgIds.get(membership.organizationSlug);
      const org = DEMO_ORGANIZATIONS.find((o) => o.slug === membership.organizationSlug);
      if (!organizationId || !org)
        throw new Error(`Unknown organization ${membership.organizationSlug}`);
      if (ROLE_ORGANIZATION_TYPE[membership.role] !== org.type) {
        throw new Error(`Role ${membership.role} cannot be granted in a ${org.type} organization`);
      }
      await db
        .insert(memberships)
        .values({ userId, organizationId, role: membership.role })
        .onConflictDoNothing({ target: [memberships.userId, memberships.organizationId] });
    }
  }
  const userIdByEmail = new Map(
    (await db.select({ id: users.id, email: users.email }).from(users)).map((u) => [u.email, u.id]),
  );
  // Records are created on behalf of the first administrator that exists (a clinic admin when no super admin was seeded).
  const actorId =
    userIdByEmail.get(`admin@${DEMO_EMAIL_DOMAIN}`) ??
    userIdByEmail.get(`clinic.admin@${DEMO_EMAIL_DOMAIN}`);
  if (!actorId) throw new Error("Demo administrator account missing");

  let patientCount = 0;
  for (const demo of DEMO_PATIENTS) {
    const [existing] = await db
      .select({ id: patients.id })
      .from(patients)
      .where(
        and(
          eq(patients.firstName, demo.firstName),
          eq(patients.lastName, demo.lastName),
          eq(patients.dateOfBirth, demo.dateOfBirth),
        ),
      );
    if (existing) continue;
    patientCount++;

    await db.transaction(async (tx) => {
      const userId = demo.accountEmail ? userIdByEmail.get(demo.accountEmail) : undefined;
      const { id } = await createPatientRecord(
        tx,
        { ...demo, mobileVerifiedAt: new Date() },
        { createdBy: userId ?? actorId, userId },
      );
      await recordConsent(tx, {
        patientId: id,
        purpose: "privacy_notice",
        noticeVersion: PRIVACY_NOTICE_VERSION,
        method: "staff_on_behalf",
        grantedByUserId: actorId,
      });

      for (const link of demo.organizations) {
        const organizationId = orgIds.get(link.slug);
        if (!organizationId) throw new Error(`Unknown organization ${link.slug}`);
        await associateOrganization(tx, {
          patientId: id,
          organizationId,
          method: "registration",
          actorId,
        });
        const physicianId = link.physicianEmail
          ? userIdByEmail.get(link.physicianEmail)
          : undefined;
        if (physicianId) {
          await startCareRelationship(tx, {
            patientId: id,
            organizationId,
            providerUserId: physicianId,
            basis: "registration",
            actorId,
          });
        }
      }

      if (demo.dependant) {
        const child = await createPatientRecord(
          tx,
          { ...demo.dependant, preferredLanguage: demo.preferredLanguage, address: demo.address },
          { createdBy: userId ?? actorId },
        );
        await tx.insert(patientFamilyMembers).values({
          ownerPatientId: id,
          memberPatientId: child.id,
          relationship: demo.dependant.relationship,
          representation: "guardian",
          createdBy: userId ?? actorId,
        });
        patientCount++;
      }
    });
  }
  return {
    organizations: DEMO_ORGANIZATIONS.length,
    users: accounts.length,
    patients: patientCount,
  };
}
