import { DEFAULT_LOCALE, LOCALES, type Locale } from "@carebridge/contracts";
import { ar } from "./locales/ar";
import { en, type MessageKey, type Messages } from "./locales/en";
import { es } from "./locales/es";

export type { MessageKey, Messages };
export { LOCALES, DEFAULT_LOCALE };
export type { Locale };

export type Direction = "ltr" | "rtl";
export type TranslationParams = Record<string, string | number>;

export const CATALOGS: Record<Locale, Messages> = { en, es, ar };

/** `label` is shown in its own language so users can always find theirs. */
export const LOCALE_META: Record<Locale, { label: string; dir: Direction; bcp47: string }> = {
  en: { label: "English", dir: "ltr", bcp47: "en-US" },
  es: { label: "Español", dir: "ltr", bcp47: "es-ES" },
  ar: { label: "العربية", dir: "rtl", bcp47: "ar" },
};

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

/** Picks a supported locale from a BCP 47 tag such as "es-MX". */
export function matchLocale(tag: string | undefined | null): Locale | undefined {
  const base = tag?.toLowerCase().split("-")[0];
  return isLocale(base) ? base : undefined;
}

export function interpolate(template: string, params?: TranslationParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

export function translate(locale: Locale, key: MessageKey, params?: TranslationParams): string {
  return interpolate(CATALOGS[locale][key] ?? en[key], params);
}

export interface Translator {
  readonly locale: Locale;
  readonly dir: Direction;
  t(key: MessageKey, params?: TranslationParams): string;
  formatNumber(value: number, options?: Intl.NumberFormatOptions): string;
  formatDate(value: Date | string, options?: Intl.DateTimeFormatOptions): string;
  /** "5 minutes ago", "tomorrow", localized. */
  formatRelative(value: Date | string, now?: Date): string;
}

const RELATIVE_UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
];

export function createTranslator(locale: Locale): Translator {
  const { bcp47, dir } = LOCALE_META[locale];
  return {
    locale,
    dir,
    t: (key, params) => translate(locale, key, params),
    formatNumber: (value, options) => new Intl.NumberFormat(bcp47, options).format(value),
    formatDate: (value, options) =>
      new Intl.DateTimeFormat(bcp47, options ?? { dateStyle: "medium", timeStyle: "short" }).format(
        typeof value === "string" ? new Date(value) : value,
      ),
    formatRelative: (value, now = new Date()) => {
      const diff = (typeof value === "string" ? new Date(value) : value).getTime() - now.getTime();
      const rtf = new Intl.RelativeTimeFormat(bcp47, { numeric: "auto" });
      for (const [unit, ms] of RELATIVE_UNITS) {
        if (Math.abs(diff) >= ms || unit === "minute")
          return rtf.format(Math.round(diff / ms), unit);
      }
      return "";
    },
  };
}
