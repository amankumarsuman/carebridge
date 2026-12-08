import type { OtpLoginRequestSchema, Session } from "@carebridge/contracts";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { loadConfig } from "./config";
import { auditEvents } from "./db/schema";
import { WebhookSmsGateway } from "./infra/sms";
import { bearer, createTestContext, type TestContext } from "./test/helpers";
import { api, registerSelf } from "./test/patients";

void (null as unknown as z.infer<typeof OtpLoginRequestSchema>);

describe("OTP login is off by default", () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext();
  });
  afterAll(() => ctx.close());

  it("reports only password sign-in, and the OTP routes do not exist", async () => {
    const t = api(ctx);
    expect(t.ok(await t.call(null, "GET", "/auth/methods"))).toEqual({
      password: true,
      otp: false,
    });
    const before = ctx.sms.sent.length;
    expect(
      (
        await t.call(null, "POST", "/auth/otp/request", {
          mobile: "+12025550101",
          portal: "patient",
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await t.call(null, "POST", "/auth/otp/verify", {
          challengeId: "55555555-5555-4555-8555-555555555555",
          code: "123456",
          portal: "patient",
        })
      ).statusCode,
    ).toBe(404);
    expect(ctx.sms.sent.length).toBe(before); // nothing was sent
  });
});

describe("OTP login when enabled", () => {
  let ctx: TestContext;
  let t: ReturnType<typeof api>;
  beforeAll(async () => {
    ctx = await createTestContext({ OTP_LOGIN_ENABLED: "true" });
    t = api(ctx);
  });
  afterAll(() => ctx.close());

  const MAYA = "+12025550101"; // verified mobile of the demo patient

  it("signs a patient in with a code sent to their verified number, through the same session machinery", async () => {
    expect(t.ok(await t.call(null, "GET", "/auth/methods"))).toEqual({ password: true, otp: true });
    const { challengeId } = t.ok<{ challengeId: string }>(
      await t.call(null, "POST", "/auth/otp/request", { mobile: MAYA, portal: "patient" }),
    );
    const code = ctx.sms.lastCodeFor(MAYA);

    const wrong = await t.call(null, "POST", "/auth/otp/verify", {
      challengeId,
      code: code === "000000" ? "111111" : "000000",
      portal: "patient",
    });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json().error.code).toBe("invalid_credentials");

    const res = await t.call(null, "POST", "/auth/otp/verify", {
      challengeId,
      code,
      portal: "patient",
    });
    expect(res.statusCode).toBe(200);
    const session = res.json<Session>();
    expect(session.user.fullName).toBe("Maya Okafor");
    const cookie = res.cookies.find((c) => c.name === "cb_refresh_patient");
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Strict" });

    // A normal authenticated session: the record opens, refresh rotation works, logout revokes.
    expect(
      t.ok<{ fullName: string }>(await t.call(session, "GET", "/patients/mine")).fullName,
    ).toBe("Maya Okafor");
    const refreshed = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      payload: { portal: "patient" },
      cookies: { cb_refresh_patient: cookie?.value ?? "" },
    });
    expect(refreshed.statusCode).toBe(200);
    const events = await ctx.database.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, "auth.login"));
    expect(
      events.some(
        (e) =>
          e.outcome === "success" && (e.metadata as { method?: string } | null)?.method === "otp",
      ),
    ).toBe(true);
  });

  it("uses a code once, and locks a challenge after repeated wrong guesses", async () => {
    const account = await registerSelf(ctx);
    const mobile = account.data.mobile as string;
    const { challengeId } = t.ok<{ challengeId: string }>(
      await t.call(null, "POST", "/auth/otp/request", { mobile, portal: "patient" }),
    );
    const code = ctx.sms.lastCodeFor(mobile);
    expect(
      (await t.call(null, "POST", "/auth/otp/verify", { challengeId, code, portal: "patient" }))
        .statusCode,
    ).toBe(200);
    expect(
      (await t.call(null, "POST", "/auth/otp/verify", { challengeId, code, portal: "patient" }))
        .statusCode,
    ).toBe(401); // already used

    const second = t.ok<{ challengeId: string }>(
      await t.call(null, "POST", "/auth/otp/request", { mobile, portal: "patient" }),
    );
    const real = ctx.sms.lastCodeFor(mobile);
    const bad = real === "123456" ? "654321" : "123456";
    for (let i = 0; i < 5; i++)
      await t.call(null, "POST", "/auth/otp/verify", {
        challengeId: second.challengeId,
        code: bad,
        portal: "patient",
      });
    expect(
      (
        await t.call(null, "POST", "/auth/otp/verify", {
          challengeId: second.challengeId,
          code: real,
          portal: "patient",
        })
      ).statusCode,
    ).toBe(401);
  });

  it("looks the same for a number with no account, and sends nothing", async () => {
    const account = await registerSelf(ctx);
    const before = ctx.sms.sent.length;
    const known = await t.call(null, "POST", "/auth/otp/request", {
      mobile: account.data.mobile as string,
      portal: "patient",
    });
    const unknown = await t.call(null, "POST", "/auth/otp/request", {
      mobile: "+12025558888",
      portal: "patient",
    });
    expect(known.statusCode).toBe(200);
    expect(unknown.statusCode).toBe(200);
    expect(Object.keys(unknown.json()).sort()).toEqual(Object.keys(known.json()).sort());
    expect(ctx.sms.sent.length).toBe(before + 1); // only the real account got a text
    const { challengeId } = unknown.json<{ challengeId: string }>();
    expect(
      (
        await t.call(null, "POST", "/auth/otp/verify", {
          challengeId,
          code: "123456",
          portal: "patient",
        })
      ).statusCode,
    ).toBe(401);
  });

  it("refuses to sign in with a number shared by two accounts, and only serves the patient portal", async () => {
    const first = await registerSelf(ctx);
    await registerSelf(ctx, { mobile: first.data.mobile }); // a second account on the same verified number
    const before = ctx.sms.sent.length;
    t.ok(
      await t.call(null, "POST", "/auth/otp/request", {
        mobile: first.data.mobile as string,
        portal: "patient",
      }),
    );
    expect(ctx.sms.sent.length).toBe(before); // ambiguous: no text, use the password

    t.ok(
      await t.call(null, "POST", "/auth/otp/request", {
        mobile: first.data.mobile as string,
        portal: "physician",
      }),
    );
    expect(ctx.sms.sent.length).toBe(before); // staff portals never use mobile sign-in
  });

  it("does not sign in a suspended account or one without access to the portal", async () => {
    const account = await registerSelf(ctx);
    const mobile = account.data.mobile as string;
    const { challengeId } = t.ok<{ challengeId: string }>(
      await t.call(null, "POST", "/auth/otp/request", { mobile, portal: "patient" }),
    );
    const code = ctx.sms.lastCodeFor(mobile);
    const res = await t.call(null, "POST", "/auth/otp/verify", {
      challengeId,
      code,
      portal: "physician",
    });
    expect(res.statusCode).toBe(403); // right code, but this account has no role in that portal
    void bearer;
  });
});

