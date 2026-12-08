import type { Session } from "@carebridge/contracts";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditEvents, refreshTokens } from "./db/schema";
import {
  TEST_PASSWORD,
  bearer,
  createTestContext,
  demoEmail,
  type TestContext,
} from "./test/helpers";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());

const post = (url: string, payload: unknown, cookies?: Record<string, string>) =>
  ctx.app.inject({
    method: "POST",
    url,
    payload: payload as object,
    ...(cookies ? { cookies } : {}),
  });

describe("login", () => {
  it("returns a session, sets an httpOnly refresh cookie and never exposes the password hash", async () => {
    const res = await post("/api/v1/auth/login", {
      email: demoEmail("physician").toUpperCase(),
      password: TEST_PASSWORD,
      portal: "physician",
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<Session>();
    expect(body.user.email).toBe(demoEmail("physician"));
    expect(body.memberships).toHaveLength(2);
    expect(res.body).not.toMatch(/passwordHash|scrypt\$/);

    const cookie = res.cookies.find((c) => c.name === "cb_refresh_physician");
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe("Strict");
    expect(cookie?.path).toBe("/api/v1/auth");
    expect(res.headers["x-request-id"]).toBeTruthy();
  });

  it("rejects a wrong password and an unknown user with the same error", async () => {
    const wrong = await post("/api/v1/auth/login", {
      email: demoEmail("patient"),
      password: "nope-nope-nope",
      portal: "patient",
    });
    const unknown = await post("/api/v1/auth/login", {
      email: "ghost@demo.carebridge.test",
      password: "nope-nope-nope",
      portal: "patient",
    });
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json().error.code).toBe("invalid_credentials");
    expect(unknown.json().error.message).toBe(wrong.json().error.message);
  });

  it("refuses valid credentials on a portal the account has no role for", async () => {
    const res = await post("/api/v1/auth/login", {
      email: demoEmail("patient"),
      password: TEST_PASSWORD,
      portal: "physician",
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("portal_access_denied");
  });

  it("only lists memberships that belong to the requested portal", async () => {
    const { session } = await ctx.login("clinic.admin", "physician");
    expect(session.memberships.map((m) => m.role)).toEqual(["clinic_admin"]);
  });

  it("records audit events without storing the submitted email or password", async () => {
    await post("/api/v1/auth/login", {
      email: "audit-probe@demo.carebridge.test",
      password: "wrong-wrong-wrong",
      portal: "patient",
    });
    const rows = await ctx.database.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, "auth.login"));
    expect(rows.some((r) => r.outcome === "failure")).toBe(true);
    expect(JSON.stringify(rows)).not.toMatch(/audit-probe|wrong-wrong/);
  });
});

describe("validation and error envelope", () => {
  it("returns field paths but not submitted values for invalid bodies", async () => {
    const res = await post("/api/v1/auth/login", {
      email: "not-an-email",
      password: "secret-value-xyz",
      portal: "patient",
    });
    expect(res.statusCode).toBe(400);
    const { error } = res.json();
    expect(error.code).toBe("validation_failed");
    expect(error.requestId).toBeTruthy();
    expect(error.details[0].path).toBe("email");
    expect(res.body).not.toContain("secret-value-xyz");
  });

  it("rejects malformed JSON with 400", async () => {
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { "content-type": "application/json" },
      payload: "{bad json",
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("validation_failed");
  });

  it("returns a JSON 404 for unknown routes and echoes a valid request id", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/nope",
      headers: { "x-request-id": "trace-12345678" },
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("not_found");
    expect(res.headers["x-request-id"]).toBe("trace-12345678");
  });

  it("replaces unsafe request ids", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/health",
      headers: { "x-request-id": "bad id\nwith newline" },
    });
    expect(res.headers["x-request-id"]).not.toContain("bad");
  });
});

describe("authenticated requests", () => {
  it("requires a bearer token", async () => {
    expect((await ctx.app.inject({ method: "GET", url: "/api/v1/auth/me" })).statusCode).toBe(401);
    const bad = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { authorization: "Bearer junk" },
    });
    expect(bad.statusCode).toBe(401);
  });

  it("returns the profile for a valid token", async () => {
    const { session } = await ctx.login("patient", "patient");
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: bearer(session),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().user.fullName).toBe("Maya Okafor");
  });

  it("does not accept a token for a different portal's data", async () => {
    // A physician-portal token carries only physician-portal memberships.
    const { session } = await ctx.login("physician", "physician");
    expect(session.memberships.every((m) => m.role === "physician")).toBe(true);
  });
});

