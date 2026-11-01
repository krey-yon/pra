import { expect, test } from "vitest";
import { sweepVanishedWork, type TrackedWork } from "./work-claim.ts";
import { createWorkItem } from "./work-item.ts";

test("a crashed worker is sweepable", () => {
  const item: TrackedWork = {
    ...createWorkItem({
      kind: "review",
      dedupeKey: "repo#1",
      payload: { headSha: "abc" },
    }),
    state: "running",
    claimedBy: "worker-a",
    failure: null,
    attempt: 0,
    heartbeatMs: 0,
  };
  expect(sweepVanishedWork([item], 60_000, 30_000)).toBe(1);
  expect(item.state).toBe("queued");
  expect(item.claimedBy).toBeNull();
});
