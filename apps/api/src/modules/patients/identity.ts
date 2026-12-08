import type { IdentifierInput, IdentifierType } from "@carebridge/contracts";
import { AppError } from "../../http/errors";

export interface NormalizedIdentifier {
  type: IdentifierType;
  issuer: string;
  value: string;
  valueNormalized: string;
}

const AADHAAR_MESSAGE =
  "This looks like an Aadhaar number. Aadhaar is not collected or stored by this platform.";

function invalid(message: string): never {
  throw new AppError("validation_failed", "The identifier is invalid", [
    { path: "identifiers", message },
  ]);
}

/**
 * Normalizes an identifier for storage and matching, and refuses anything shaped like an
 * Aadhaar number (12 digits, with or without separators). ABHA numbers are 14 digits.
 */
export function normalizeIdentifier(
  input: Pick<IdentifierInput, "type" | "value" | "issuer">,
): NormalizedIdentifier {
  const raw = input.value.trim();
  const digitsOnly = raw.replace(/[\s-]/g, "");
  const issuer = (input.issuer ?? "").trim().toUpperCase();

  if (input.type === "abha_id") {
    if (!/^\d{14}$/.test(digitsOnly)) invalid("An ABHA number has 14 digits.");
    const f = digitsOnly;
    return {
      type: input.type,
      issuer: "",
      value: `${f.slice(0, 2)}-${f.slice(2, 6)}-${f.slice(6, 10)}-${f.slice(10)}`,
      valueNormalized: digitsOnly,
    };
  }
  if (/^\d{12}$/.test(digitsOnly)) invalid(AADHAAR_MESSAGE);

  if (input.type === "abha_address") {
    const address = raw.toLowerCase();
    if (!/^[a-z0-9][a-z0-9._]{2,31}@[a-z]{3,10}$/.test(address)) invalid("Use the form name@abdm.");
    return { type: input.type, issuer: "", value: address, valueNormalized: address };
  }

  const compact = raw.toUpperCase().replace(/[\s-]/g, "");
  if (compact.length < 3 || compact.length > 32 || !/^[A-Z0-9/._]+$/.test(compact)) {
    invalid("Use letters and digits only (3 to 32 characters).");
  }
  return { type: input.type, issuer, value: raw, valueNormalized: compact };
}

/** Shows only the last four characters. */
export function maskIdentifier(value: string): string {
  return value.length <= 4 ? "••••" : `••••${value.slice(-4)}`;
}
