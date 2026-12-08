import { I18nProvider } from "@carebridge/i18n/react";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { EnvironmentBanner, resolveEnvironmentLabel } from "./EnvironmentBanner";

afterEach(() => {
  delete document.documentElement.dataset["envBanner"];
});

describe("resolveEnvironmentLabel", () => {
  it("is off only when unset or empty", () => {
    expect(resolveEnvironmentLabel(undefined)).toBeNull();
    expect(resolveEnvironmentLabel("")).toBeNull();
    expect(resolveEnvironmentLabel("   ")).toBeNull();
  });
  it("accepts TEST and DEMO in any case", () => {
    expect(resolveEnvironmentLabel("test")).toBe("TEST");
    expect(resolveEnvironmentLabel(" Demo ")).toBe("DEMO");
  });
  it("shows the banner for anything else, so a typo cannot hide it", () => {
    expect(resolveEnvironmentLabel("tset")).toBe("TEST");
    expect(resolveEnvironmentLabel("false")).toBe("TEST");
    expect(resolveEnvironmentLabel("0")).toBe("TEST");
  });
});

describe("EnvironmentBanner", () => {
  it("renders a note and reserves room for it when a label is set", () => {
    render(
      <I18nProvider initialLocale="en">
        <EnvironmentBanner label="TEST" />
      </I18nProvider>,
    );
    expect(screen.getByRole("note")).toHaveTextContent(
      "TEST ENVIRONMENT: fictional data only. Do not enter real patient information.",
    );
    expect(document.documentElement.dataset["envBanner"]).toBe("TEST");
  });
  it("renders nothing without a label", () => {
    render(
      <I18nProvider initialLocale="en">
        <EnvironmentBanner label={null} />
      </I18nProvider>,
    );
    expect(screen.queryByRole("note")).toBeNull();
    expect(document.documentElement.dataset["envBanner"]).toBeUndefined();
  });
  it("is translated", () => {
    render(
      <I18nProvider initialLocale="es">
        <EnvironmentBanner label="DEMO" />
      </I18nProvider>,
    );
    expect(screen.getByRole("note")).toHaveTextContent("ENTORNO DE DEMO");
  });
});
