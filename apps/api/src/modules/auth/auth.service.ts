import {
  LocaleSchema,
  rolesForPortal,
  type Membership,
  type Portal,
  type Session,
} from "@carebridge/contracts";
import { randomUUID } from "node:crypto";
import { and, eq, gt, inArray, isNull } from "drizzle-orm";
import type { AppConfig } from "../../config";
import type { AuthContext } from "../../context";
import type { AppDatabase } from "../../db/client";
import { auditEvents, memberships, organizations, refreshTokens, users } from "../../db/schema";
import { AppError, forbidden, unauthenticated } from "../../http/errors";
import { verifyAgainstDummy, verifyPassword } from "../../security/password";
import {
  generateRefreshToken,
  hashRefreshToken,
  signAccessToken,
  verifyAccessToken,
} from "../../security/tokens";

/** A rotated refresh token may be presented again within this window (parallel tabs). Later reuse is theft. */
const ROTATION_GRACE_MS = 10_000;

export interface RequestMeta {
  requestId: string;
  ip: string;
}

export type UserRow = typeof users.$inferSelect;

export class AuthService {
  constructor(
    private readonly db: AppDatabase,
    private readonly config: AppConfig,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async login(
    input: { email: string; password: string; portal: Portal },
    meta: RequestMeta,
  ): Promise<{ session: Session; refreshToken: string }> {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, input.email.trim().toLowerCase()))
      .limit(1);

