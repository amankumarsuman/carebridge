import { createApiDashboardSource, mountPortal } from "@carebridge/portal-kit";
import { portalConfig } from "./portal.config";

const apiBaseUrl = import.meta.env.VITE_API_URL ?? "http://localhost:4000";

async function start() {
  // Demo data lives in its own package and is only loaded when explicitly enabled.
  // With VITE_DEMO_DATA unset or "false", this branch (and the package) is dropped from the build.
  if (import.meta.env.VITE_DEMO_DATA === "true") {
    const demo = await import("@carebridge/demo-data");
    mountPortal({
      config: portalConfig,
      apiBaseUrl,
      dashboardSource: demo.createDemoDashboardSource(),
      demoAccountEmails: demo.demoEmailsForPortal(portalConfig.portal),
    });
    return;
  }
  mountPortal({ config: portalConfig, apiBaseUrl, dashboardSource: createApiDashboardSource() });
}

void start();
