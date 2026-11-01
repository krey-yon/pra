import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import {
  claimQueuedWork,
  completeWork,
  dropMaxAttemptsColumnSql,
  failWork,
  markWorkRunning,
  releaseInfrastructureFailure,
  retainWork,
  retryWork,
  sweepVanishedWork,
  type TrackedWork,
} from "./work-claim.ts";
import { createWorkItem } from "./work-item.ts";

test("first claim returns the first id, second claim returns the second id, and a third claim returns null", () => {
  const first = queuedWork("repo#1");
  const second = queuedWork("repo#2");
  const items = [first, second];
  const claimedFirst = claimQueuedWork(items, "worker-a");
  expect(claimedFirst).toBe(first);
  expect(claimedFirst?.id).toBe(first.id);
  expect(first.state).toBe("claimed");
  expect(first.claimedBy).toBe("worker-a");
  const claimedSecond = claimQueuedWork(items, "worker-a");
  expect(claimedSecond).toBe(second);
  expect(claimedSecond?.id).toBe(second.id);
  expect(second.state).toBe("claimed");
  expect(second.claimedBy).toBe("worker-a");
  expect(first.state).toBe("claimed");
  expect(first.claimedBy).toBe("worker-a");
  expect(claimQueuedWork(items, "worker-a")).toBeNull();
});

test("a claimed item becomes running and a queued item throws invalid work state", () => {
  const claimed = queuedWork("repo#1");
  claimed.state = "claimed";
  claimed.claimedBy = "worker-a";
  markWorkRunning(claimed);
  expect(claimed.state).toBe("running");
  const queued = queuedWork("repo#2");
  const error = errorFromMarkRunning(queued);
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "invalid_work_state",
    message: "invalid work state",
  });
});

test("a running item and a 404 error becomes failed with not_found and a queued item throws invalid work state", () => {
  const running = queuedWork("repo#1");
  running.state = "running";
  running.claimedBy = "worker-a";
  failWork(running, { status: 404 });
  expect(running.state).toBe("failed");
  expect(running.failure).toBe("not_found");
  const queued = queuedWork("repo#2");
  const error = errorFromFail(queued);
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "invalid_work_state",
    message: "invalid work state",
  });
});

test("a running item becomes completed and a claimed item throws invalid work state", () => {
  const running = queuedWork("repo#1");
  running.state = "running";
  running.claimedBy = "worker-a";
  completeWork(running);
  expect(running.state).toBe("completed");
  const claimed = queuedWork("repo#2");
  claimed.state = "claimed";
  claimed.claimedBy = "worker-a";
  const error = errorFromComplete(claimed);
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "invalid_work_state",
    message: "invalid work state",
  });
});

test("a failed item with attempt 0 becomes queued with attempt 1, claimedBy null, and failure null", () => {
  const failed = queuedWork("repo#1");
  failed.state = "failed";
  failed.claimedBy = "worker-a";
  failed.failure = "not_found";
  failed.attempt = 0;
  retryWork(failed);
  expect(failed.state).toBe("queued");
  expect(failed.attempt).toBe(1);
  expect(failed.claimedBy).toBeNull();
  expect(failed.failure).toBeNull();
});

test("a failed item with attempt 1, model small, and fallback large retries to attempt 2 and model large", () => {
  const failed = queuedWork("repo#1");
  failed.state = "failed";
  failed.claimedBy = "worker-a";
  failed.failure = "not_found";
  failed.attempt = 1;
  failed.payload.model = "small";
  failed.payload.fallback = "large";
  retryWork(failed);
  expect(failed.attempt).toBe(2);
  expect(failed.payload.model).toBe("large");
});

test("a failed item with attempt 0, model small, and fallback large retries to attempt 1 and model small", () => {
  const failed = queuedWork("repo#1");
  failed.state = "failed";
  failed.claimedBy = "worker-a";
  failed.failure = "not_found";
  failed.attempt = 0;
  failed.payload.model = "small";
  failed.payload.fallback = "large";
  retryWork(failed);
  expect(failed.attempt).toBe(1);
  expect(failed.payload.model).toBe("small");
});

test("a failed item with attempt 2 throws work budget and stays failed with attempt 2", () => {
  const failed = queuedWork("repo#1");
  failed.state = "failed";
  failed.claimedBy = "worker-a";
  failed.failure = "not_found";
  failed.attempt = 2;
  const error = errorFromRetry(failed);
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "work_budget",
    message: "work budget",
  });
  expect(failed.state).toBe("failed");
  expect(failed.attempt).toBe(2);
  expect(failed.claimedBy).toBe("worker-a");
  expect(failed.failure).toBe("not_found");
});

