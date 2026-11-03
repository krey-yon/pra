import { beforeEach, expect, test } from "vitest";
import { claimActorLease, clearActorLeases, releaseActorLease } from "./actor-lease.ts";
import { claimWorkAndLease, fenceGithubWrite, stopPublishWhenLeaseLost } from "./write-fence.ts";

beforeEach(() => {
  clearActorLeases();
});

test("a second worker cannot send for the same item", () => {
  const winner = claimWorkAndLease({ pullRequestKey: "pr:1", holderId: "worker-a" });
  const loser = claimWorkAndLease({ pullRequestKey: "pr:1", holderId: "worker-b" });
  expect(winner?.holderId).toBe("worker-a");
  expect(loser).toBeNull();
  expect(
    fenceGithubWrite({
      pullRequestKey: "pr:1",
      holderId: "worker-b",
      epoch: 1,
      body: "nope",
    }),
  ).toBeNull();
  expect(
    fenceGithubWrite({
      pullRequestKey: "pr:1",
      holderId: "worker-a",
      epoch: 1,
      body: "ok",
    })?.body,
  ).toBe("ok");
});

test("a lost lease does not publish", () => {
  claimActorLease({ pullRequestKey: "pr:1", holderId: "worker-a" });
  releaseActorLease({ pullRequestKey: "pr:1", holderId: "worker-a", epoch: 1 });
  expect(
    stopPublishWhenLeaseLost({
      pullRequestKey: "pr:1",
      holderId: "worker-a",
      epoch: 1,
      body: "late",
    }),
  ).toBe("stopped");
});
