import { describe, expect, it } from "vitest";
import {
  PERMISSIONS,
  PORTALS,
  ROLES,
  ROLE_PERMISSIONS,
  ROLE_PORTAL,
  buildPath,
  can,
  permissionsIn,
  rolesForPortal,
  LoginRequestSchema,
  type AuthorizationSubject,
} from "./index";

const clinicA = "11111111-1111-4111-8111-111111111111";
const clinicB = "22222222-2222-4222-8222-222222222222";

const subject: AuthorizationSubject = {
  userId: "33333333-3333-4333-8333-333333333333",
  memberships: [
    { organizationId: clinicA, role: "physician" },
    { organizationId: clinicB, role: "clinic_admin" },
  ],
};

describe("roles and portals", () => {
  it("maps every role to exactly one portal and every portal has a role", () => {
    for (const role of ROLES) expect(PORTALS).toContain(ROLE_PORTAL[role]);
    for (const portal of PORTALS) expect(rolesForPortal(portal).length).toBeGreaterThan(0);
  });

  it("keeps platform-only permissions exclusive to super_admin", () => {
    for (const role of ROLES) {
      const hasPlatform = ROLE_PERMISSIONS[role].some((p) => p.startsWith("platform:"));
      expect(hasPlatform).toBe(role === "super_admin");
    }
  });

  it("never gives the super admin clinical record access", () => {
    const clinical = [
      "patient:read",
      "patient:write",
      "lab_result:read",
      "prescription:read",
    ] as const;
    for (const permission of clinical) {
      expect(ROLE_PERMISSIONS.super_admin).not.toContain(permission);
    }
  });

  it("only references known permissions", () => {
    for (const role of ROLES) {
      for (const p of ROLE_PERMISSIONS[role]) expect(PERMISSIONS).toContain(p);
    }
  });
});

describe("organization-level authorization", () => {
  it("grants permissions only in the organization where the role was granted", () => {
    expect(can(subject, "patient:write", clinicA)).toBe(true);
    expect(can(subject, "member:manage", clinicA)).toBe(false);
    expect(can(subject, "member:manage", clinicB)).toBe(true);
    expect(can(subject, "lab_result:write", clinicA)).toBe(false);
  });

  it("denies everything in organizations without a membership", () => {
    const other = "44444444-4444-4444-8444-444444444444";
    for (const p of PERMISSIONS) expect(can(subject, p, other)).toBe(false);
    expect(permissionsIn(subject, other)).toEqual([]);
  });
});

describe("api helpers", () => {
  it("builds paths with encoded params", () => {
    expect(buildPath("/a/:id/b", { id: "x y" })).toBe("/a/x%20y/b");
    expect(() => buildPath("/a/:id", {})).toThrow();
  });

  it("validates login requests", () => {
    expect(
      LoginRequestSchema.safeParse({ email: "nope", password: "x", portal: "patient" }).success,
    ).toBe(false);
    expect(
      LoginRequestSchema.safeParse({ email: "a@b.co", password: "x", portal: "unknown" }).success,
    ).toBe(false);
    expect(
      LoginRequestSchema.safeParse({ email: "a@b.co", password: "x", portal: "patient" }).success,
    ).toBe(true);
  });
});
