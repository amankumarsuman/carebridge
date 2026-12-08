import { LOCALES, LOCALE_META, isLocale } from "@carebridge/i18n";
import { useI18n } from "@carebridge/i18n/react";
import { Select } from "@carebridge/ui";

export function LanguageSelect() {
  const { t, locale, setLocale } = useI18n();
  return (
    <Select
      compact
      hideLabel
      label={t("common.language")}
      value={locale}
      onChange={(event) => {
        if (isLocale(event.target.value)) setLocale(event.target.value);
      }}
    >
      {LOCALES.map((code) => (
        <option key={code} value={code} lang={code}>
          {LOCALE_META[code].label}
        </option>
      ))}
    </Select>
  );
}