test("a failed item with failure unavailable and attempt 2 becomes queued with attempt 2 and failure null, and a failed item with failure not_found throws invalid work state", () => {
  const failed = queuedWork("repo#1");
  failed.state = "failed";
  failed.claimedBy = "worker-a";
  failed.failure = "unavailable";
  failed.attempt = 2;
  releaseInfrastructureFailure(failed);
  expect(failed.state).toBe("queued");
  expect(failed.attempt).toBe(2);
  expect(failed.claimedBy).toBeNull();
  expect(failed.failure).toBeNull();
  const notFound = queuedWork("repo#2");
  notFound.state = "failed";
  notFound.claimedBy = "worker-a";
  notFound.failure = "not_found";
  notFound.attempt = 2;
  const error = errorFromReleaseInfrastructureFailure(notFound);
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "invalid_work_state",
    message: "invalid work state",
  });
  expect(notFound.state).toBe("failed");
  expect(notFound.attempt).toBe(2);
  expect(notFound.failure).toBe("not_found");
});

test("a running item with heartbeat 0, a claimed item with heartbeat 900, and a completed item with heartbeat 0 sweeps the running item to queued", () => {
  const running = queuedWork("repo#1");
  running.state = "running";
  running.claimedBy = "worker-a";
  running.heartbeatMs = 0;
  const claimed = queuedWork("repo#2");
  claimed.state = "claimed";
  claimed.claimedBy = "worker-b";
  claimed.heartbeatMs = 900;
  const completed = queuedWork("repo#3");
  completed.state = "completed";
  completed.heartbeatMs = 0;
  const items = [running, claimed, completed];
  expect(sweepVanishedWork(items, 1000, 1000)).toBe(1);
  expect(running.state).toBe("queued");
  expect(running.claimedBy).toBeNull();
  expect(running.attempt).toBe(0);
  expect(running.failure).toBeNull();
  expect(claimed.state).toBe("claimed");
  expect(claimed.claimedBy).toBe("worker-b");
  expect(completed.state).toBe("completed");
});

test("completed heartbeat 1 is dropped at cutoff 10, queued heartbeat 1 is kept, and failed heartbeat 20 is kept", () => {
  const completed = queuedWork("repo#1");
  completed.state = "completed";
  completed.heartbeatMs = 1;
  const queued = queuedWork("repo#2");
  queued.heartbeatMs = 1;
  const failed = queuedWork("repo#3");
  failed.state = "failed";
  failed.heartbeatMs = 20;
  const items = [completed, queued, failed];
  const retained = retainWork(items, 10);
  expect(retained).toEqual([queued, failed]);
  expect(retained[0]).toBe(queued);
  expect(retained[1]).toBe(failed);
  expect(items).toEqual([completed, queued, failed]);
  expect(completed.heartbeatMs).toBe(1);
  expect(completed.state).toBe("completed");
  expect(queued.heartbeatMs).toBe(1);
  expect(queued.state).toBe("queued");
  expect(failed.heartbeatMs).toBe(20);
  expect(failed.state).toBe("failed");
});

test("drop max attempts column sql contains drop column and max_attempts", () => {
  expect(dropMaxAttemptsColumnSql).toContain("drop column");
  expect(dropMaxAttemptsColumnSql).toContain("max_attempts");
});

function errorFromFail(item: TrackedWork): unknown {
  try {
    failWork(item, { status: 404 });
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

function errorFromComplete(item: TrackedWork): unknown {
  try {
    completeWork(item);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

function errorFromMarkRunning(item: TrackedWork): unknown {
  try {
    markWorkRunning(item);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

function errorFromRetry(item: TrackedWork): unknown {
  try {
    retryWork(item);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

function errorFromReleaseInfrastructureFailure(item: TrackedWork): unknown {
  try {
    releaseInfrastructureFailure(item);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

function queuedWork(dedupeKey: string): TrackedWork {
  return {
    ...createWorkItem({
      kind: "review",
      dedupeKey,
      payload: { headSha: "abc" },
    }),
    state: "queued",
    claimedBy: null,
    failure: null,
    attempt: 0,
    heartbeatMs: 0,
  };
}
