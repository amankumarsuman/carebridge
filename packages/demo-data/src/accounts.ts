import {
  ROLE_PORTAL,
  type Locale,
  type OrganizationType,
  type Portal,
  type Role,
} from "@carebridge/contracts";

/**
 * Fictional organizations and accounts used by the demo seed and the demo login hint.
 * Passwords are never stored here: the seed reads DEMO_SEED_PASSWORD from the environment.
 */
export interface DemoOrganization {
  slug: string;
  name: string;
  type: OrganizationType;
}

export interface DemoAccount {
  email: string;
  fullName: string;
  locale: Locale;
  memberships: { organizationSlug: string; role: Role }[];
}

export const DEMO_EMAIL_DOMAIN = "demo.carebridge.test";

export const DEMO_ORGANIZATIONS: readonly DemoOrganization[] = [
  { slug: "carebridge-platform", name: "CareBridge Platform", type: "platform" },
  { slug: "riverside-clinic", name: "Riverside Family Clinic", type: "clinic" },
  { slug: "northgate-clinic", name: "Northgate Medical Centre", type: "clinic" },
  { slug: "meridian-lab", name: "Meridian Diagnostics Lab", type: "laboratory" },
  { slug: "greenleaf-pharmacy", name: "Greenleaf Pharmacy", type: "pharmacy" },
];

export const DEMO_ACCOUNTS: readonly DemoAccount[] = [
  {
    email: `admin@${DEMO_EMAIL_DOMAIN}`,
    fullName: "Priya Raman",
    locale: "en",
    memberships: [{ organizationSlug: "carebridge-platform", role: "super_admin" }],
  },
  {
    // A second administrator, so two-person merge approval can be tried.
    email: `admin2@${DEMO_EMAIL_DOMAIN}`,
    fullName: "Marcus Lindqvist",
    locale: "en",
    memberships: [{ organizationSlug: "carebridge-platform", role: "super_admin" }],
  },
  {
    email: `patient@${DEMO_EMAIL_DOMAIN}`,
    fullName: "Maya Okafor",
    locale: "en",
    memberships: [{ organizationSlug: "carebridge-platform", role: "patient" }],
  },
  {
    // Belongs to two clinics to exercise organization switching.
    email: `physician@${DEMO_EMAIL_DOMAIN}`,
    fullName: "Dr. Daniel Alvarez",
    locale: "es",
    memberships: [
      { organizationSlug: "riverside-clinic", role: "physician" },
      { organizationSlug: "northgate-clinic", role: "physician" },
    ],
  },
  {
    email: `clinic.admin@${DEMO_EMAIL_DOMAIN}`,
    fullName: "Helen Brooks",
    locale: "en",
    memberships: [{ organizationSlug: "riverside-clinic", role: "clinic_admin" }],
  },
  {
    email: `reception@${DEMO_EMAIL_DOMAIN}`,
    fullName: "Nadia Petrov",
    locale: "en",
    memberships: [{ organizationSlug: "riverside-clinic", role: "receptionist" }],
  },
  {
    email: `northgate.admin@${DEMO_EMAIL_DOMAIN}`,
    fullName: "Oliver Grant",
    locale: "en",
    memberships: [{ organizationSlug: "northgate-clinic", role: "clinic_admin" }],
  },
  {
    email: `lab@${DEMO_EMAIL_DOMAIN}`,
    fullName: "Tomás Eriksen",
    locale: "en",
    memberships: [{ organizationSlug: "meridian-lab", role: "lab_technician" }],
  },
  {
    email: `pharmacy@${DEMO_EMAIL_DOMAIN}`,
    fullName: "Amira Haddad",
    locale: "ar",
    memberships: [{ organizationSlug: "greenleaf-pharmacy", role: "pharmacist" }],
  },
];

/** Emails of demo accounts that can sign in to the given portal. */
export function demoEmailsForPortal(portal: Portal): string[] {
  return DEMO_ACCOUNTS.filter((a) => a.memberships.some((m) => ROLE_PORTAL[m.role] === portal)).map(
    (a) => a.email,
  );
}

/**
 * Fictional patients. Phone numbers use the +1 202-555-01xx range reserved for fiction.
 * They are created through the real registration code, so IDs and MRNs are generated normally.
 */
