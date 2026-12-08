import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { migrate as migratePg } from "drizzle-orm/node-postgres/migrator";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import * as schema from "./schema";

export type AppDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface DatabaseHandle {
  readonly kind: "postgres" | "pglite";
  readonly db: AppDatabase;
  migrate(): Promise<void>;
  ping(): Promise<void>;
  close(): Promise<void>;
}

function migrationsFolder(): string {
  // src/db/client.ts -> ../../drizzle ; dist/*.js -> ../drizzle
  for (const relative of ["../../drizzle", "../drizzle"]) {
    const path = fileURLToPath(new URL(relative, import.meta.url));
    if (existsSync(path)) return path;
  }
  throw new Error("Migrations folder not found. Run `npm run db:generate` first.");
}

export async function createDatabase(url: string): Promise<DatabaseHandle> {
  if (url.startsWith("pglite:")) {
    // Real PostgreSQL compiled to WASM. For Docker-free development and tests only.
    const [{ PGlite }, { drizzle }, { migrate }] = await Promise.all([
      import("@electric-sql/pglite"),
      import("drizzle-orm/pglite"),
      import("drizzle-orm/pglite/migrator"),
    ]);
    const location = url.slice("pglite://".length);
    const inMemory = location === "memory" || location === "";
    // PGlite does not create missing parent directories itself.
    if (!inMemory) mkdirSync(location, { recursive: true });
    const client = new PGlite(inMemory ? undefined : location);
    await client.waitReady;
    const db = drizzle(client, { schema, casing: "snake_case" });
    return {
      kind: "pglite",
      db,
      migrate: () => migrate(db, { migrationsFolder: migrationsFolder() }),
      ping: async () => void (await db.execute(sql`select 1`)),
      close: () => client.close(),
    };
  }

  const { Pool } = await import("pg");
  const pool = new Pool({ connectionString: url, max: 10 });
  const db = drizzlePg(pool, { schema, casing: "snake_case" });
  return {
    kind: "postgres",
    db,
    migrate: () => migratePg(db, { migrationsFolder: migrationsFolder() }),
    ping: async () => void (await db.execute(sql`select 1`)),
    close: () => pool.end(),
  };
}
