import type { Portal, Session } from "@carebridge/contracts";
import { DEMO_EMAIL_DOMAIN } from "@carebridge/demo-data/accounts";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app";
import { loadConfig, type AppConfig } from "../config";
import { createDatabase, type DatabaseHandle } from "../db/client";
import { seedDemoData } from "../db/demo/seed";
import type { SmsGateway } from "../infra/sms";
import type { MalwareScanner } from "../infra/scanner";
import { MemoryStorage } from "../infra/storage";

export const TEST_PASSWORD = "Test-Only-Password-123";
export const demoEmail = (name: string) => `${name}@${DEMO_EMAIL_DOMAIN}`;

/** Captures outgoing text messages so tests can read one-time codes. */
export class CapturingSms implements SmsGateway {
  readonly sent: { to: string; message: string }[] = [];
  send(to: string, message: string): Promise<void> {
    this.sent.push({ to, message });
    return Promise.resolve();
  }
  lastCodeFor(mobile: string): string {
    const message = [...this.sent].reverse().find((m) => m.to === mobile)?.message;
    const code = message?.match(/\b(\d{6})\b/)?.[1];
    if (!code) throw new Error(`No code was sent to ${mobile}`);
    return code;
  }
}

export interface TestContext {
  sms: CapturingSms;
  app: FastifyInstance;
  database: DatabaseHandle;
  config: AppConfig;
  login(name: string, portal: Portal): Promise<{ session: Session; cookie: string }>;
  close(): Promise<void>;
}

export async function createTestContext(
  overrides: Record<string, string> = {},
  extras: { scanner?: MalwareScanner } = {},
): Promise<TestContext> {
  const config = loadConfig({
    NODE_ENV: "test",
    DATABASE_URL: "pglite://memory",
    JWT_ACCESS_SECRET: "test-secret-test-secret-test-secret-123456",
    DEMO_SEED_PASSWORD: TEST_PASSWORD,
    CORS_ORIGINS: "http://localhost:5173",
    LOGIN_RATE_LIMIT_MAX: "1000",
    OTP_RATE_LIMIT_MAX: "1000",
    LOG_LEVEL: "silent",
    ...overrides,
  });
  const database = await createDatabase(config.DATABASE_URL);
  await database.migrate();
  await seedDemoData(database.db, config);
  const sms = new CapturingSms();
  const app = await buildApp({
    config,
    db: database.db,
    ping: database.ping,
    logger: false,
    sms,
    storage: new MemoryStorage(),
    ...(extras.scanner ? { scanner: extras.scanner } : {}),
  });
  await app.ready();

  return {
    sms,
    app,
    database,
    config,
    async login(name, portal) {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        payload: { email: demoEmail(name), password: TEST_PASSWORD, portal },
      });
      if (response.statusCode !== 200) throw new Error(`login failed: ${response.body}`);
      const cookie = response.cookies.find((c) => c.name === `cb_refresh_${portal}`);
      if (!cookie) throw new Error("refresh cookie missing");
      return { session: response.json<Session>(), cookie: cookie.value };
    },
    async close() {
      await app.close();
      await database.close();
    },
  };
}

export const bearer = (session: Session) => ({ authorization: `Bearer ${session.accessToken}` });