    // Always spend one password verification so timing does not reveal whether the account exists.
    const passwordOk = user
      ? await verifyPassword(input.password, user.passwordHash)
      : await verifyAgainstDummy(input.password);
    if (!user || !passwordOk || user.status !== "active") {
      await this.audit(
        "auth.login",
        "failure",
        meta,
        { portal: input.portal, method: "password" },
        user?.id,
      );
      throw new AppError("invalid_credentials", "The email or password is incorrect");
    }
    return this.startSession(user, input.portal, meta, "password");
  }

  /** Re-checks the signed-in person's password (used to reauthorize sensitive actions). */
  async confirmPassword(userId: string, password: string): Promise<boolean> {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user || user.status !== "active") return false;
    return verifyPassword(password, user.passwordHash);
  }

  /**
   * The one place a session begins, whichever method proved the identity (password, mobile OTP, later SSO).
   * Sessions, refresh rotation, revocation and audit are therefore identical for every method.
   */
  async startSession(
    user: UserRow,
    portal: Portal,
    meta: RequestMeta,
    method: "password" | "otp",
  ): Promise<{ session: Session; refreshToken: string }> {
    if (user.status !== "active")
      throw new AppError("invalid_credentials", "The email or password is incorrect");
    const available = await this.membershipsFor(user.id, portal);
    const active = available[0];
    if (!active) {
      await this.audit(
        "auth.login",
        "failure",
        meta,
        { portal, method, reason: "portal_access_denied" },
        user.id,
      );
      throw new AppError("portal_access_denied", "This account cannot access this portal");
    }

    await this.db.update(users).set({ lastLoginAt: this.now() }).where(eq(users.id, user.id));
    const familyId = randomUUID();
    const refreshToken = await this.createRefreshToken(
      user.id,
      active.organizationId,
      portal,
      familyId,
    );
    await this.audit(
      "auth.login",
      "success",
      meta,
      { portal, method },
      user.id,
      active.organizationId,
    );
    return {
      refreshToken,
      session: await this.buildSession(user, available, active.organizationId, familyId, portal),
    };
  }

  async findUser(userId: string): Promise<UserRow | undefined> {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    return user;
  }
  async refresh(
    input: { portal: Portal; refreshToken: string | undefined },
    meta: RequestMeta,
  ): Promise<{ session: Session; refreshToken: string }> {
    if (!input.refreshToken) throw unauthenticated("Missing refresh token");
    const now = this.now();
    const [row] = await this.db
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, hashRefreshToken(input.refreshToken)))
      .limit(1);

    if (!row || row.portal !== input.portal || row.expiresAt <= now)
      throw unauthenticated("Session expired");

    if (row.revokedAt) {
      await this.revokeFamily(row.familyId);
      throw unauthenticated("Session ended");
    }
    if (row.rotatedAt) {
      if (now.getTime() - row.rotatedAt.getTime() > ROTATION_GRACE_MS) {
        await this.revokeFamily(row.familyId);
        await this.audit(
          "auth.refresh.reuse_detected",
          "failure",
          meta,
          { portal: input.portal },
          row.userId,
        );
        throw unauthenticated("Session ended");
      }
    } else {
      await this.db
        .update(refreshTokens)
        .set({ rotatedAt: now })
        .where(eq(refreshTokens.id, row.id));
    }

    const [user] = await this.db.select().from(users).where(eq(users.id, row.userId)).limit(1);
    if (!user || user.status !== "active") {
      await this.revokeFamily(row.familyId);
      throw unauthenticated("Session ended");
    }
    const available = await this.membershipsFor(user.id, input.portal);
    const active = available.find((m) => m.organizationId === row.organizationId) ?? available[0];
    if (!active) {
      await this.revokeFamily(row.familyId);
      throw unauthenticated("Session ended");
    }

    const refreshToken = await this.createRefreshToken(
      user.id,
      active.organizationId,
      input.portal,
      row.familyId,
    );
    return {
      refreshToken,
      session: await this.buildSession(
        user,
        available,
        active.organizationId,
        row.familyId,
        input.portal,
      ),
    };
  }

  async logout(refreshToken: string | undefined, meta: RequestMeta): Promise<void> {
    if (!refreshToken) return;
    const [row] = await this.db
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, hashRefreshToken(refreshToken)))
      .limit(1);
    if (!row) return;
    await this.revokeFamily(row.familyId);
    await this.audit(
      "auth.logout",
      "success",
      meta,
      { portal: row.portal },
      row.userId,
      row.organizationId,
    );
  }

  async switchOrganization(
    auth: AuthContext,
    organizationId: string,
    meta: RequestMeta,
  ): Promise<Session> {
    if (!auth.memberships.some((m) => m.organizationId === organizationId)) throw forbidden();
    await this.db
      .update(refreshTokens)
      .set({ organizationId })
      .where(and(eq(refreshTokens.familyId, auth.sessionId), isNull(refreshTokens.revokedAt)));
    const [user] = await this.db.select().from(users).where(eq(users.id, auth.userId)).limit(1);
    if (!user) throw unauthenticated();
    await this.audit(
      "auth.switch_organization",
      "success",
      meta,
      { portal: auth.portal },
      auth.userId,
      organizationId,
    );
    return this.buildSession(user, auth.memberships, organizationId, auth.sessionId, auth.portal);
  }

  /** Verifies the bearer token and rebuilds the caller's permissions from the database on every request. */
  async authenticate(token: string): Promise<AuthContext> {
    const claims = await verifyAccessToken(this.config, token);

    const [session] = await this.db
      .select({ id: refreshTokens.id })
      .from(refreshTokens)
      .where(
        and(
          eq(refreshTokens.familyId, claims.sid),
          eq(refreshTokens.userId, claims.sub),
          isNull(refreshTokens.revokedAt),
          gt(refreshTokens.expiresAt, this.now()),
        ),
      )
      .limit(1);
    if (!session) throw unauthenticated("Session ended");

    const [user] = await this.db.select().from(users).where(eq(users.id, claims.sub)).limit(1);
    if (!user || user.status !== "active") throw unauthenticated("Session ended");

    const available = await this.membershipsFor(user.id, claims.portal);
    if (!available.some((m) => m.organizationId === claims.org))
      throw unauthenticated("Session ended");

    return {
      userId: user.id,
      sessionId: claims.sid,
      portal: claims.portal,
      activeOrganizationId: claims.org,
      memberships: available,
      subject: {
        userId: user.id,
        memberships: available.map((m) => ({ organizationId: m.organizationId, role: m.role })),
      },
    };
  }

  async me(auth: AuthContext): Promise<Omit<Session, "accessToken" | "expiresInSeconds">> {
    const [user] = await this.db.select().from(users).where(eq(users.id, auth.userId)).limit(1);
    if (!user) throw unauthenticated();
    return {
      user: this.profile(user),
      memberships: auth.memberships,
      activeOrganizationId: auth.activeOrganizationId,
    };
  }

  // ---- internals -----------------------------------------------------------------------

  private async membershipsFor(userId: string, portal: Portal): Promise<Membership[]> {
    return this.db
      .select({
        organizationId: organizations.id,
        organizationName: organizations.name,
        organizationType: organizations.type,
        role: memberships.role,
      })
      .from(memberships)
      .innerJoin(organizations, eq(memberships.organizationId, organizations.id))
      .where(
        and(
          eq(memberships.userId, userId),
          eq(organizations.status, "active"),
          inArray(memberships.role, rolesForPortal(portal)),
        ),
      )
      .orderBy(organizations.name);
  }

  private profile(user: UserRow): Session["user"] {
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      locale: LocaleSchema.safeParse(user.locale).data ?? "en",
    };
  }

  private async buildSession(
    user: UserRow,
    available: Membership[],
    activeOrganizationId: string,
    sessionId: string,
    portal: Portal,
  ): Promise<Session> {
    return {
      accessToken: await signAccessToken(this.config, {
        sub: user.id,
        sid: sessionId,
        org: activeOrganizationId,
        portal,
      }),
      expiresInSeconds: this.config.ACCESS_TOKEN_TTL_SECONDS,
      user: this.profile(user),
      memberships: available,
      activeOrganizationId,
    };
  }

  private async createRefreshToken(
    userId: string,
    organizationId: string,
    portal: Portal,
    familyId: string,
  ) {
    const { token, hash } = generateRefreshToken();
    await this.db.insert(refreshTokens).values({
      familyId,
      userId,
      organizationId,
      portal,
      tokenHash: hash,
      expiresAt: new Date(this.now().getTime() + this.config.REFRESH_TOKEN_TTL_SECONDS * 1000),
    });
    return token;
  }

  private async revokeFamily(familyId: string): Promise<void> {
    await this.db
      .update(refreshTokens)
      .set({ revokedAt: this.now() })
      .where(and(eq(refreshTokens.familyId, familyId), isNull(refreshTokens.revokedAt)));
  }

  private async audit(
    action: string,
    outcome: "success" | "failure",
    meta: RequestMeta,
    metadata: Record<string, string>,
    actorUserId?: string,
    organizationId?: string,
  ): Promise<void> {
    await this.db.insert(auditEvents).values({
      action,
      outcome,
      requestId: meta.requestId,
      ipAddress: meta.ip,
      metadata,
      actorUserId: actorUserId ?? null,
      organizationId: organizationId ?? null,
    });
  }
}
