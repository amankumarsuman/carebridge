import { ERROR_STATUS, type ErrorCode } from "@carebridge/contracts";

export class AppError extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: { path: string; message: string }[],
    status: number = ERROR_STATUS[code],
  ) {
    super(message);
    this.name = "AppError";
    this.status = status;
  }
}

export const unauthenticated = (message = "Authentication required") =>
  new AppError("unauthenticated", message);
export const forbidden = (message = "You do not have permission to perform this action") =>
  new AppError("forbidden", message);
