import { eq } from "drizzle-orm";
import { loadConfig, loadDotenv } from "../config";
import { hashPassword } from "../security/password";
import { createDatabase } from "./client";
import { memberships, organizations, users } from "./schema";

/**
 * Creates a super administrator. This is how the first account exists in production, where the demo seed is
 * forbidden. Merge approval needs two different administrators, so run it once per person.
 *
 *   ADMIN_EMAIL=… ADMIN_NAME="…" ADMIN_PASSWORD=… npm run admin:create -w @carebridge/api
 *
 * The password is read from the environment so it never appears in shell history arguments or process lists.
 */
loadDotenv();
const config = loadConfig();
const email = process.env["ADMIN_EMAIL"]?.trim().toLowerCase();
const fullName = process.env["ADMIN_NAME"]?.trim();
const password = process.env["ADMIN_PASSWORD"];

if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
  throw new Error("ADMIN_EMAIL is required and must be an email address");
if (!fullName) throw new Error("ADMIN_NAME is required");
if (!password || password.length < 14)
  throw new Error("ADMIN_PASSWORD is required and must be at least 14 characters");

const database = await createDatabase(config.DATABASE_URL);
try {
  const [platform] = await database.db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.type, "platform"))
    .limit(1);
  if (!platform)
    throw new Error("Platform organization is missing. Run `npm run db:migrate` first.");
  const [existing] = await database.db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email));
  if (existing) throw new Error("A user with this email already exists. Nothing was changed.");

  await database.db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({ email, fullName, passwordHash: await hashPassword(password) })
      .returning({ id: users.id });
    if (!user) throw new Error("Failed to create user");
    await tx
      .insert(memberships)
      .values({ userId: user.id, organizationId: platform.id, role: "super_admin" });
  });
  console.log(`Super administrator created: ${email}`);
} finally {
  await database.close();
}
