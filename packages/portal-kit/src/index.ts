export { PortalApp, mountPortal, type PortalAppProps } from "./PortalApp";
export { useAuth, AuthProvider, type AuthContextValue } from "./auth/AuthProvider";
export { ApiClient, ApiClientError } from "./api/client";
export {
  createApiDashboardSource,
  DashboardSourceProvider,
  useDashboardSource,
  type PortalDashboardSource,
} from "./dashboard/source";
export type { NavItemConfig, PortalConfig, PortalRoute } from "./portal-config";
export { EnvironmentBanner, resolveEnvironmentLabel } from "./layout/EnvironmentBanner";
