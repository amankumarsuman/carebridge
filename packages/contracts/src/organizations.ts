import { z } from "zod";
import { OrganizationTypeSchema, RoleSchema } from "./portals";

export const AccountStatusSchema = z.enum(["active", "suspended"]);
export type AccountStatus = z.infer<typeof AccountStatusSchema>;

export const OrganizationSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: z.string(),
  type: OrganizationTypeSchema,
  status: AccountStatusSchema,
});
export type Organization = z.infer<typeof OrganizationSchema>;

export const OrganizationListSchema = z.object({ items: z.array(OrganizationSchema) });

export const OrganizationMemberSchema = z.object({
  userId: z.uuid(),
  fullName: z.string(),
  email: z.email(),
  role: RoleSchema,
  status: AccountStatusSchema,
});
export type OrganizationMember = z.infer<typeof OrganizationMemberSchema>;

export const OrganizationMemberListSchema = z.object({ items: z.array(OrganizationMemberSchema) });

export const OrganizationParamsSchema = z.object({ organizationId: z.uuid() });