export interface DemoPatient {
  firstName: string;
  middleName?: string;
  lastName: string;
  dateOfBirth: string;
  gender: "female" | "male" | "other" | "undisclosed";
  bloodGroup?: "A+" | "A-" | "B+" | "B-" | "AB+" | "AB-" | "O+" | "O-";
  mobile: string;
  email?: string;
  preferredLanguage: string;
  address: {
    line1: string;
    city: string;
    district: string;
    state: string;
    country: string;
    postalCode: string;
  };
  emergencyContact: { name: string; phone: string; relationship: string };
  /** Demo account that signs in as this patient. */
  accountEmail?: string;
  /** Organizations that hold this patient, with the physician (demo account email) who treats them there. */
  organizations: { slug: string; physicianEmail?: string }[];
  /** Child managed by this patient as guardian. */
  dependant?: {
    firstName: string;
    lastName: string;
    dateOfBirth: string;
    gender: "female" | "male" | "other" | "undisclosed";
    relationship: "son" | "daughter";
  };
}

const address = (city: string, state: string, postalCode: string) => ({
  line1: "12 Demo Street",
  city,
  district: city,
  state,
  country: "US",
  postalCode,
});

export const DEMO_PATIENTS: readonly DemoPatient[] = [
  {
    firstName: "Maya",
    lastName: "Okafor",
    dateOfBirth: "1988-03-14",
    gender: "female",
    bloodGroup: "O+",
    mobile: "+12025550101",
    email: `patient@${DEMO_EMAIL_DOMAIN}`,
    preferredLanguage: "en",
    address: address("Springfield", "Illinois", "62701"),
    emergencyContact: { name: "Chidi Okafor", phone: "+12025550111", relationship: "Spouse" },
    accountEmail: `patient@${DEMO_EMAIL_DOMAIN}`,
    organizations: [{ slug: "riverside-clinic", physicianEmail: `physician@${DEMO_EMAIL_DOMAIN}` }],
    dependant: {
      firstName: "Zara",
      lastName: "Okafor",
      dateOfBirth: "2018-09-02",
      gender: "female",
      relationship: "daughter",
    },
  },
  {
    firstName: "Jonas",
    lastName: "Weber",
    dateOfBirth: "1975-11-30",
    gender: "male",
    bloodGroup: "A+",
    mobile: "+12025550102",
    preferredLanguage: "en",
    address: address("Springfield", "Illinois", "62702"),
    emergencyContact: { name: "Greta Weber", phone: "+12025550112", relationship: "Spouse" },
    // Held by two clinics: shows organization-specific MRNs for one platform ID.
    organizations: [
      { slug: "riverside-clinic", physicianEmail: `physician@${DEMO_EMAIL_DOMAIN}` },
      { slug: "northgate-clinic", physicianEmail: `physician@${DEMO_EMAIL_DOMAIN}` },
    ],
  },
  {
    firstName: "Lucía",
    lastName: "Fernández",
    dateOfBirth: "1999-06-21",
    gender: "female",
    mobile: "+12025550103",
    preferredLanguage: "es",
    address: address("Springfield", "Illinois", "62703"),
    emergencyContact: { name: "Marta Fernández", phone: "+12025550113", relationship: "Mother" },
    organizations: [{ slug: "riverside-clinic", physicianEmail: `physician@${DEMO_EMAIL_DOMAIN}` }],
  },
  {
    firstName: "Kwame",
    lastName: "Mensah",
    dateOfBirth: "1962-01-08",
    gender: "male",
    bloodGroup: "B+",
    mobile: "+12025550104",
    preferredLanguage: "en",
    address: address("Springfield", "Illinois", "62704"),
    emergencyContact: { name: "Abena Mensah", phone: "+12025550114", relationship: "Daughter" },
    // Registered at the front desk, not yet assigned to a physician.
    organizations: [{ slug: "riverside-clinic" }],
  },
  {
    firstName: "Ingrid",
    lastName: "Solberg",
    dateOfBirth: "1991-08-17",
    gender: "female",
    mobile: "+12025550105",
    preferredLanguage: "en",
    address: address("Springfield", "Illinois", "62705"),
    emergencyContact: { name: "Lars Solberg", phone: "+12025550115", relationship: "Brother" },
    organizations: [{ slug: "northgate-clinic", physicianEmail: `physician@${DEMO_EMAIL_DOMAIN}` }],
  },
];
