import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

const boolean = z.enum(["true", "false"]).transform((value) => value === "true");
export const MIN_DEMO_ADMIN_PASSWORD = 16;

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_HOST: z.string().min(1).default("0.0.0.0"),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  /** `postgres://…` for PostgreSQL, or `pglite://<dir>` / `pglite://memory` for Docker-free local development. */
  DATABASE_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).default(900),
  REFRESH_TOKEN_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(300)
    .default(60 * 60 * 24 * 7),
  /** Comma-separated list of browser origins allowed to call the API. */
  CORS_ORIGINS: z
    .string()
    .default("")
    .transform((value) =>
      value
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
  TRUST_PROXY: boolean.default(false),
  LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(10),
  /** One-time-code requests per IP per minute (registration, linking, OTP sign-in). */
  OTP_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(5),
  AUTO_MIGRATE: boolean.default(false),
  /** Development only. Seeds fictional organizations and accounts from @carebridge/demo-data. */
  AUTO_SEED_DEMO: boolean.default(false),
  DEMO_SEED_PASSWORD: z.string().min(12).optional(),
  /**
   * Whether the demo seed creates the two demo super-admin accounts. Default true for local development.
   * Set false on any publicly reachable test site so that no platform-wide account exists unless you create one.
   */
  DEMO_SEED_ADMINS: boolean.default(true),
  /**
   * A separate, longer password for the demo super admins. Only used, and only checked, when DEMO_SEED_ADMINS=true:
   * then it must be at least 16 characters, differ from DEMO_SEED_PASSWORD, and (when the demo seed runs at start-up)
   * it is required. When DEMO_SEED_ADMINS=false it is ignored, whatever it contains.
   */
  DEMO_ADMIN_PASSWORD: z.string().optional(),
  /** `console` prints one-time codes to the API log (development only). `none` disables SMS until a real gateway is added. */
  SMS_PROVIDER: z.enum(["console", "none", "webhook"]).default("console"),
  /** `webhook` posts `{ to, message }` as JSON to this URL (a generic provider adapter, not yet verified against a real provider). */
  SMS_WEBHOOK_URL: z.url().optional(),
  SMS_WEBHOOK_TOKEN: z.string().min(8).optional(),
  /** Mobile OTP sign-in for patients. Off until a real SMS gateway is configured and tested. */
  OTP_LOGIN_ENABLED: boolean.default(false),
  /** Uploads are scanned before storage. Production requires `clamav` and fails closed if it is unreachable. */
  MALWARE_SCANNER: z.enum(["none", "clamav"]).default("none"),
  CLAMAV_HOST: z.string().min(1).default("127.0.0.1"),
  CLAMAV_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
  /** Development only: where the console SMS gateway appends messages. */
  SMS_OUTBOX_FILE: z.string().min(1).default(".data/sms-outbox.jsonl"),
  /** Where patient documents are stored (local disk for now; swap FileStorage for S3 later). */
  UPLOAD_DIR: z.string().min(1).default(".data/uploads"),
});

export type AppConfig = z.infer<typeof EnvSchema> & { isProduction: boolean };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  // docker compose passes unset optional values as empty strings; treat those as "not set".
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ""));
  const parsed = EnvSchema.safeParse(cleaned);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((i) => `  - ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  const config = parsed.data;

  if (config.NODE_ENV === "production") {
    const problems: string[] = [];
    if (config.DATABASE_URL.startsWith("pglite:"))
      problems.push("DATABASE_URL must be PostgreSQL in production");
    if (config.AUTO_SEED_DEMO) problems.push("AUTO_SEED_DEMO must be false in production");
    if (/replace|change-?me|example/i.test(config.JWT_ACCESS_SECRET))
      problems.push("JWT_ACCESS_SECRET is a placeholder");
    if (config.SMS_PROVIDER === "console")
      problems.push("SMS_PROVIDER=console prints one-time codes to logs; use a real gateway");
    if (config.MALWARE_SCANNER === "none")
      problems.push("MALWARE_SCANNER must be clamav so uploads are scanned");
    if (config.OTP_LOGIN_ENABLED && config.SMS_PROVIDER !== "webhook")
      problems.push("OTP_LOGIN_ENABLED needs a real SMS gateway (SMS_PROVIDER=webhook)");
    if (config.CORS_ORIGINS.length === 0)
      problems.push("CORS_ORIGINS must list the portal origins");
    if (problems.length)
      throw new Error(`Unsafe production configuration:\n  - ${problems.join("\n  - ")}`);
  }
  if (config.SMS_PROVIDER === "webhook" && (!config.SMS_WEBHOOK_URL || !config.SMS_WEBHOOK_TOKEN)) {
    throw new Error("SMS_PROVIDER=webhook requires SMS_WEBHOOK_URL and SMS_WEBHOOK_TOKEN");
  }
  if (config.DEMO_SEED_ADMINS) {
    const adminPassword = config.DEMO_ADMIN_PASSWORD;
    if (config.AUTO_SEED_DEMO && !adminPassword) {
      throw new Error(
        "DEMO_SEED_ADMINS=true requires DEMO_ADMIN_PASSWORD (min 16 characters). Set DEMO_SEED_ADMINS=false to seed no super admins.",
      );
    }
    if (adminPassword !== undefined && adminPassword.length < MIN_DEMO_ADMIN_PASSWORD) {
      throw new Error(`DEMO_ADMIN_PASSWORD must be at least ${MIN_DEMO_ADMIN_PASSWORD} characters`);
    }
    if (adminPassword !== undefined && /replace-with/i.test(adminPassword)) {
      throw new Error(
        "DEMO_ADMIN_PASSWORD is still the placeholder from .env.example; run `npm run setup`",
      );
    }
    if (adminPassword !== undefined && adminPassword === config.DEMO_SEED_PASSWORD) {
      throw new Error("DEMO_ADMIN_PASSWORD must differ from DEMO_SEED_PASSWORD");
    }
  }
  if (config.AUTO_SEED_DEMO && !config.DEMO_SEED_PASSWORD) {
    throw new Error("AUTO_SEED_DEMO=true requires DEMO_SEED_PASSWORD (min 12 characters)");
  }
  return { ...config, isProduction: config.NODE_ENV === "production" };
}

/** Loads the repository `.env` without overriding variables that are already set (e.g. by Docker). */
export function loadDotenv(): void {
  for (const candidate of [resolve(process.cwd(), ".env"), resolve(process.cwd(), "../../.env")]) {
    if (existsSync(candidate)) {
      process.loadEnvFile(candidate);
      return;
    }
  }
}
