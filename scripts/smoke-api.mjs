#!/usr/bin/env node
// Smoke test for the BUILT API (apps/api/dist). Run `npm run build -w @carebridge/api` first.
// Starts the server on a throwaway in-memory database and checks that migrations apply from the
// packaged folder and that a patient can self-register. Exits non-zero on any failure.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const root = resolve(import.meta.dirname, "..");
const dir = mkdtempSync(join(tmpdir(), "carebridge-smoke-"));
const outbox = join(dir, "sms.jsonl");
const port = 4010 + Math.floor(Math.random() * 500);
const base = `http://127.0.0.1:${port}`;

const server = spawn(process.execPath, ["dist/server.js"], {
  cwd: join(root, "apps/api"),
  env: {
    ...process.env,
    NODE_ENV: "development",
    API_HOST: "127.0.0.1",
    API_PORT: String(port),
    DATABASE_URL: "pglite://memory",
    JWT_ACCESS_SECRET: "smoke-test-secret-smoke-test-secret-123",
    AUTO_MIGRATE: "true",
    AUTO_SEED_DEMO: "false",
    LOG_LEVEL: "warn",
    CORS_ORIGINS: "http://localhost:5173",
    SMS_PROVIDER: "console",
    SMS_OUTBOX_FILE: outbox,
    UPLOAD_DIR: join(dir, "uploads"),
  },
  stdio: ["ignore", "inherit", "inherit"],
});

const post = (path, body, token) =>
  fetch(`${base}/api/v1${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });

let failed = false;
try {
  for (let i = 0; i < 40; i++) {
    try {
      if ((await fetch(`${base}/ready`)).ok) break;
    } catch {
      /* not up yet */
    }
    await sleep(500);
    if (i === 39) throw new Error("API did not become ready");
  }
  console.log("ready: migrations applied from the packaged folder");

  const mobile = "+12025557777";
  const otp = await (await post("/patient-registration/otp", { mobile })).json();
  const last = readFileSync(outbox, "utf8").trim().split("\n").at(-1);
  const code = /\b(\d{6})\b/.exec(JSON.parse(last).message)?.[1];
  if (!code) throw new Error("no one-time code was written to the outbox");

  const res = await post("/patient-registration", {
    firstName: "Smoke",
    lastName: "Test",
    dateOfBirth: "1990-01-01",
    gender: "female",
    mobile,
    preferredLanguage: "en",
    address: {
      line1: "1 Street",
      city: "City",
      district: "District",
      state: "State",
      country: "US",
      postalCode: "12345",
    },
    email: "smoke@example.org",
    password: "a-long-enough-password",
    challengeId: otp.challengeId,
    code,
    noticeVersion: "2026-01",
  });
  if (!res.ok) throw new Error(`self-registration failed: ${res.status} ${await res.text()}`);
  const session = await res.json();
  if (session.memberships[0]?.organizationType !== "platform")
    throw new Error("patient is not on the platform organization");

  const mine = await (
    await fetch(`${base}/api/v1/patients/mine`, {
      headers: { authorization: `Bearer ${session.accessToken}` },
    })
  ).json();
  if (!/^PAT-\d{4}-\d{6}$/.test(mine.patientCode))
    throw new Error(`unexpected Patient ID ${mine.patientCode}`);
  console.log(`self-registered ${mine.patientCode} (basis: ${mine.access.basis})`);
  console.log("smoke test passed");
} catch (error) {
  failed = true;
  console.error("smoke test FAILED:", error instanceof Error ? error.message : error);
} finally {
  server.kill();
  rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
