import { z } from "zod";

export const PORTALS = ["patient", "physician", "laboratory", "pharmacy", "super_admin"] as const;
export const PortalSchema = z.enum(PORTALS);
export type Portal = z.infer<typeof PortalSchema>;

/** UI languages. en, es, ar have complete catalogues; the Indian languages have core catalogues and fall back to English. */
export const LOCALES = [
  "en",
  "es",
  "ar",
  "hi",
  "bn",
  "te",
  "mr",
  "ta",
  "gu",
  "kn",
  "ml",
  "pa",
  "or",
  "as",
  "ur",
  "mai",
] as const;
export const LocaleSchema = z.enum(LOCALES);
export type Locale = z.infer<typeof LocaleSchema>;
export const DEFAULT_LOCALE: Locale = "en";

export const ORGANIZATION_TYPES = ["platform", "clinic", "laboratory", "pharmacy"] as const;
export const OrganizationTypeSchema = z.enum(ORGANIZATION_TYPES);
export type OrganizationType = z.infer<typeof OrganizationTypeSchema>;

export const ROLES = [
  "patient",
  "physician",
  "clinic_admin",
  "receptionist",
  "lab_technician",
  "lab_admin",
  "pharmacist",
  "pharmacy_admin",
  "super_admin",
] as const;
export const RoleSchema = z.enum(ROLES);
export type Role = z.infer<typeof RoleSchema>;

/** The kind of organization a role can be granted in. */
export const ROLE_ORGANIZATION_TYPE: Record<Role, OrganizationType> = {
  // A patient identity is global, so the account belongs to the platform. Clinics are linked
  // through patient_organizations, never through the patient's role.
  patient: "platform",
  physician: "clinic",
  clinic_admin: "clinic",
  receptionist: "clinic",
  lab_technician: "laboratory",
  lab_admin: "laboratory",
  pharmacist: "pharmacy",
  pharmacy_admin: "pharmacy",
  super_admin: "platform",
};

/** The one portal each role signs in to. */
export const ROLE_PORTAL: Record<Role, Portal> = {
  patient: "patient",
  physician: "physician",
  clinic_admin: "physician",
  receptionist: "physician",
  lab_technician: "laboratory",
  lab_admin: "laboratory",
  pharmacist: "pharmacy",
  pharmacy_admin: "pharmacy",
  super_admin: "super_admin",
};

export function rolesForPortal(portal: Portal): Role[] {
  return ROLES.filter((role) => ROLE_PORTAL[role] === portal);
}

export function isRoleAllowedInPortal(role: Role, portal: Portal): boolean {
  return ROLE_PORTAL[role] === portal;
}
