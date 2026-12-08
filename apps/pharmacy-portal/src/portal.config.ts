import type { PortalConfig } from "@carebridge/portal-kit";

export const portalConfig: PortalConfig = {
  portal: "pharmacy",
  navigation: [
    {
      id: "dashboard",
      path: "/",
      labelKey: "nav.dashboard",
      icon: "dashboard",
    },
    {
      id: "prescriptions",
      path: "/prescriptions",
      labelKey: "nav.prescriptions",
      icon: "pill",
      permission: "prescription:read",
    },
    {
      id: "dispensing",
      path: "/dispensing",
      labelKey: "nav.dispensing",
      icon: "box",
      permission: "prescription:dispense",
    },
    {
      id: "inventory",
      path: "/inventory",
      labelKey: "nav.inventory",
      icon: "box",
      permission: "inventory:read",
    },
  ],
};
