import { PORTALS, ROLE_ORGANIZATION_TYPE } from "@carebridge/contracts";
import { CATALOGS } from "@carebridge/i18n";
import { describe, expect, it } from "vitest";
import { DEMO_ACCOUNTS, DEMO_ORGANIZATIONS } from "./accounts";
import { buildDemoDashboard } from "./dashboards";

describe("demo dashboards", () => {
  it("exist for every portal and only use translated keys", () => {
    for (const portal of PORTALS) {
      const data = buildDemoDashboard(portal);
      expect(data.portal).toBe(portal);
      expect(data.stats.length).toBeGreaterThan(0);
      const keys = [
        data.table.titleKey,
        data.trend.titleKey,
        ...data.stats.map((s) => s.labelKey),
        ...data.table.columns.map((c) => c.labelKey),
        ...data.activity.map((a) => a.messageKey),
        ...data.table.rows.flatMap((r) =>
          Object.values(r.cells).flatMap((c) => (c.kind === "status" ? [c.labelKey] : [])),
        ),
      ];
      for (const key of keys) expect(CATALOGS.en[key], key).toBeTypeOf("string");
    }
  });

  it("references a column for every table cell", () => {
    for (const portal of PORTALS) {
      const { table } = buildDemoDashboard(portal);
      const columnKeys = table.columns.map((c) => c.key).sort();
      for (const row of table.rows) expect(Object.keys(row.cells).sort()).toEqual(columnKeys);
    }
  });
});

describe("demo accounts", () => {
  it("only use fictional .test email addresses", () => {
    for (const account of DEMO_ACCOUNTS) expect(account.email.endsWith(".test")).toBe(true);
  });

  it("grant roles in organizations of the matching type", () => {
    const orgs = new Map(DEMO_ORGANIZATIONS.map((o) => [o.slug, o]));
    for (const account of DEMO_ACCOUNTS) {
      for (const m of account.memberships) {
        expect(orgs.get(m.organizationSlug)?.type).toBe(ROLE_ORGANIZATION_TYPE[m.role]);
      }
    }
  });
});
