import { BLOOD_GROUPS, GENDERS } from "@carebridge/contracts";
import { useI18n } from "@carebridge/i18n/react";
import { Select, TextField } from "@carebridge/ui";
import { FIELD_PATHS, todayIso, type DemographicsForm } from "./form";

/** Languages are shown by their own name so a patient can always find theirs. */
export const LANGUAGES: readonly (readonly [string, string])[] = [
  ["en", "English"],
  ["hi", "हिन्दी"],
  ["bn", "বাংলা"],
  ["ta", "தமிழ்"],
  ["te", "తెలుగు"],
  ["mr", "मराठी"],
  ["gu", "ગુજરાતી"],
  ["kn", "ಕನ್ನಡ"],
  ["ml", "മലയാളം"],
  ["pa", "ਪੰਜਾਬੀ"],
  ["ur", "اردو"],
  ["as", "অসমীয়া"],
  ["or", "ଓଡ଼ିଆ"],
  ["mai", "मैथिली"],
  ["brx", "बड़ो"],
  ["doi", "डोगरी"],
  ["ks", "کٲشُر"],
  ["kok", "कोंकणी"],
  ["mni", "মৈতৈলোন্"],
  ["ne", "नेपाली"],
  ["sa", "संस्कृतम्"],
  ["sat", "ᱥᱟᱱᱛᱟᱲᱤ"],
  ["sd", "سنڌي"],
  ["es", "Español"],
  ["ar", "العربية"],
  ["fr", "Français"],
];

export interface DemographicsFieldsProps {
  form: DemographicsForm;
  onChange(patch: Partial<DemographicsForm>): void;
  /** Server or schema paths that failed validation. */
  invalid: ReadonlySet<string>;
  /** Fields that cannot be changed in this context (shown, but read-only). */
  locked?: ReadonlySet<keyof DemographicsForm>;
  /** Fields not shown at all (for example the contact email when the account email is asked for separately). */
  hidden?: ReadonlySet<keyof DemographicsForm>;
  /** The primary mobile is never edited here; it needs re-verification. */
  mobileSlot?: React.ReactNode;
}

export function DemographicsFields({
  form,
  onChange,
  invalid,
  locked = new Set(),
  hidden = new Set(),
  mobileSlot,
}: DemographicsFieldsProps) {
  const { t } = useI18n();

  const text = (
    key: keyof DemographicsForm,
    label: string,
    extra: Record<string, unknown> = {},
  ) => (
    <TextField
      label={label}
      value={form[key]}
      onChange={(event) => onChange({ [key]: event.target.value })}
      disabled={locked.has(key)}
      error={invalid.has(FIELD_PATHS[key]) ? t("form.fieldInvalid") : undefined}
      {...extra}
    />
  );

  return (
    <>
      <fieldset className="cb-form-section">
        <legend>{t("patient.section.personal")}</legend>
        <div className="cb-form-grid">
          {text("firstName", t("patient.field.firstName"), {
            autoComplete: "given-name",
            required: true,
          })}
          {text("middleName", t("patient.field.middleName"), { autoComplete: "additional-name" })}
          {text("lastName", t("patient.field.lastName"), {
            autoComplete: "family-name",
            required: true,
          })}
          {text("dateOfBirth", t("patient.field.dateOfBirth"), {
            type: "date",
            max: todayIso(),
            min: "1900-01-01",
            required: true,
          })}
          <Select
            label={t("patient.field.gender")}
            value={form.gender}
            onChange={(event) =>
              onChange({ gender: event.target.value as DemographicsForm["gender"] })
            }
            disabled={locked.has("gender")}
            required
          >
            <option value="" disabled>
              {t("form.choose")}
            </option>
            {GENDERS.map((g) => (
              <option key={g} value={g}>
                {t(`gender.${g}`)}
              </option>
            ))}
          </Select>
          <Select
            label={t("patient.field.bloodGroup")}
            value={form.bloodGroup}
            onChange={(event) =>
              onChange({ bloodGroup: event.target.value as DemographicsForm["bloodGroup"] })
            }
            disabled={locked.has("bloodGroup")}
          >
            <option value="">{t("form.notSpecified")}</option>
            {BLOOD_GROUPS.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </Select>
          <Select
            label={t("patient.field.preferredLanguage")}
            value={form.preferredLanguage}
            onChange={(event) => onChange({ preferredLanguage: event.target.value })}
            disabled={locked.has("preferredLanguage")}
          >
            {LANGUAGES.map(([code, name]) => (
              <option key={code} value={code} lang={code}>
                {name}
              </option>
            ))}
          </Select>
        </div>
      </fieldset>

      <fieldset className="cb-form-section">
        <legend>{t("patient.section.contact")}</legend>
        <div className="cb-form-grid">
          {mobileSlot ??
            text("mobile", t("patient.field.mobile"), {
              type: "tel",
              autoComplete: "tel",
              placeholder: "+919876543210",
              required: true,
              disabled: locked.has("mobile"),
            })}
          {text("alternateMobile", t("patient.field.alternateMobile"), {
            type: "tel",
            placeholder: "+919876543210",
          })}
          {hidden.has("email")
            ? null
            : text("email", t("patient.field.email"), { type: "email", autoComplete: "email" })}
        </div>
      </fieldset>

      <fieldset className="cb-form-section">
        <legend>{t("patient.section.address")}</legend>
        <div className="cb-form-grid">
          <div className="cb-span-all">
            {text("line1", t("patient.field.line1"), {
              autoComplete: "address-line1",
              required: true,
            })}
          </div>
          <div className="cb-span-all">
            {text("line2", t("patient.field.line2"), { autoComplete: "address-line2" })}
          </div>
          {text("city", t("patient.field.city"), {
            autoComplete: "address-level2",
            required: true,
          })}
          {text("district", t("patient.field.district"), { required: true })}
          {text("state", t("patient.field.state"), {
            autoComplete: "address-level1",
            required: true,
          })}
          {text("country", t("patient.field.country"), {
            autoComplete: "country",
            maxLength: 2,
            placeholder: "IN",
            required: true,
          })}
          {text("postalCode", t("patient.field.postalCode"), {
            autoComplete: "postal-code",
            required: true,
          })}
        </div>
      </fieldset>

      <fieldset className="cb-form-section">
        <legend>{t("patient.section.emergency")}</legend>
        <div className="cb-form-grid">
          {text("emName", t("patient.field.emName"))}
          {text("emPhone", t("patient.field.emPhone"), {
            type: "tel",
            placeholder: "+919876543210",
          })}
          {text("emRelationship", t("patient.field.emRelationship"))}
        </div>
      </fieldset>
    </>
  );
}
