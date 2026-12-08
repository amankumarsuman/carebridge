import { sql } from "drizzle-orm";
import { counters } from "../../db/schema";
import type { Db } from "./util";

/**
 * Atomically increments a named sequence. The upsert takes a row lock, so concurrent
 * registrations can never receive the same number. Call inside the creating transaction
 * so a rolled-back registration does not leave a hole in the sequence.
 */
export async function nextCounter(tx: Db, scope: string): Promise<number> {
  const [row] = await tx
    .insert(counters)
    .values({ scope, lastValue: 1 })
    .onConflictDoUpdate({
      target: counters.scope,
      set: { lastValue: sql`${counters.lastValue} + 1` },
    })
    .returning({ value: counters.lastValue });
  if (!row) throw new Error(`Counter ${scope} did not return a value`);
  return row.value;
}

export async function nextPatientCode(tx: Db, now: Date = new Date()): Promise<string> {
  const year = now.getUTCFullYear();
  const value = await nextCounter(tx, `patient_code:${year}`);
  return `PAT-${year}-${String(value).padStart(6, "0")}`;
}

export async function nextMrn(tx: Db, organizationId: string, slug: string): Promise<string> {
  const value = await nextCounter(tx, `mrn:${organizationId}`);
  const prefix = slug
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 24);
  return `${prefix}-${String(value).padStart(6, "0")}`;
}
