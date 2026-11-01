import { AppError } from "../../errors/app-error.ts";

export const actionsLogMaxBytes = 100_000;

export function readActionsLog(body: Buffer): string {
  if (body.byteLength > actionsLogMaxBytes) {
    throw new AppError("log_too_large", "log too large");
  }
  return body.toString("utf8");
}
