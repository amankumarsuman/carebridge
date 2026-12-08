import { render, screen, act } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CATALOGS, LOCALES, LOCALE_META, createTranslator, interpolate, matchLocale } from "./core";
import { CORE_KEYS } from "./locales/indic";
import { I18nProvider, useI18n } from "./react";

const COMPLETE = ["en", "es", "ar"] as const;
const PARTIAL = LOCALES.filter((l) => !(COMPLETE as readonly string[]).includes(l));
describe("catalogs", () => {
  it("define the same keys in every complete locale", () => {
    const keys = Object.keys(CATALOGS.en).sort();
    for (const locale of COMPLETE) expect(Object.keys(CATALOGS[locale]).sort()).toEqual(keys);
  });
  it("partial locales only use known keys and cover every core key", () => {
    for (const locale of PARTIAL) {
      const keys = Object.keys(CATALOGS[locale]);
      for (const k of keys) expect(k in CATALOGS.en, `${locale}:${k}`).toBe(true);
      expect(keys.length, locale).toBe(CORE_KEYS.length);
    }
  });
  it("falls back to English for keys a partial locale lacks", () => {
    expect(createTranslator("hi").t("emergency.warning")).toBeTruthy();
    expect(createTranslator("hi").t("nav.dashboard")).not.toBe("Dashboard");
  });
  it("marks Urdu as right-to-left", () => {
    expect(LOCALE_META.ur.dir).toBe("rtl");
  });

  it("use the same placeholders as English in every locale", () => {
    const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const locale of LOCALES) {
      for (const [key, value] of Object.entries(CATALOGS[locale])) {
        expect(placeholders(value ?? ""), `${locale}:${key}`).toEqual(
          placeholders(CATALOGS.en[key as keyof typeof CATALOGS.en] ?? ""),
        );
      }
    }
  });
});

describe("translator", () => {
  it("interpolates params and leaves unknown placeholders intact", () => {
    expect(interpolate("Hi {name} {x}", { name: "Ana" })).toBe("Hi Ana {x}");
  });

  it("matches regional tags to supported locales", () => {
    expect(matchLocale("es-MX")).toBe("es");
    expect(matchLocale("fr-FR")).toBeUndefined();
  });

  it("formats numbers per locale and reports direction", () => {
    expect(createTranslator("en").formatNumber(1234)).toBe("1,234");
    expect(LOCALE_META.ar.dir).toBe("rtl");
  });
});

function Probe() {
  const { t, locale, setLocale } = useI18n();
  return (
    <button onClick={() => setLocale("ar")}>
      {locale}:{t("nav.dashboard")}
    </button>
  );
}

describe("I18nProvider", () => {
  it("switches locale and updates document direction", () => {
    render(
      <I18nProvider initialLocale="en">
        <Probe />
      </I18nProvider>,
    );
    expect(screen.getByRole("button").textContent).toBe("en:Dashboard");
    act(() => screen.getByRole("button").click());
    expect(document.documentElement.dir).toBe("rtl");
    expect(document.documentElement.lang).toBe("ar");
  });
});
