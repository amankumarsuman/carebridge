import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

const boolean = z.enum(["true", "false"]).transform((value) => value === "true");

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
  AUTO_MIGRATE: boolean.default(false),
  /** Development only. Seeds fictional organizations and accounts from @carebridge/demo-data. */
  AUTO_SEED_DEMO: boolean.default(false),
  DEMO_SEED_PASSWORD: z.string().min(12).optional(),
  /** `console` prints one-time codes to the API log (development only). `none` disables SMS until a real gateway is added. */
  SMS_PROVIDER: z.enum(["console", "none"]).default("console"),
  /** Development only: where the console SMS gateway appends messages. */
  SMS_OUTBOX_FILE: z.string().min(1).default(".data/sms-outbox.jsonl"),
  /** Where patient documents are stored (local disk for now; swap FileStorage for S3 later). */
  UPLOAD_DIR: z.string().min(1).default(".data/uploads"),
});

export type AppConfig = z.infer<typeof EnvSchema> & { isProduction: boolean };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(env);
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
    if (config.CORS_ORIGINS.length === 0)
      problems.push("CORS_ORIGINS must list the portal origins");
    if (problems.length)
      throw new Error(`Unsafe production configuration:\n  - ${problems.join("\n  - ")}`);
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
