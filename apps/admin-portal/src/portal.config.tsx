import type { PortalConfig } from "@carebridge/portal-kit";
import { AdminPatientsPage } from "@carebridge/patient-ui";

export const portalConfig: PortalConfig = {
  portal: "super_admin",
  pages: { patients: <AdminPatientsPage /> },
  navigation: [
    {
      id: "dashboard",
      path: "/",
      labelKey: "nav.dashboard",
      icon: "dashboard",
    },
    {
      id: "organizations",
      path: "/organizations",
      labelKey: "nav.organizations",
      icon: "building",
      permission: "platform:organizations:manage",
    },
    {
      id: "patients",
      path: "/patients",
      labelKey: "nav.patients",
      icon: "users",
      permission: "platform:patients:manage",
    },
    {
      id: "users",
      path: "/users",
      labelKey: "nav.users",
      icon: "users",
      permission: "platform:users:manage",
    },
    {
      id: "audit-log",
      path: "/audit-log",
      labelKey: "nav.auditLog",
      icon: "shield",
      permission: "audit:read",
    },
  ],
};
