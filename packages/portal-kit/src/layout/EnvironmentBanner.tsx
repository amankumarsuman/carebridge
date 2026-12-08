import { useI18n } from "@carebridge/i18n/react";
import { useEffect } from "react";

/**
 * Reads the build-time environment label. One function, used by every portal, so the five portals
 * cannot disagree. Unset or empty means "no banner". Any other value shows one, and a value that is
 * not a known label (a typo such as "tset" or "false") falls back to TEST, so a mistake makes the
 * banner appear rather than disappear.
 */
export function resolveEnvironmentLabel(raw: unknown): "TEST" | "DEMO" | null {
  const value = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  if (value === "") return null;
  return value === "DEMO" ? "DEMO" : "TEST";
}

/** A strip pinned to the top of every page (login included) when VITE_ENV_LABEL is set at build time. */
export function EnvironmentBanner({
  label = resolveEnvironmentLabel(import.meta.env.VITE_ENV_LABEL),
}: {
  /** Test seam. Portals never pass this. */
  label?: "TEST" | "DEMO" | null;
}) {
  const { t } = useI18n();
  useEffect(() => {
    if (!label) return;
    // The stylesheet uses this flag to make room for the strip (sticky sidebar, full-height pages).
    document.documentElement.dataset["envBanner"] = label;
    return () => {
      delete document.documentElement.dataset["envBanner"];
    };
  }, [label]);
  if (!label) return null;
  return (
    <div className="cb-env-banner" role="note" data-testid="env-banner">
      {t("env.banner", { label })}
    </div>
  );
}
