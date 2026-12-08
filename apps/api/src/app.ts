import type { ErrorCode } from "@carebridge/contracts";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyError, type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { ZodError } from "zod";
import type { AppConfig } from "./config";
import type { AppDatabase } from "./db/client";
import { AppError } from "./http/errors";
import { MAX_DOCUMENT_BYTES } from "@carebridge/contracts";
import multipart from "@fastify/multipart";
import { createSmsGateway, type SmsGateway } from "./infra/sms";
import { LocalDiskStorage, type FileStorage } from "./infra/storage";
import { AuthService } from "./modules/auth/auth.service";
import { OtpLoginService } from "./modules/auth/otp-login";
import { createScanner, type MalwareScanner } from "./infra/scanner";
import { OtpService } from "./modules/patients/otp";
import { PatientService } from "./modules/patients/patients.service";
import { PlatformPatientService } from "./modules/patients/platform.service";
import { registerPatientRoutes } from "./modules/patients/patients.routes";
import { DocumentService } from "./modules/patients/documents.service";
import { FamilyService } from "./modules/patients/family.service";
import { ConsentService } from "./modules/patients/sharing.service";
import { registerAuthRoutes } from "./modules/auth/auth.routes";
import { registerOrganizationRoutes } from "./modules/organizations/organizations.routes";
import "./context";

export interface BuildAppOptions {
  config: AppConfig;
  db: AppDatabase;
  ping: () => Promise<void>;
  /** Replace the SMS gateway (tests capture messages here). */
  sms?: SmsGateway;
  /** Replace the malware scanner (tests use a fake clamd). */
  scanner?: MalwareScanner;
  /** Replace document storage (tests use memory). */
  storage?: FileStorage;
  /** Disable logging in tests. */
  logger?: boolean;
}

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,64}$/;

function loggerOptions(config: AppConfig, enabled: boolean) {
  if (!enabled) return false;
  return {
    level: config.LOG_LEVEL,
    // Never log credentials, tokens or cookies.
    redact: {
      paths: [
        "req.headers.authorization",
        "req.headers.cookie",
        'res.headers["set-cookie"]',
        "*.password",
        "*.passwordHash",
        "*.accessToken",
        "*.refreshToken",
      ],
      censor: "[redacted]",
    },
    ...(config.isProduction
      ? {}
      : {
          transport: {
            target: "pino-pretty",
            options: { colorize: true, translateTime: "HH:MM:ss" },
          },
        }),
  };
}

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const { config, db } = options;

  const app = Fastify({
    logger: loggerOptions(config, options.logger ?? true),
    trustProxy: config.TRUST_PROXY,
    bodyLimit: 100 * 1024,
    requestIdHeader: false,
    genReqId: (request) => {
      const incoming = request.headers["x-request-id"];
      return typeof incoming === "string" && REQUEST_ID_PATTERN.test(incoming)
        ? incoming
        : randomUUID();
    },
  });

  const auth = new AuthService(db, config);
  const sms = options.sms ?? createSmsGateway(config, app.log);
  const storage = options.storage ?? new LocalDiskStorage(config.UPLOAD_DIR);
  const otp = new OtpService(db, config, sms);
  app.decorate("deps", {
    config,
    db,
    auth,
    otpLogin: new OtpLoginService(db, config, otp, auth),
    patientModule: {
      patients: new PatientService({ db, config, sms, otp, auth, log: app.log }),
      consents: new ConsentService(db),
      family: new FamilyService(db),
      documents: new DocumentService(db, storage, options.scanner ?? createScanner(config)),
      platform: new PlatformPatientService(db),
    },
  });

  await app.register(helmet);
  await app.register(cors, {
    origin: config.CORS_ORIGINS,
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Request-Id"],
    exposedHeaders: ["X-Request-Id", "Content-Disposition"],
  });
  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: MAX_DOCUMENT_BYTES, files: 1, fields: 10 } });
  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: () => new AppError("rate_limited", "Too many requests. Try again later."),
  });

  app.addHook("onSend", async (request, reply) => {
    reply.header("x-request-id", request.id);
  });

  app.setNotFoundHandler((request, reply) =>
    reply.status(404).send(envelope("not_found", "Route not found", request.id)),
  );

  app.setErrorHandler((error: FastifyError | AppError | ZodError, request, reply) => {
    if (error instanceof AppError) {
      return reply
        .status(error.status)
        .send(envelope(error.code, error.message, request.id, error.details));
    }
    if (error instanceof ZodError) {
      // Report which fields failed, never the submitted values.
      const details = error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      }));
      return reply
        .status(400)
        .send(envelope("validation_failed", "The request is invalid", request.id, details));
    }
    const status =
      "statusCode" in error && typeof error.statusCode === "number" ? error.statusCode : 500;
    if (status >= 400 && status < 500) {
      // Malformed JSON, unsupported media type, oversized body, etc.
      const code: ErrorCode = status === 429 ? "rate_limited" : "validation_failed";
      return reply
        .status(status)
        .send(envelope(code, "The request could not be processed", request.id));
    }
    request.log.error({ err: error }, "unhandled error");
    return reply
      .status(500)
      .send(envelope("internal_error", "An unexpected error occurred", request.id));
  });

  app.get("/health", async () => ({ status: "ok" }));
  app.get("/ready", async (_request, reply) => {
    try {
      await options.ping();
      return { status: "ready" };
    } catch (error) {
      app.log.error({ err: error }, "readiness check failed");
      return reply.status(503).send({ status: "unavailable" });
    }
  });

  registerAuthRoutes(app);
  registerOrganizationRoutes(app);
  registerPatientRoutes(app);

  return app;
}

function envelope(
  code: ErrorCode,
  message: string,
  requestId: string,
  details?: { path: string; message: string }[],
) {
  return { error: { code, message, requestId, ...(details ? { details } : {}) } };
}
