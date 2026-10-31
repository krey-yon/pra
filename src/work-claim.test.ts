import { expect, test } from "vitest";
import { claimQueuedWork, type TrackedWork } from "./work-claim.ts";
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
