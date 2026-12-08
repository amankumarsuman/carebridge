import type { Portal, Session } from "@carebridge/contracts";
import { and, eq, isNotNull } from "drizzle-orm";
import type { AppConfig } from "../../config";
import type { AppDatabase } from "../../db/client";
import { otpChallenges, patientContacts, patients } from "../../db/schema";
import { AppError } from "../../http/errors";
import type { OtpService } from "../patients/otp";
import type { AuthService, RequestMeta } from "./auth.service";

/**
 * Mobile-OTP sign-in. A second *method* in front of the shared `startSession`, so everything after the
 * proof of identity (token, refresh rotation, revocation, audit) is identical to password sign-in.
 *
 * Off by default (`OTP_LOGIN_ENABLED`). Production refuses to enable it without a real SMS gateway.
 * The request step answers identically whether or not an account exists, and numbers shared by more than
 * one account are never used for sign-in: those people use their password.
 */
export class OtpLoginService {
  constructor(
    private readonly db: AppDatabase,
    private readonly config: AppConfig,
    private readonly otp: OtpService,
    private readonly auth: AuthService,
  ) {}

  private requireEnabled(): void {
    if (!this.config.OTP_LOGIN_ENABLED) throw new AppError("not_found", "Route not found");
  }

  get enabled(): boolean {
    return this.config.OTP_LOGIN_ENABLED;
  }

  async request(input: { mobile: string; portal: Portal }, meta: RequestMeta) {
    this.requireEnabled();
    void meta;
    // Only the patient portal signs in with a mobile number.
    const accounts =
      input.portal === "patient"
        ? await this.db
            .selectDistinct({ userId: patients.userId })
            .from(patientContacts)
            .innerJoin(patients, eq(patients.id, patientContacts.patientId))
            .where(
              and(
                eq(patientContacts.kind, "mobile"),
                eq(patientContacts.value, input.mobile),
                isNotNull(patientContacts.verifiedAt),
                isNotNull(patients.userId),
                eq(patients.status, "active"),
              ),
            )
        : [];
    const bound = accounts.length === 1 ? (accounts[0]?.userId ?? undefined) : undefined;
    return this.otp.issue({
      purpose: "login",
      mobile: input.mobile,
      ...(bound ? { requestedByUserId: bound } : {}),
      // No account, or several: create a challenge anyway (same response) but send nothing.
      deliver: Boolean(bound),
    });
  }

  async verify(
    input: { challengeId: string; code: string; portal: Portal },
    meta: RequestMeta,
  ): Promise<{ session: Session; refreshToken: string }> {
    this.requireEnabled();
    const [challenge] = await this.db
      .select()
      .from(otpChallenges)
      .where(eq(otpChallenges.id, input.challengeId))
      .limit(1);
    const generic = () =>
      new AppError("invalid_credentials", "The code is incorrect or has expired");
    if (!challenge || challenge.purpose !== "login") throw generic();

    try {
      await this.otp.check({
        challengeId: challenge.id,
        code: input.code,
        purpose: "login",
        mobile: challenge.mobile,
      });
    } catch {
      throw generic(); // wrong, expired or exhausted: one answer for all
    }
    const userId = challenge.requestedByUserId;
    const user = userId ? await this.auth.findUser(userId) : undefined;
    if (!user) throw generic();

    await this.db.transaction((tx) => this.otp.consume(tx, challenge.id));
    return this.auth.startSession(user, input.portal, meta, "otp");
  }
}
