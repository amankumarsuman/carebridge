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

/**
 * Generic HTTP adapter: POST { to, message } with a bearer token. Real providers (MSG91, Twilio, …) each
 * need their own payload and, in India, registered sender IDs and DLT templates, so this is a starting
 * point that must be verified against the chosen provider before production.
 */
export class WebhookSmsGateway implements SmsGateway {
  constructor(
    private readonly url: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}
  async send(to: string, message: string): Promise<void> {
    let response: Response;
    try {
      response = await this.fetchImpl(this.url, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.token}` },
        body: JSON.stringify({ to, message }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new AppError("internal_error", "SMS delivery failed", undefined, 502);
    }
    if (!response.ok) throw new AppError("internal_error", "SMS delivery failed", undefined, 502);
  }
}

export function createSmsGateway(config: AppConfig, log: FastifyBaseLogger): SmsGateway {
  if (config.SMS_PROVIDER === "console") return new ConsoleSmsGateway(log, config.SMS_OUTBOX_FILE);
  if (config.SMS_PROVIDER === "webhook") {
    return new WebhookSmsGateway(
      config.SMS_WEBHOOK_URL as string,
      config.SMS_WEBHOOK_TOKEN as string,
    );
  }
  return new UnavailableSmsGateway();
}
