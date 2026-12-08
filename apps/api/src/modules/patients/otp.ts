import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { and, count, eq, gt, isNull } from "drizzle-orm";
import type { AppConfig } from "../../config";
import { otpChallenges } from "../../db/schema";
import { AppError } from "../../http/errors";
import type { SmsGateway } from "../../infra/sms";
import type { Db } from "./util";

const TTL_SECONDS = 300;
const MAX_ATTEMPTS = 5;
const MAX_PER_WINDOW = 5; // challenges per mobile number per 10 minutes

type Purpose = typeof otpChallenges.$inferInsert.purpose;

export class OtpService {
  constructor(
    private readonly db: Db,
    private readonly config: AppConfig,
    private readonly sms: SmsGateway,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private hash(challengeId: string, code: string): string {
    return createHmac("sha256", this.config.JWT_ACCESS_SECRET)
      .update(`${challengeId}:${code}`)
      .digest("hex");
  }

  async issue(input: {
    purpose: Purpose;
    mobile: string;
    patientId?: string;
    requestedByUserId?: string;
    organizationId?: string;
    /** Set to false to create a challenge without sending a text (used when no account is bound, so the answer looks the same). */
    deliver?: boolean;
  }): Promise<{ challengeId: string; expiresInSeconds: number }> {
    const since = new Date(this.now().getTime() - 10 * 60_000);
    const [recent] = await this.db
      .select({ n: count() })
      .from(otpChallenges)
      .where(and(eq(otpChallenges.mobile, input.mobile), gt(otpChallenges.createdAt, since)));
    if ((recent?.n ?? 0) >= MAX_PER_WINDOW) {
      throw new AppError(
        "rate_limited",
        "Too many codes requested for this number. Try again later.",
      );
    }

    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const expiresAt = new Date(this.now().getTime() + TTL_SECONDS * 1000);
    const [row] = await this.db
      .insert(otpChallenges)
      .values({
        purpose: input.purpose,
        mobile: input.mobile,
        codeHash: "pending",
        expiresAt,
        patientId: input.patientId ?? null,
        requestedByUserId: input.requestedByUserId ?? null,
        organizationId: input.organizationId ?? null,
      })
      .returning({ id: otpChallenges.id });
    if (!row) throw new Error("Failed to create OTP challenge");
    await this.db
      .update(otpChallenges)
      .set({ codeHash: this.hash(row.id, code) })
      .where(eq(otpChallenges.id, row.id));

    if (input.deliver === false) return { challengeId: row.id, expiresInSeconds: TTL_SECONDS };
    await this.sms.send(
      input.mobile,
      `Your CareBridge verification code is ${code}. It expires in 5 minutes. Do not share it.`,
    );
    return { challengeId: row.id, expiresInSeconds: TTL_SECONDS };
  }

  /**
   * Checks a code without consuming it, so a later failure in the same request (for example a
   * duplicate warning) does not force the person to request a new code. Wrong guesses are
   * counted immediately and persist.
   */
  async check(input: {
    challengeId: string;
    code: string;
    purpose: Purpose;
    mobile: string;
    patientId?: string;
  }) {
    const fail = (): never => {
      throw new AppError("validation_failed", "The code is incorrect or has expired", [
        { path: "code", message: "The code is incorrect or has expired" },
      ]);
    };
    const [row] = await this.db
      .select()
      .from(otpChallenges)
      .where(eq(otpChallenges.id, input.challengeId))
      .limit(1);
    if (
      !row ||
      row.purpose !== input.purpose ||
      row.mobile !== input.mobile ||
      (input.patientId !== undefined && row.patientId !== input.patientId) ||
      row.consumedAt ||
      row.expiresAt <= this.now() ||
      row.attempts >= MAX_ATTEMPTS
    ) {
      return fail();
    }
    const expected = Buffer.from(row.codeHash, "hex");
    const actual = Buffer.from(this.hash(row.id, input.code), "hex");
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      await this.db
        .update(otpChallenges)
        .set({ attempts: row.attempts + 1 })
        .where(eq(otpChallenges.id, row.id));
      return fail();
    }
    return row;
  }

  /** Marks the challenge used. Call inside the transaction that acts on the verified number. */
  async consume(tx: Db, challengeId: string): Promise<void> {
    const rows = await tx
      .update(otpChallenges)
      .set({ consumedAt: this.now() })
      .where(and(eq(otpChallenges.id, challengeId), isNull(otpChallenges.consumedAt)))
      .returning({ id: otpChallenges.id });
    if (rows.length === 0) {
      throw new AppError("validation_failed", "The code was already used", [
        { path: "code", message: "The code was already used" },
      ]);
    }
  }
}
