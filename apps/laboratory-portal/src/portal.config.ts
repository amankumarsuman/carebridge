import type { PortalConfig } from "@carebridge/portal-kit";

export const portalConfig: PortalConfig = {
  portal: "laboratory",
  navigation: [
    {
      id: "dashboard",
      path: "/",
      labelKey: "nav.dashboard",
      icon: "dashboard",
    },
    {
      id: "orders",
      path: "/orders",
      labelKey: "nav.orders",
      icon: "file",
      permission: "lab_order:read",
    },
    {
      id: "samples",
      path: "/samples",
      labelKey: "nav.samples",
      icon: "flask",
      permission: "lab_order:read",
    },
    {
      id: "results",
      path: "/results",
      labelKey: "nav.results",
      icon: "clipboard",
      permission: "lab_result:read",
    },
  ],
};
