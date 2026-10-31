import { AppError } from "./app-error.ts";
import type { WorkItem } from "./work-item.ts";

export type TrackedWork = WorkItem & {
  state: "queued" | "claimed" | "running" | "completed";
  claimedBy: string | null;
};

export function claimQueuedWork(items: TrackedWork[], workerId: string): TrackedWork | null {
  if (workerId.length === 0) {
    throw new AppError("invalid_worker", "invalid worker");
  }
  const item = items.find((candidate) => candidate.state === "queued");
  if (item === undefined) {
    return null;
  }
  item.state = "claimed";
  item.claimedBy = workerId;
  return item;
}

export function markWorkRunning(item: TrackedWork): void {
  if (item.state !== "claimed") {
    throw new AppError("invalid_work_state", "invalid work state");
  }
  item.state = "running";
}

export function completeWork(item: TrackedWork): void {
  if (item.state !== "running") {
    throw new AppError("invalid_work_state", "invalid work state");
  }
  item.state = "completed";
}
