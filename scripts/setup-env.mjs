#!/usr/bin/env node
// Creates .env from .env.example with freshly generated random secrets.
//   node scripts/setup-env.mjs            -> PostgreSQL (docker compose)
//   node scripts/setup-env.mjs --pglite   -> Docker-free local database in .data/pglite
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const target = resolve(root, ".env");
const force = process.argv.includes("--force");
const pglite = process.argv.includes("--pglite");

if (existsSync(target) && !force) {
  console.log(".env already exists. Use --force to overwrite it.");
  process.exit(0);
}

const secret = () => randomBytes(24).toString("base64url");
const pgPassword = secret();
const replacements = {
  JWT_ACCESS_SECRET: randomBytes(48).toString("base64url"),
  DEMO_SEED_PASSWORD: `Demo-${secret()}`,
  DEMO_ADMIN_PASSWORD: `Admin-${secret()}`,
  POSTGRES_PASSWORD: pgPassword,
  DATABASE_URL: pglite
    ? "pglite://.data/pglite"
    : `postgres://carebridge:${pgPassword}@localhost:5432/carebridge`,
};

const output = readFileSync(resolve(root, ".env.example"), "utf8")
  .split("\n")
  .map((line) => {
    const key = line.split("=")[0];
    return key && key in replacements && !line.startsWith("#")
      ? `${key}=${replacements[key]}`
      : line;
  })
  .join("\n");

writeFileSync(target, output, { mode: 0o600 });
const demoPassword = replacements.DEMO_SEED_PASSWORD;
console.log(`Created .env (${pglite ? "pglite" : "postgres"} database).`);
console.log(`Demo accounts share this password: ${demoPassword}`);
console.log(
  `The two demo super admins use their own password: ${replacements.DEMO_ADMIN_PASSWORD}`,
);
