import { PortalSchema, type Portal } from "@carebridge/contracts";
import { createHash, randomBytes } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { z } from "zod";
import type { AppConfig } from "../config";
import { unauthenticated } from "../http/errors";

const ISSUER = "carebridge-api";
const AUDIENCE = "carebridge-portals";

const ClaimsSchema = z.object({
  sub: z.uuid(),
  /** Session id: shared by every refresh token in one login. */
  sid: z.uuid(),
  org: z.uuid(),
  portal: PortalSchema,
});
export interface AccessClaims {
  sub: string;
  sid: string;
  org: string;
  portal: Portal;
}

const key = (config: AppConfig) => new TextEncoder().encode(config.JWT_ACCESS_SECRET);

export function signAccessToken(config: AppConfig, claims: AccessClaims): Promise<string> {
  return new SignJWT({ sid: claims.sid, org: claims.org, portal: claims.portal })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(claims.sub)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${config.ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(key(config));
}

export async function verifyAccessToken(config: AppConfig, token: string): Promise<AccessClaims> {
  try {
    const { payload } = await jwtVerify(token, key(config), {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ["HS256"],
    });
    return ClaimsSchema.parse(payload);
  } catch {
    throw unauthenticated("Invalid or expired access token");
  }
}

export function generateRefreshToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashRefreshToken(token) };
}

/** Refresh tokens are stored only as SHA-256 hashes; the raw value exists in the cookie alone. */
export function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
