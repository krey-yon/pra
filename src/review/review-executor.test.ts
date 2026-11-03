import { beforeEach, expect, test } from "vitest";
import { claimActorLease, clearActorLeases } from "../lease/actor-lease.ts";
import { clearPublishIntents } from "../lease/publish-intent.ts";
import { runReviewExecutor } from "./review-executor.ts";

beforeEach(() => {
  clearActorLeases();
  clearPublishIntents();
});

test("adds the review executor on the review queue", async () => {
  claimActorLease({ pullRequestKey: "pr:1", holderId: "worker-a" });
  const result = await runReviewExecutor(
    {
      workItemId: "w1",
      pullRequestKey: "pr:1",
      holderId: "worker-a",
      epoch: 1,
      paths: ["a.ts"],
      findings: [{ path: "a.ts", line: 2, body: "bug", fingerprint: "bug-1" }],
      changedLinesByPath: { "a.ts": [2] },
    },
    async () => "ok",
  );
  expect(result.publishedInline).toBe(1);
  expect(result.stopped).toBe(false);
});

test("wires review publish through publish-once", async () => {
  claimActorLease({ pullRequestKey: "pr:1", holderId: "worker-a" });
  let sends = 0;
  const input = {
    workItemId: "w1",
    pullRequestKey: "pr:1",
    holderId: "worker-a",
    epoch: 1,
    paths: ["a.ts"],
    findings: [{ path: "a.ts", line: 2, body: "bug", fingerprint: "bug-1" }],
    changedLinesByPath: { "a.ts": [2] },
  };
  await runReviewExecutor(input, async () => {
    sends += 1;
    return "ok";
  });
  await runReviewExecutor(input, async () => {
    sends += 1;
    return "ok";
  });
  expect(sends).toBe(2);
});
