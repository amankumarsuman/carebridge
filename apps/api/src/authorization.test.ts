import type { Session } from "@carebridge/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bearer, createTestContext, type TestContext } from "./test/helpers";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());

const members = (session: Session, organizationId: string) =>
  ctx.app.inject({
    method: "GET",
    url: `/api/v1/organizations/${organizationId}/members`,
    headers: bearer(session),
  });

const orgIdOf = (session: Session, role: string) => {
  const found = session.memberships.find((m) => m.role === role);
  if (!found) throw new Error(`no ${role} membership`);
  return found.organizationId;
};

describe("organization-level permissions", () => {
  it("lets a clinic admin list members of their own clinic", async () => {
    const { session } = await ctx.login("clinic.admin", "physician");
    const res = await members(session, session.activeOrganizationId);
    expect(res.statusCode).toBe(200);
    const items = res.json().items as { fullName: string; role: string }[];
    expect(items.map((i) => i.fullName)).toContain("Helen Brooks");
    expect(items.map((i) => i.fullName)).toContain("Nadia Petrov"); // receptionist
    // Patients are platform identities, not members of a clinic.
    expect(items.map((i) => i.fullName)).not.toContain("Maya Okafor");
    expect(JSON.stringify(items)).not.toMatch(/password/i);
  });

  it("denies the same role in a different organization", async () => {
    const riverside = (await ctx.login("clinic.admin", "physician")).session;
    const northgate = (await ctx.login("northgate.admin", "physician")).session;
    const res = await members(riverside, northgate.activeOrganizationId);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("forbidden");
  });

  it("denies roles that lack the permission even in their own organization", async () => {
    const { session } = await ctx.login("physician", "physician");
    const res = await members(session, orgIdOf(session, "physician"));
    expect(res.statusCode).toBe(403);
  });

  it("denies patients", async () => {
    const { session } = await ctx.login("patient", "patient");
    expect((await members(session, session.activeOrganizationId)).statusCode).toBe(403);
  });

  it("requires authentication before authorization", async () => {
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/organizations/99999999-9999-4999-8999-999999999999/members",
    });
    expect(res.statusCode).toBe(401);
  });

  it("validates the organization id", async () => {
    const { session } = await ctx.login("clinic.admin", "physician");
    const res = await members(session, "not-a-uuid");
    // Authorization needs a valid id, so malformed input is rejected as invalid first.
    expect(res.statusCode).toBe(400);
  });
});

describe("platform permissions", () => {
  it("allows the super admin to list organizations", async () => {
    const { session } = await ctx.login("admin", "super_admin");
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/platform/organizations",
      headers: bearer(session),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().items.length).toBeGreaterThanOrEqual(5);
  });

  it.each([
    ["clinic.admin", "physician"],
    ["lab", "laboratory"],
    ["patient", "patient"],
  ] as const)("denies %s", async (name, portal) => {
    const { session } = await ctx.login(name, portal);
    const res = await ctx.app.inject({
      method: "GET",
      url: "/api/v1/platform/organizations",
      headers: bearer(session),
    });
    expect(res.statusCode).toBe(403);
  });

  it("does not let the super admin read an organization's members through clinic permissions", async () => {
    const admin = (await ctx.login("admin", "super_admin")).session;
    const clinic = (await ctx.login("clinic.admin", "physician")).session;
    // super_admin holds member:read only inside the platform organization.
    expect((await members(admin, clinic.activeOrganizationId)).statusCode).toBe(403);
  });
});
