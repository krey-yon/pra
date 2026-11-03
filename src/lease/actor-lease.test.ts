import { beforeEach, expect, test } from "vitest";
import {
  claimActorLease,
  clearActorLeases,
  getActorLease,
  releaseActorLease,
  renewActorLease,
} from "./actor-lease.ts";

beforeEach(() => {
  clearActorLeases();
});

test("holds one pull request actor lease", () => {
  const first = claimActorLease({ pullRequestKey: "pr:1", holderId: "worker-a" });
  const second = claimActorLease({ pullRequestKey: "pr:1", holderId: "worker-b" });
  expect(first?.holderId).toBe("worker-a");
  expect(second).toBeNull();
  expect(renewActorLease({ pullRequestKey: "pr:1", holderId: "worker-b", epoch: 1 })).toBeNull();
  expect(renewActorLease({ pullRequestKey: "pr:1", holderId: "worker-a", epoch: 1 })?.holderId).toBe(
    "worker-a",
  );
  expect(releaseActorLease({ pullRequestKey: "pr:1", holderId: "worker-a", epoch: 2 })).toBe(false);
  expect(releaseActorLease({ pullRequestKey: "pr:1", holderId: "worker-a", epoch: 1 })).toBe(true);
  expect(getActorLease("pr:1")).toBeUndefined();
});
