import { z } from "zod";
import { LocaleSchema, OrganizationTypeSchema, PortalSchema, RoleSchema } from "./portals";

export const LoginRequestSchema = z.object({
  email: z.email().max(254),
  password: z.string().min(1).max(256),
  portal: PortalSchema,
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const PortalRequestSchema = z.object({ portal: PortalSchema });
export type PortalRequest = z.infer<typeof PortalRequestSchema>;

export const SwitchOrganizationRequestSchema = z.object({ organizationId: z.uuid() });
export type SwitchOrganizationRequest = z.infer<typeof SwitchOrganizationRequestSchema>;

export const UserProfileSchema = z.object({
  id: z.uuid(),
  email: z.email(),
  fullName: z.string(),
  locale: LocaleSchema,
});
export type UserProfile = z.infer<typeof UserProfileSchema>;

export const MembershipSchema = z.object({
  organizationId: z.uuid(),
  organizationName: z.string(),
  organizationType: OrganizationTypeSchema,
  role: RoleSchema,
});
export type Membership = z.infer<typeof MembershipSchema>;

/** Returned by login, refresh and organization switch. */
export const SessionSchema = z.object({
  accessToken: z.string(),
  expiresInSeconds: z.number().int().positive(),
  user: UserProfileSchema,
  /** Memberships usable in the requesting portal. */
  memberships: z.array(MembershipSchema),
  activeOrganizationId: z.uuid(),
});
export type Session = z.infer<typeof SessionSchema>;

export const MeResponseSchema = SessionSchema.omit({ accessToken: true, expiresInSeconds: true });
export type MeResponse = z.infer<typeof MeResponseSchema>;

export const OkResponseSchema = z.object({ ok: z.literal(true) });

// ---- sign-in methods ------------------------------------------------------------------------

/** Which sign-in methods this server accepts. OTP is false unless explicitly enabled. */
export const AuthMethodsSchema = z.object({ password: z.literal(true), otp: z.boolean() });

export const OtpLoginRequestSchema = z.object({
  mobile: z
    .string()
    .transform((value) => value.replace(/[\s\-().]/g, ""))
    .pipe(z.string().regex(/^\+[1-9]\d{7,14}$/)),
  portal: PortalSchema,
});
export const OtpLoginVerifySchema = z.object({
  challengeId: z.uuid(),
  code: z.string().regex(/^\d{6}$/),
  portal: PortalSchema,
});
