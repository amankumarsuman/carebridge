import { ApiClientError } from "@carebridge/portal-kit";
import type { MessageKey } from "@carebridge/i18n";

/** Maps API failures to a localized message. Server text is English-only, so the UI never shows it directly. */
export function errorMessageKey(error: unknown): MessageKey {
  if (!(error instanceof ApiClientError)) return "error.generic";
  switch (error.code) {
    case "validation_failed":
      return "error.validation";
    case "conflict":
      return "error.conflict";
    case "forbidden":
    case "portal_access_denied":
      return "error.forbidden";
    case "not_found":
      return "error.notFound";
    case "rate_limited":
      return "error.rateLimited";
    case "network_error":
      return "error.network";
    case "unauthenticated":
      return "error.sessionExpired";
    default:
      return "error.generic";
  }
}

/** Field paths the server (or a client-side schema check) flagged, such as "address.postalCode". */
export function invalidPaths(error: unknown): Set<string> {
  return new Set(error instanceof ApiClientError ? (error.details ?? []).map((d) => d.path) : []);
}

export const isConflict = (error: unknown): boolean =>
  error instanceof ApiClientError && error.code === "conflict";
export const hasDetail = (error: unknown, path: string): boolean =>
  error instanceof ApiClientError && Boolean(error.details?.some((d) => d.path === path));
