import { expect, test } from "vitest";
import { AppError } from "./app-error.ts";
import { claimQueuedWork, markWorkRunning, type TrackedWork } from "./work-claim.ts";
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

function errorFromMarkRunning(item: TrackedWork): unknown {
  try {
    markWorkRunning(item);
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
  };
}
