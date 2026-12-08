import type { BloodGroup, Gender, PatientDetail, PatientDemographics } from "@carebridge/contracts";

/** Everything is a string while the person types; conversion to the API shape happens once, on submit. */
export interface DemographicsForm {
  firstName: string;
  middleName: string;
  lastName: string;
  dateOfBirth: string;
  gender: Gender | "";
  bloodGroup: BloodGroup | "";
  mobile: string;
  alternateMobile: string;
  email: string;
  preferredLanguage: string;
  line1: string;
  line2: string;
  city: string;
  district: string;
  state: string;
  country: string;
  postalCode: string;
  emName: string;
  emPhone: string;
  emRelationship: string;
}

export const emptyForm = (language = "en"): DemographicsForm => ({
  firstName: "",
  middleName: "",
  lastName: "",
  dateOfBirth: "",
  gender: "",
  bloodGroup: "",
  mobile: "",
  alternateMobile: "",
  email: "",
  preferredLanguage: language,
  line1: "",
  line2: "",
  city: "",
  district: "",
  state: "",
  country: "",
  postalCode: "",
  emName: "",
  emPhone: "",
  emRelationship: "",
});

export function formFromPatient(p: PatientDetail): DemographicsForm {
  return {
    firstName: p.firstName,
    middleName: p.middleName ?? "",
    lastName: p.lastName,
    dateOfBirth: p.dateOfBirth,
    gender: p.gender,
    bloodGroup: p.bloodGroup ?? "",
    mobile: p.mobile ?? "",
    alternateMobile: p.alternateMobile ?? "",
    email: p.email ?? "",
    preferredLanguage: p.preferredLanguage,
    line1: p.address?.line1 ?? "",
    line2: p.address?.line2 ?? "",
    city: p.address?.city ?? "",
    district: p.address?.district ?? "",
    state: p.address?.state ?? "",
    country: p.address?.country ?? "",
    postalCode: p.address?.postalCode ?? "",
    emName: p.emergencyContact?.name ?? "",
    emPhone: p.emergencyContact?.phone ?? "",
    emRelationship: p.emergencyContact?.relationship ?? "",
  };
}

const text = (value: string) => value.trim() || undefined;

/** Builds the request body. Empty optional fields are omitted so the API sees "not provided", not "". */
export function toDemographics(f: DemographicsForm): PatientDemographics {
  const hasEmergency = Boolean(f.emName.trim() || f.emPhone.trim() || f.emRelationship.trim());
  return {
    firstName: f.firstName.trim(),
    ...(text(f.middleName) ? { middleName: text(f.middleName) as string } : {}),
    lastName: f.lastName.trim(),
    dateOfBirth: f.dateOfBirth,
    gender: f.gender as Gender,
    ...(f.bloodGroup ? { bloodGroup: f.bloodGroup } : {}),
    mobile: f.mobile,
    ...(text(f.alternateMobile) ? { alternateMobile: f.alternateMobile } : {}),
    ...(text(f.email) ? { email: f.email.trim() } : {}),
    preferredLanguage: f.preferredLanguage.trim(),
    address: {
      line1: f.line1.trim(),
      ...(text(f.line2) ? { line2: f.line2.trim() } : {}),
      city: f.city.trim(),
      district: f.district.trim(),
      state: f.state.trim(),
      country: f.country.trim(),
      postalCode: f.postalCode.trim(),
    },
    ...(hasEmergency
      ? {
          emergencyContact: {
            name: f.emName.trim(),
            phone: f.emPhone,
            relationship: f.emRelationship.trim(),
          },
        }
      : {}),
  };
}

/** Prefix used to line up a form field with the server's validation path. */
export const FIELD_PATHS: Record<keyof DemographicsForm, string> = {
  firstName: "firstName",
  middleName: "middleName",
  lastName: "lastName",
  dateOfBirth: "dateOfBirth",
  gender: "gender",
  bloodGroup: "bloodGroup",
  mobile: "mobile",
  alternateMobile: "alternateMobile",
  email: "email",
  preferredLanguage: "preferredLanguage",
  line1: "address.line1",
  line2: "address.line2",
  city: "address.city",
  district: "address.district",
  state: "address.state",
  country: "address.country",
  postalCode: "address.postalCode",
  emName: "emergencyContact.name",
  emPhone: "emergencyContact.phone",
  emRelationship: "emergencyContact.relationship",
};

export const todayIso = () => new Date().toISOString().slice(0, 10);
