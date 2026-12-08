import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "./config";
import { seedDemoData } from "./db/demo/seed";
import { hashPassword, verifyPassword } from "./security/password";
import { createTestContext, type TestContext } from "./test/helpers";

describe("health", () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext();
  });
  afterAll(() => ctx.close());

  it("reports liveness and readiness (database reachable)", async () => {
    expect((await ctx.app.inject("/health")).statusCode).toBe(200);
    expect((await ctx.app.inject("/ready")).json()).toEqual({ status: "ready" });
  });

  it("sends security headers", async () => {
    const res = await ctx.app.inject("/health");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("lets the browser read the download file name and request id across origins", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/health",
      headers: { origin: "http://localhost:5173" },
    });
    const exposed = String(res.headers["access-control-expose-headers"]);
    expect(exposed).toContain("Content-Disposition");
    expect(exposed).toContain("X-Request-Id");
  });

  it("only allows configured CORS origins", async () => {
    const allowed = await ctx.app.inject({
      method: "OPTIONS",
      url: "/api/v1/auth/login",
      headers: { origin: "http://localhost:5173", "access-control-request-method": "POST" },
    });
    expect(allowed.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
    expect(allowed.headers["access-control-allow-credentials"]).toBe("true");
    const denied = await ctx.app.inject({
      method: "OPTIONS",
      url: "/api/v1/auth/login",
      headers: { origin: "https://evil.example", "access-control-request-method": "POST" },
    });
    expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

describe("login rate limit", () => {
  it("returns 429 in the standard envelope after too many attempts", async () => {
    const ctx = await createTestContext({ LOGIN_RATE_LIMIT_MAX: "3" });
    try {
      const attempt = () =>
        ctx.app.inject({
          method: "POST",
          url: "/api/v1/auth/login",
          payload: {
            email: "a@demo.carebridge.test",
            password: "wrong-password",
            portal: "patient",
          },
        });
      const codes = [];
      for (let i = 0; i < 5; i++) codes.push((await attempt()).statusCode);
      expect(codes).toEqual([401, 401, 401, 429, 429]);
      const blocked = await attempt();
      expect(blocked.json().error.code).toBe("rate_limited");
    } finally {
      await ctx.close();
    }
  });
});

describe("password hashing", () => {
  it("verifies correct passwords only and salts each hash", async () => {
    const a = await hashPassword("correct horse battery");
    const b = await hashPassword("correct horse battery");
    expect(a).not.toBe(b);
    expect(await verifyPassword("correct horse battery", a)).toBe(true);
    expect(await verifyPassword("wrong", a)).toBe(false);
    expect(await verifyPassword("x", "garbage")).toBe(false);
  });
});

describe("configuration guards", () => {
  const base = {
    DATABASE_URL: "postgres://u:p@db:5432/x",
    JWT_ACCESS_SECRET: "a-real-looking-secret-of-sufficient-length-0123",
    CORS_ORIGINS: "https://app.example.org",
    SMS_PROVIDER: "none",
    MALWARE_SCANNER: "clamav",
  };

  it("accepts a safe production configuration", () => {
    expect(loadConfig({ ...base, NODE_ENV: "production" }).isProduction).toBe(true);
  });

  it.each([
    ["demo seeding", { AUTO_SEED_DEMO: "true", DEMO_SEED_PASSWORD: "twelve-chars-long" }],
    ["the embedded database", { DATABASE_URL: "pglite://memory" }],
    ["a placeholder secret", { JWT_ACCESS_SECRET: "replace-with-at-least-32-random-characters" }],
    ["missing CORS origins", { CORS_ORIGINS: "" }],
    ["the console SMS gateway", { SMS_PROVIDER: "console" }],
    ["no malware scanner", { MALWARE_SCANNER: "none" }],
    ["OTP login without a real SMS gateway", { OTP_LOGIN_ENABLED: "true" }],
  ])("refuses production with %s", (_name, override) => {
    expect(() => loadConfig({ ...base, NODE_ENV: "production", ...override })).toThrow();
  });

  it("rejects short JWT secrets", () => {
    expect(() => loadConfig({ ...base, JWT_ACCESS_SECRET: "short" })).toThrow(/JWT_ACCESS_SECRET/);
  });

  it("refuses to seed demo data in production", async () => {
    const ctx = await createTestContext();
    try {
      await expect(
        seedDemoData(ctx.database.db, {
          NODE_ENV: "production",
          DEMO_SEED_PASSWORD: "twelve-chars-long",
        }),
      ).rejects.toThrow(/production/);
    } finally {
      await ctx.close();
    }
  });
});
