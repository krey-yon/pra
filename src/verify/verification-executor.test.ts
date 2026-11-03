import { beforeEach, expect, test } from "vitest";
import { claimActorLease, clearActorLeases } from "../lease/actor-lease.ts";
import { clearPublishIntents } from "../lease/publish-intent.ts";
import { runVerificationExecutor } from "./verification-executor.ts";
import { queueVerifyOnSynchronize } from "./queue-verify.ts";
import { skipVerificationWhenEmpty } from "./recheck-findings.ts";

beforeEach(() => {
  clearActorLeases();
  clearPublishIntents();
});

test("adds the verification executor", async () => {
  claimActorLease({ pullRequestKey: "pr:1", holderId: "w" });
  const result = await runVerificationExecutor({
    mode: "manual",
    workItemId: "v1",
    pullRequestKey: "pr:1",
    holderId: "w",
    epoch: 1,
    headMatches: true,
    findings: [{ id: "1", fingerprint: "a", stillPresent: false }],
    send: async () => "ok",
  });
  expect(result.status).toBe("done");
});

test("a push verifies and does not start a second review", () => {
  expect(queueVerifyOnSynchronize("auto")).toBe("queue");
  expect(skipVerificationWhenEmpty(0)).toBe(true);
});
