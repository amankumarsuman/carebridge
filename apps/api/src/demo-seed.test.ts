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

describe("DEMO_ADMIN_PASSWORD configuration", () => {
  const SHARED_16 = "shared-password-16"; // 18 characters
  const START_UP = { ...BASE_ENV, AUTO_SEED_DEMO: "true" }; // what the API does on boot (Render, local dev)

  describe("when DEMO_SEED_ADMINS=false it is never required or checked", () => {
    const admins = { ...START_UP, DEMO_SEED_ADMINS: "false" };
    it.each([
      ["missing", {}],
      ["empty", { DEMO_ADMIN_PASSWORD: "" }],
      ["short", { DEMO_ADMIN_PASSWORD: "short" }],
      ["valid", { DEMO_ADMIN_PASSWORD: ADMIN_PASSWORD }],
      [
        "identical to the shared password",
        { DEMO_SEED_PASSWORD: SHARED_16, DEMO_ADMIN_PASSWORD: SHARED_16 },
      ],
    ])("accepts a %s admin password", (_label, extra) => {
      const config = loadConfig({ ...admins, ...extra });
      expect(config.DEMO_SEED_ADMINS).toBe(false);
    });
  });

  describe("when DEMO_SEED_ADMINS=true and the demo seed runs at start-up", () => {
    const admins = { ...START_UP, DEMO_SEED_ADMINS: "true" };
    it.each([
      ["missing", {}, /requires DEMO_ADMIN_PASSWORD/],
      ["empty", { DEMO_ADMIN_PASSWORD: "" }, /requires DEMO_ADMIN_PASSWORD/],
      ["short (15 characters)", { DEMO_ADMIN_PASSWORD: "x".repeat(15) }, /at least 16/],
      [
        "placeholder copied from .env.example",
        { DEMO_ADMIN_PASSWORD: "replace-with-a-16-plus-character-admin-password" },
        /placeholder/,
      ],
      [
        "identical to the shared password",
        { DEMO_SEED_PASSWORD: SHARED_16, DEMO_ADMIN_PASSWORD: SHARED_16 },
        /must differ/,
      ],
    ])("rejects a %s admin password", (_label, extra, message) => {
      expect(() => loadConfig({ ...admins, ...extra })).toThrow(message);
    });
    it("accepts a valid one (exactly 16 characters, different from the shared password)", () => {
      const config = loadConfig({ ...admins, DEMO_ADMIN_PASSWORD: "x".repeat(16) });
      expect(config.DEMO_ADMIN_PASSWORD).toHaveLength(16);
    });
  });

  describe("when DEMO_SEED_ADMINS=true but nothing seeds at start-up (the default in tests)", () => {
    it("does not require one, yet still rejects a short or identical one if given", () => {
      expect(() => loadConfig({ ...BASE_ENV })).not.toThrow();
      expect(() => loadConfig({ ...BASE_ENV, DEMO_ADMIN_PASSWORD: "too-short" })).toThrow(
        /at least 16/,
      );
      expect(() =>
        loadConfig({
          ...BASE_ENV,
          DEMO_SEED_PASSWORD: SHARED_16,
          DEMO_ADMIN_PASSWORD: SHARED_16,
        }),
      ).toThrow(/must differ/);
    });
  });

  it("still refuses demo seeding in production, whatever the admin settings are", () => {
    for (const extra of [
      { DEMO_SEED_ADMINS: "false" },
      { DEMO_SEED_ADMINS: "true", DEMO_ADMIN_PASSWORD: ADMIN_PASSWORD },
    ]) {
      expect(() =>
        loadConfig({ ...BASE_ENV, NODE_ENV: "production", AUTO_SEED_DEMO: "true", ...extra }),
      ).toThrow();
    }
  });
});

describe("seedDemoData outside tests", () => {
  const open = async () => {
    const { createDatabase } = await import("./db/client");
    const database = await createDatabase("pglite://memory");
    await database.migrate();
    return database;
  };

  it("refuses to create super admins that would share the demo password", async () => {
    const database = await open();
    try {
      await expect(
        seedDemoData(database.db, {
          NODE_ENV: "development",
          DEMO_SEED_PASSWORD: TEST_PASSWORD,
          DEMO_SEED_ADMINS: true,
        }),
      ).rejects.toThrow(/DEMO_ADMIN_PASSWORD/);
    } finally {
      await database.close();
    }
  });

  it("seeds everything except the super admins when they are switched off", async () => {
    const database = await open();
    try {
      const result = await seedDemoData(database.db, {
        NODE_ENV: "development",
        DEMO_SEED_PASSWORD: TEST_PASSWORD,
        DEMO_SEED_ADMINS: false,
      });
      expect(result.users).toBeGreaterThan(0);
      const rows = (await database.db.execute(
        sql`select count(*)::int as count from memberships where role = 'super_admin'`,
      )) as unknown as { rows: { count: number }[] };
      expect(rows.rows[0]?.count).toBe(0);
    } finally {
      await database.close();
    }
  });
});