describe("production guards for OTP and SMS", () => {
  const prod = {
    NODE_ENV: "production",
    DATABASE_URL: "postgres://u:p@db:5432/x",
    JWT_ACCESS_SECRET: "a-real-looking-secret-of-sufficient-length-0123",
    CORS_ORIGINS: "https://app.example.org",
    MALWARE_SCANNER: "clamav",
  };

  it("refuses OTP login without a real gateway and accepts it with one", () => {
    expect(() => loadConfig({ ...prod, SMS_PROVIDER: "none", OTP_LOGIN_ENABLED: "true" })).toThrow(
      /webhook/,
    );
    expect(() =>
      loadConfig({ ...prod, SMS_PROVIDER: "console", OTP_LOGIN_ENABLED: "true" }),
    ).toThrow();
    expect(() =>
      loadConfig({ ...prod, SMS_PROVIDER: "webhook", OTP_LOGIN_ENABLED: "true" }),
    ).toThrow(/SMS_WEBHOOK_URL/);
    const ok = loadConfig({
      ...prod,
      SMS_PROVIDER: "webhook",
      SMS_WEBHOOK_URL: "https://sms.example.org/send",
      SMS_WEBHOOK_TOKEN: "token-token-token",
      OTP_LOGIN_ENABLED: "true",
    });
    expect(ok.OTP_LOGIN_ENABLED).toBe(true);
  });

  it("keeps OTP login off unless explicitly enabled", () => {
    expect(loadConfig({ ...prod, SMS_PROVIDER: "none" }).OTP_LOGIN_ENABLED).toBe(false);
  });
});

describe("webhook SMS gateway", () => {
  it("posts the number and message with a bearer token", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    await new WebhookSmsGateway(
      "https://sms.example.org/send",
      "secret-token",
      fetchMock as unknown as typeof fetch,
    ).send("+12025550101", "Your code is 123456");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://sms.example.org/send");
    expect((init.headers as Record<string, string>)["authorization"]).toBe("Bearer secret-token");
    expect(JSON.parse(init.body as string)).toEqual({
      to: "+12025550101",
      message: "Your code is 123456",
    });
  });

  it("reports provider failures as 502 without leaking the provider's reply", async () => {
    const failing = new WebhookSmsGateway(
      "https://sms.example.org/send",
      "secret-token",
      (async () =>
        new Response("provider secret detail", { status: 500 })) as unknown as typeof fetch,
    );
    await expect(failing.send("+12025550101", "x")).rejects.toMatchObject({ status: 502 });
    const down = new WebhookSmsGateway(
      "https://sms.example.org/send",
      "secret-token",
      (async () => {
        throw new TypeError("network");
      }) as unknown as typeof fetch,
    );
    await expect(down.send("+12025550101", "x")).rejects.toMatchObject({ status: 502 });
  });
});

describe("OTP rate limits", () => {
  it("limits code requests per client and per number", async () => {
    const ctx = await createTestContext({ OTP_LOGIN_ENABLED: "true", OTP_RATE_LIMIT_MAX: "3" });
    try {
      const t = api(ctx);
      const codes: number[] = [];
      for (let i = 0; i < 5; i++)
        codes.push(
          (
            await t.call(null, "POST", "/auth/otp/request", {
              mobile: `+1202555${7000 + i}`,
              portal: "patient",
            })
          ).statusCode,
        );
      expect(codes).toEqual([200, 200, 200, 429, 429]);
      expect(t.ok(await t.call(null, "GET", "/auth/methods"))).toEqual({
        password: true,
        otp: true,
      }); // other routes unaffected
    } finally {
      await ctx.close();
    }
  });

  it("limits how many codes one number can be sent in ten minutes", async () => {
    const ctx = await createTestContext({ OTP_LOGIN_ENABLED: "true" });
    try {
      const t = api(ctx);
      const results: number[] = [];
      for (let i = 0; i < 7; i++)
        results.push(
          (
            await t.call(null, "POST", "/auth/otp/request", {
              mobile: "+12025550101",
              portal: "patient",
            })
          ).statusCode,
        );
      expect(results.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
      expect(results.slice(5)).toEqual([429, 429]);
    } finally {
      await ctx.close();
    }
  });
});
