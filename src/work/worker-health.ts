import { AppError } from "../errors/app-error.ts";

export type WorkerHealth = { status: "ok" | "down"; queued: number; running: number };

export function workerHealth(input: {
  queueStarted: boolean;
  queued: number;
  running: number;
}): WorkerHealth {
  if (!isNonNegativeInteger(input.queued) || !isNonNegativeInteger(input.running)) {
    throw new AppError("invalid_health", "invalid health");
  }
  return {
    status: input.queueStarted ? "ok" : "down",
    queued: input.queued,
    running: input.running,
  };
}

function isNonNegativeInteger(value: number): boolean {
  return Number.isInteger(value) && value >= 0;
}
