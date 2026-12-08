import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const PORTALS = ["patient", "physician", "laboratory", "pharmacy", "admin"] as const;

interface VercelConfig {
  installCommand: string;
  buildCommand: string;
  outputDirectory: string;
  headers: { source: string; headers: { key: string; value: string }[] }[];
  rewrites: { source: string; destination: string }[];
}

const load = (portal: string): VercelConfig =>
  JSON.parse(
    readFileSync(
      resolve(import.meta.dirname, `../../../apps/${portal}-portal/vercel.json`),
      "utf8",
    ),
  ) as VercelConfig;

describe("Vercel test-deployment config", () => {
  const configs = PORTALS.map((p) => [p, load(p)] as const);

  it.each(configs)(
    "%s builds with the TEST banner, no demo data and a same-origin API",
    (portal, c) => {
      expect(c.buildCommand).toContain("VITE_ENV_LABEL=TEST");
      expect(c.buildCommand).toContain("VITE_DEMO_DATA=false");
      expect(c.buildCommand).toContain("VITE_API_URL= ");
      expect(c.buildCommand).toContain(`-w @carebridge/${portal}-portal`);
    },
  );

  it("is identical across the five portals except for the workspace name", () => {
    const normalise = (portal: string, c: VercelConfig) =>
      JSON.stringify(c).replaceAll(`${portal}-portal`, "PORTAL");
    const [first, ...rest] = configs.map(([p, c]) => normalise(p, c));
    for (const other of rest) expect(other).toBe(first);
  });

  it.each(configs)("%s sends the security headers", (_portal, c) => {
    const headers = Object.fromEntries(
      (c.headers.find((h) => h.source === "/(.*)")?.headers ?? []).map((h) => [h.key, h.value]),
    );
    expect(headers["X-Frame-Options"]).toBe("DENY");
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["Referrer-Policy"]).toBe("no-referrer");
    expect(headers["Strict-Transport-Security"]).toMatch(/max-age=\d{7,}/);
    const csp = headers["Content-Security-Policy"] ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
  });

  it.each(configs)("%s forwards /api to the API and everything else to the SPA", (_p, c) => {
    expect(c.rewrites[0]?.source).toBe("/api/:path*");
    expect(c.rewrites[0]?.destination).toMatch(/^https:\/\/.+\/api\/:path\*$/);
    expect(c.rewrites[1]).toEqual({ source: "/((?!api/).*)", destination: "/index.html" });
  });
});
