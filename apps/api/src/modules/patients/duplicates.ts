import type { DuplicateMatch } from "@carebridge/contracts";

export interface CandidateFacts {
  firstName: string;
  lastName: string;
  dateOfBirth: string;
}

export interface MatchSignals {
  identifier: boolean;
  mobile: boolean;
  dateOfBirth: boolean;
  name: boolean;
}

const normalizeWord = (word: string) =>
  word
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}]/gu, "");

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0] as number;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = row[j] as number;
      row[j] = Math.min(
        (row[j] as number) + 1,
        (row[j - 1] as number) + 1,
        prev + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      prev = temp;
    }
  }
  return row[b.length] as number;
}

function wordSimilarity(a: string, b: string): number {
  const x = normalizeWord(a);
  const y = normalizeWord(b);
  if (!x || !y) return 0;
  return 1 - editDistance(x, y) / Math.max(x.length, y.length);
}

/**
 * Two names are "similar" when first and last names each match closely (tolerating spelling
 * variants and diacritics), in either order. Middle names are ignored. A shared surname alone
 * never matches.
 */
export function namesSimilar(
  a: Pick<CandidateFacts, "firstName" | "lastName">,
  b: Pick<CandidateFacts, "firstName" | "lastName">,
): boolean {
  const THRESHOLD = 0.75;
  const straight = Math.min(
    wordSimilarity(a.firstName, b.firstName),
    wordSimilarity(a.lastName, b.lastName),
  );
  const swapped = Math.min(
    wordSimilarity(a.firstName, b.lastName),
    wordSimilarity(a.lastName, b.firstName),
  );
  return Math.max(straight, swapped) >= THRESHOLD;
}

/**
 * Decides how strongly a candidate resembles the person being registered.
 * Returns null when the evidence is too weak to mention. Never decides to merge.
 */
export function classifyMatch(signals: MatchSignals): "high" | "medium" | null {
  if (signals.identifier) return "high";
  if (signals.mobile && signals.dateOfBirth && signals.name) return "high";
  if (signals.mobile && signals.dateOfBirth) return "medium"; // e.g. twins sharing a parent's phone
  if (signals.dateOfBirth && signals.name) return "medium";
  if (signals.mobile && signals.name) return "medium";
  return null;
}

export const reasonsFrom = (signals: MatchSignals): DuplicateMatch["reasons"] => [
  ...(signals.identifier ? (["identifier"] as const) : []),
  ...(signals.mobile ? (["mobile"] as const) : []),
  ...(signals.dateOfBirth ? (["date_of_birth"] as const) : []),
  ...(signals.name ? (["name"] as const) : []),
];
