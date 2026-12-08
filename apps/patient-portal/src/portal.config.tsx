import type { PortalConfig } from "@carebridge/portal-kit";
import { MyRecordRoute, SelfRegistrationPage } from "@carebridge/patient-ui";

export const portalConfig: PortalConfig = {
  portal: "patient",
  registrationPath: "/register",
  pages: { records: <MyRecordRoute basePath="/records" /> },
  routes: [
    { path: "/register", element: <SelfRegistrationPage />, public: true },
    { path: "/records/:patientId", element: <MyRecordRoute basePath="/records" /> },
  ],
  navigation: [
    {
      id: "dashboard",
      path: "/",
      labelKey: "nav.dashboard",
      icon: "dashboard",
    },
    {
      id: "appointments",
      path: "/appointments",
      labelKey: "nav.appointments",
      icon: "calendar",
      permission: "own_appointment:read",
    },
    {
      id: "records",
      path: "/records",
      labelKey: "nav.records",
      icon: "file",
      permission: "own_record:read",
    },
    {
      id: "lab-results",
      path: "/lab-results",
      labelKey: "nav.labResults",
      icon: "flask",
      permission: "own_lab_result:read",
    },
    {
      id: "prescriptions",
      path: "/prescriptions",
      labelKey: "nav.prescriptions",
      icon: "pill",
      permission: "own_prescription:read",
    },
  ],
};
