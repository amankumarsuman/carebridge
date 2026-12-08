import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "./config";
import { seedDemoData } from "./db/demo/seed";
import { TEST_PASSWORD, createTestContext, demoEmail, type TestContext } from "./test/helpers";

const ADMIN_PASSWORD = "separate-admin-password-16";
const BASE_ENV = {
  NODE_ENV: "test",
  DATABASE_URL: "pglite://memory",
  JWT_ACCESS_SECRET: "test-secret-test-secret-test-secret-123456",
  DEMO_SEED_PASSWORD: TEST_PASSWORD,
};

async function tryLogin(ctx: TestContext, name: string, password: string, portal: string) {
  const res = await ctx.app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { email: demoEmail(name), password, portal },
  });
  return res.statusCode;
}

async function superAdminCount(ctx: TestContext): Promise<number> {
  const result = (await ctx.database.db.execute(
    sql`select count(*)::int as count from memberships where role = 'super_admin'`,
  )) as unknown as { rows: { count: number }[] };
  return result.rows[0]?.count ?? -1;
}

describe("demo super-admin accounts", () => {
  const contexts: TestContext[] = [];
  afterAll(async () => {
    for (const ctx of contexts) await ctx.close();
  });

  it("are not created at all when DEMO_SEED_ADMINS=false, while everything else still is", async () => {
    const ctx = await createTestContext({ DEMO_SEED_ADMINS: "false" });
    contexts.push(ctx);
    expect(await superAdminCount(ctx)).toBe(0);
    expect(await tryLogin(ctx, "admin", TEST_PASSWORD, "super_admin")).toBe(401);
    expect(await tryLogin(ctx, "admin2", TEST_PASSWORD, "super_admin")).toBe(401);
    expect(await tryLogin(ctx, "clinic.admin", TEST_PASSWORD, "physician")).toBe(200);
    expect(await tryLogin(ctx, "patient", TEST_PASSWORD, "patient")).toBe(200);
    const patients = (await ctx.database.db.execute(
      sql`select count(*)::int as count from patients`,
    )) as unknown as { rows: { count: number }[] };
    expect(patients.rows[0]?.count).toBeGreaterThan(3); // demo patients were still created
  });

  it("use their own password when DEMO_ADMIN_PASSWORD is set, and the shared one no longer works for them", async () => {
    const ctx = await createTestContext({ DEMO_ADMIN_PASSWORD: ADMIN_PASSWORD });
    contexts.push(ctx);
    expect(await superAdminCount(ctx)).toBe(2);
    expect(await tryLogin(ctx, "admin", TEST_PASSWORD, "super_admin")).toBe(401);
    expect(await tryLogin(ctx, "admin2", TEST_PASSWORD, "super_admin")).toBe(401);
    expect(await tryLogin(ctx, "admin", ADMIN_PASSWORD, "super_admin")).toBe(200);
    expect(await tryLogin(ctx, "admin2", ADMIN_PASSWORD, "super_admin")).toBe(200);
    // Other demo accounts keep the shared password, and the admin password does not open them.
    expect(await tryLogin(ctx, "physician", TEST_PASSWORD, "physician")).toBe(200);
    expect(await tryLogin(ctx, "physician", ADMIN_PASSWORD, "physician")).toBe(401);
  });

  it("keep their password when the seed runs again (it never overwrites existing users)", async () => {
    const ctx = await createTestContext({ DEMO_ADMIN_PASSWORD: ADMIN_PASSWORD });
    contexts.push(ctx);
    await seedDemoData(ctx.database.db, {
      ...ctx.config,
      DEMO_ADMIN_PASSWORD: "another-admin-password-99",
    });
    expect(await tryLogin(ctx, "admin", ADMIN_PASSWORD, "super_admin")).toBe(200);
    expect(await tryLogin(ctx, "admin", "another-admin-password-99", "super_admin")).toBe(401);
  });

  it("are the only accounts that can sign in to the admin portal", async () => {
    const ctx = await createTestContext({ DEMO_ADMIN_PASSWORD: ADMIN_PASSWORD });
    contexts.push(ctx);
    expect(await tryLogin(ctx, "physician", TEST_PASSWORD, "super_admin")).toBe(403);
    expect(await tryLogin(ctx, "clinic.admin", TEST_PASSWORD, "super_admin")).toBe(403);
  });
});

describe("demo admin configuration", () => {
  it("rejects an admin password that is short or the same as the shared one", () => {
    expect(() => loadConfig({ ...BASE_ENV, DEMO_ADMIN_PASSWORD: "too-short" })).toThrow();
    expect(() =>
      loadConfig({ ...BASE_ENV, DEMO_ADMIN_PASSWORD: TEST_PASSWORD + "-and-more" }),
    ).not.toThrow();
    expect(() =>
      loadConfig({
        ...BASE_ENV,
        DEMO_SEED_PASSWORD: "the-same-password-16",
        DEMO_ADMIN_PASSWORD: "the-same-password-16",
      }),
    ).toThrow(/must differ/);
  });
  it("still refuses demo seeding in production", () => {
    expect(() =>
      loadConfig({
        ...BASE_ENV,
        NODE_ENV: "production",
        AUTO_SEED_DEMO: "true",
        DEMO_SEED_ADMINS: "false",
      }),
    ).toThrow();
  });
});
