import type { PortalConfig } from "@carebridge/portal-kit";
import { PatientDetailRoute, PatientListPage, RegistrationPage } from "@carebridge/patient-ui";

export const portalConfig: PortalConfig = {
  portal: "physician",
  pages: { patients: <PatientListPage basePath="/patients" /> },
  routes: [
    { path: "/patients/new", element: <RegistrationPage basePath="/patients" /> },
    { path: "/patients/:patientId", element: <PatientDetailRoute basePath="/patients" /> },
  ],
  navigation: [
    {
      id: "dashboard",
      path: "/",
      labelKey: "nav.dashboard",
      icon: "dashboard",
    },
    {
      id: "patients",
      path: "/patients",
      labelKey: "nav.patients",
      icon: "users",
      permission: "patient:read",
    },
    {
      id: "appointments",
      path: "/appointments",
      labelKey: "nav.appointments",
      icon: "calendar",
      permission: "appointment:read",
    },
    {
      id: "lab-orders",
      path: "/lab-orders",
      labelKey: "nav.labOrders",
      icon: "flask",
      permission: "lab_order:read",
    },
    {
      id: "prescriptions",
      path: "/prescriptions",
      labelKey: "nav.prescriptions",
      icon: "pill",
      permission: "prescription:read",
    },
  ],
};
