import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { FastifyBaseLogger } from "fastify";
import type { AppConfig } from "../config";
import { AppError } from "../http/errors";
import { maskMobile } from "../modules/patients/util";

/** Delivery of text messages. Replace the implementation to integrate a real SMS provider. */
export interface SmsGateway {
  send(to: string, message: string): Promise<void>;
}

/**
 * Development only. Writes the message (including one-time codes) to the API log and appends it to
 * a local outbox file so developers and browser tests can read codes. Refused in production.
 */
export class ConsoleSmsGateway implements SmsGateway {
  constructor(
    private readonly log: FastifyBaseLogger,
    private readonly outboxFile: string,
  ) {}
  send(to: string, message: string): Promise<void> {
    this.log.info({ to: maskMobile(to) }, `SMS (development, not delivered): ${message}`);
    const file = resolve(this.outboxFile);
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), to, message })}\n`);
    return Promise.resolve();
  }
}

export class UnavailableSmsGateway implements SmsGateway {
  send(): Promise<void> {
    throw new AppError("internal_error", "SMS delivery is not configured", undefined, 503);
  }
}

export function createSmsGateway(config: AppConfig, log: FastifyBaseLogger): SmsGateway {
  return config.SMS_PROVIDER === "console"
    ? new ConsoleSmsGateway(log, config.SMS_OUTBOX_FILE)
    : new UnavailableSmsGateway();
}
