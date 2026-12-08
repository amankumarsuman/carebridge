import type { AppDatabase } from "../../db/client";

/** A database handle or an open transaction. */
export type Db = AppDatabase;

export function computeAge(dateOfBirth: string, now: Date = new Date()): number {
  const [y, m, d] = dateOfBirth.split("-").map(Number) as [number, number, number];
  let age = now.getUTCFullYear() - y;
  const beforeBirthday =
    now.getUTCMonth() + 1 < m || (now.getUTCMonth() + 1 === m && now.getUTCDate() < d);
  if (beforeBirthday) age -= 1;
  return Math.max(age, 0);
}

export function buildFullName(
  first: string,
  middle: string | null | undefined,
  last: string,
): string {
  return [first, middle, last]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" ");
}

const maskWord = (word: string) => [...word][0] + "*".repeat(Math.min([...word].length - 1, 5));

/** "Maya Okafor" becomes "M*** O*****": enough to recognize a match, not enough to identify a person. */
export function maskName(first: string, last: string): string {
  return `${maskWord(first)} ${maskWord(last)}`;
}

export function maskMobile(mobile: string): string {
  return `${mobile.slice(0, 3)}${"*".repeat(Math.max(mobile.length - 5, 3))}${mobile.slice(-2)}`;
}

export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export const normalizeEmail = (email: string) => email.trim().toLowerCase();