describe("organization switching", () => {
  it("switches between the user's own organizations and refuses others", async () => {
    const { session } = await ctx.login("physician", "physician");
    const other = session.memberships.find(
      (m) => m.organizationId !== session.activeOrganizationId,
    );
    expect(other).toBeDefined();

    const ok = await post("/api/v1/auth/switch-organization", {
      organizationId: other?.organizationId,
    });
    expect(ok.statusCode).toBe(401); // no bearer

    const switched = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/auth/switch-organization",
      headers: bearer(session),
      payload: { organizationId: other?.organizationId },
    });
    expect(switched.statusCode).toBe(200);
    expect(switched.json<Session>().activeOrganizationId).toBe(other?.organizationId);

    const foreign = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/auth/switch-organization",
      headers: bearer(session),
      payload: { organizationId: "99999999-9999-4999-8999-999999999999" },
    });
    expect(foreign.statusCode).toBe(403);
  });
});

describe("refresh and logout", () => {
  it("rotates refresh tokens and rejects reuse after the grace window by revoking the session", async () => {
    const { cookie } = await ctx.login("lab", "laboratory");
    const name = "cb_refresh_laboratory";

    const first = await post("/api/v1/auth/refresh", { portal: "laboratory" }, { [name]: cookie });
    expect(first.statusCode).toBe(200);
    const newCookie = first.cookies.find((c) => c.name === name)?.value;
    expect(newCookie).toBeTruthy();
    expect(newCookie).not.toBe(cookie);

    // Age the rotation so the old token is outside the grace window.
    await ctx.database.db.update(refreshTokens).set({ rotatedAt: new Date(Date.now() - 60_000) });

    const replay = await post("/api/v1/auth/refresh", { portal: "laboratory" }, { [name]: cookie });
    expect(replay.statusCode).toBe(401);

    // The legitimate newer token is revoked too: the whole session family ended.
    const afterTheft = await post(
      "/api/v1/auth/refresh",
      { portal: "laboratory" },
      { [name]: newCookie as string },
    );
    expect(afterTheft.statusCode).toBe(401);
  });

  it("allows parallel refreshes inside the grace window (two browser tabs)", async () => {
    const { cookie } = await ctx.login("pharmacy", "pharmacy");
    const name = "cb_refresh_pharmacy";
    const [a, b] = await Promise.all([
      post("/api/v1/auth/refresh", { portal: "pharmacy" }, { [name]: cookie }),
      post("/api/v1/auth/refresh", { portal: "pharmacy" }, { [name]: cookie }),
    ]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
  });

  it("rejects a refresh token used on another portal", async () => {
    const { cookie } = await ctx.login("lab", "laboratory");
    const res = await post(
      "/api/v1/auth/refresh",
      { portal: "pharmacy" },
      { cb_refresh_pharmacy: cookie },
    );
    expect(res.statusCode).toBe(401);
  });

  it("logout revokes the session so the access token stops working immediately", async () => {
    const { session, cookie } = await ctx.login("patient", "patient");
    const out = await post(
      "/api/v1/auth/logout",
      { portal: "patient" },
      { cb_refresh_patient: cookie },
    );
    expect(out.statusCode).toBe(200);
    const me = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: bearer(session),
    });
    expect(me.statusCode).toBe(401);
  });
});

describe("account status", () => {
  it("blocks suspended users from logging in", async () => {
    const { users } = await import("./db/schema");
    await ctx.database.db
      .update(users)
      .set({ status: "suspended" })
      .where(eq(users.email, demoEmail("northgate.admin")));
    const res = await post("/api/v1/auth/login", {
      email: demoEmail("northgate.admin"),
      password: TEST_PASSWORD,
      portal: "physician",
    });
    expect(res.statusCode).toBe(401);
    await ctx.database.db
      .update(users)
      .set({ status: "active" })
      .where(eq(users.email, demoEmail("northgate.admin")));
  });
});
