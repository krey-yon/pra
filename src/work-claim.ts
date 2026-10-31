import { AppError } from "./app-error.ts";
import type { WorkItem } from "./work-item.ts";

export type TrackedWork = WorkItem & {
  state: "queued" | "claimed";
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
