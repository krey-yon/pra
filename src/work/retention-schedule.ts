import { AppError } from "../errors/app-error.ts";

export const retentionIntervalMs = 3_600_000;

export function retentionDue(
  nowMs: number,
  lastRunMs: number,
  intervalMs: number = retentionIntervalMs,
): boolean {
  if (!Number.isInteger(intervalMs) || intervalMs < 1) {
    throw new AppError("invalid_retention_interval", "invalid retention interval");
  }
  return nowMs - lastRunMs >= intervalMs;
}
