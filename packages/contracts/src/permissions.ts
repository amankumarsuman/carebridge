import type { Role } from "./portals";

export const PERMISSIONS = [
  // Self-service. Checked against the signed-in user's own patient record (or one they represent).
  "own_record:read",
  "own_appointment:read",
  "own_lab_result:read",
  "own_prescription:read",
  "own_profile:write",
  "own_consent:manage",
  "own_family:manage",
  "own_document:write",
  "own_access_history:read",
  // Patient management, organization-scoped
  "patient:search",
  "patient:register",
  "patient:read", // demographics of patients associated with the organization
  "patient:write", // demographic edits
  "patient:link", // associate an existing platform patient with the organization
  "patient:assign_provider",
  "patient:read_clinical", // clinical profile and documents (still needs a care relationship)
  "patient:write_clinical",
  "patient:break_glass",
  // Other clinical modules (not built yet)
  "appointment:read",
  "appointment:write",
  "lab_order:read",
  "lab_order:write",
  "lab_result:read",
  "lab_result:write",
  "prescription:read",
  "prescription:write",
  "prescription:dispense",
  "inventory:read",
  "inventory:write",
  // Organization administration
  "organization:read",
  "member:read",
  "member:manage",
  "audit:read",
  // Platform administration (super admin only, never grants clinical data access)
  "platform:organizations:manage",
  "platform:users:manage",
  "platform:patients:manage",
  "platform:patients:merge",
  "platform:audit:read",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const pharmacist: Permission[] = [
  "prescription:read",
  "prescription:dispense",
  "inventory:read",
  "inventory:write",
];
const orgAdmin: Permission[] = ["organization:read", "member:read", "member:manage", "audit:read"];
const registration: Permission[] = [
  "patient:search",
  "patient:register",
  "patient:read",
  "patient:write",
  "patient:link",
];

/**
 * Single source of truth for what each role may do inside the organization
 * where the role was granted. Frontend and API both import this map.
 *
 * Lab and pharmacy staff get no patient permission yet: their access is limited to patients on
 * assigned orders, which needs the order modules.
 */
export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  patient: [
    "own_record:read",
    "own_appointment:read",
    "own_lab_result:read",
    "own_prescription:read",
    "own_profile:write",
    "own_consent:manage",
    "own_family:manage",
    "own_document:write",
    "own_access_history:read",
  ],
  physician: [
    ...registration,
    "patient:read_clinical",
    "patient:write_clinical",
    "patient:break_glass",
    "appointment:read",
    "appointment:write",
    "lab_order:read",
    "lab_order:write",
    "lab_result:read",
    "prescription:read",
    "prescription:write",
  ],
  clinic_admin: [
    ...orgAdmin,
    ...registration,
    "patient:assign_provider",
    "appointment:read",
    "appointment:write",
  ],
  receptionist: [...registration, "appointment:read", "appointment:write"],
  lab_technician: ["lab_order:read", "lab_result:read", "lab_result:write"],
  lab_admin: ["lab_order:read", "lab_result:read", "lab_result:write", ...orgAdmin],
  pharmacist,
  pharmacy_admin: [...pharmacist, ...orgAdmin],
  super_admin: [
    "organization:read",
    "member:read",
    "audit:read",
    "platform:organizations:manage",
    "platform:users:manage",
    "platform:patients:manage",
    "platform:patients:merge",
    "platform:audit:read",
  ],
};

export function roleHasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}
