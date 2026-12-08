import type { DashboardDataSource } from "@carebridge/contracts";
import type { MessageKey } from "@carebridge/i18n";
import { createContext, useContext } from "react";

export type PortalDashboardSource = DashboardDataSource<MessageKey>;

/**
 * Production source. Clinical modules are not built yet, so there is nothing to
 * show: the dashboard renders its empty state instead of inventing numbers.
 */
export function createApiDashboardSource(): PortalDashboardSource {
  return { kind: "api", load: () => Promise.resolve(null) };
}

const DashboardSourceContext = createContext<PortalDashboardSource>(createApiDashboardSource());

export const DashboardSourceProvider = DashboardSourceContext.Provider;

export function useDashboardSource(): PortalDashboardSource {
  return useContext(DashboardSourceContext);
}
