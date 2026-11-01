import { AppError } from "../errors/app-error.ts";
import {
  classifyGithubMutationError,
  type GithubMutationFailure,
} from "../github/auth/github-mutation-error.ts";
import type { WorkItem } from "./work-item.ts";

export const workAttemptBudget = 3;

export const dropMaxAttemptsColumnSql = "alter table work_item drop column if exists max_attempts";

export type TrackedWork = WorkItem & {
  state: "queued" | "claimed" | "running" | "completed" | "failed";
  claimedBy: string | null;
  failure: GithubMutationFailure | null;
  attempt: number;
  heartbeatMs: number;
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

export function failWork(item: TrackedWork, error: unknown): void {
  if (item.state !== "running") {
    throw new AppError("invalid_work_state", "invalid work state");
  }
  item.state = "failed";
  item.failure = classifyGithubMutationError(error);
}

export function retryWork(item: TrackedWork): void {
  if (item.state !== "failed") {
    throw new AppError("invalid_work_state", "invalid work state");
  }
  if (item.attempt + 1 >= workAttemptBudget) {
    throw new AppError("work_budget", "work budget");
  }
  item.state = "queued";
  item.claimedBy = null;
  item.failure = null;
  item.attempt = item.attempt + 1;
  const fallback = item.payload.fallback;
  if (item.attempt >= 2 && typeof fallback === "string" && fallback.length > 0) {
    item.payload.model = fallback;
  }
}

export function releaseInfrastructureFailure(item: TrackedWork): void {
  if (item.state !== "failed" || item.failure !== "unavailable") {
    throw new AppError("invalid_work_state", "invalid work state");
  }
  item.state = "queued";
  item.claimedBy = null;
  item.failure = null;
}

export function sweepVanishedWork(items: TrackedWork[], nowMs: number, staleMs: number): number {
  if (!Number.isInteger(staleMs) || staleMs < 1) {
    throw new AppError("invalid_stale_window", "invalid stale window");
  }
  let swept = 0;
  for (const item of items) {
    if (item.state !== "claimed" && item.state !== "running") {
      continue;
    }
    if (nowMs - item.heartbeatMs < staleMs) {
      continue;
    }
    item.state = "queued";
    item.claimedBy = null;
    swept = swept + 1;
  }
  return swept;
}

export function retainWork(items: readonly TrackedWork[], cutoffMs: number): TrackedWork[] {
  const retained: TrackedWork[] = [];
  for (const item of items) {
    const terminal = item.state === "completed" || item.state === "failed";
    if (terminal && item.heartbeatMs < cutoffMs) {
      continue;
    }
    retained.push(item);
  }
  return retained;
}
