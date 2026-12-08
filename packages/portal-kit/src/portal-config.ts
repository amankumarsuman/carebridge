import type { Permission, Portal } from "@carebridge/contracts";
import type { MessageKey } from "@carebridge/i18n";
import type { IconName } from "@carebridge/ui";
import type { ReactElement } from "react";

export interface NavItemConfig {
  id: string;
  /** Path relative to the portal root, e.g. "/patients". */
  path: string;
  labelKey: MessageKey;
  icon: IconName;
  /** Item is hidden unless the user holds this permission in the active organization. */
  permission?: Permission;
}

export interface PortalRoute {
  path: string;
  element: ReactElement;
  /** Public routes render outside the signed-in shell (for example self-registration). */
  public?: boolean;
}

export interface PortalConfig {
  portal: Portal;
  navigation: readonly NavItemConfig[];
  /** Replaces the "coming soon" page for a navigation item, keyed by item id. */
  pages?: Record<string, ReactElement>;
  /** Extra routes such as /patients/new or /patients/:patientId. */
  routes?: readonly PortalRoute[];
  /** Shows a "create account" link on the login page. */
  registrationPath?: string;
}
