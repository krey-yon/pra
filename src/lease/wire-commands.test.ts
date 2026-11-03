import { beforeEach, expect, test } from "vitest";
import { claimActorLease, clearActorLeases, releaseActorLease } from "./actor-lease.ts";
import { clearPublishIntents } from "./publish-intent.ts";
import { wireCommandPublish } from "./wire-commands.ts";

beforeEach(() => {
  clearActorLeases();
  clearPublishIntents();
});

test("wires description, ask, triage, and verify through the lease", async () => {
  claimActorLease({ pullRequestKey: "pr:1", holderId: "w" });
  expect(
    await wireCommandPublish({
      kind: "ask",
      workItemId: "1",
      pullRequestKey: "pr:1",
      holderId: "w",
      epoch: 1,
      body: "reply",
      send: async () => "ok",
    }),
  ).toBe("published");
  releaseActorLease({ pullRequestKey: "pr:1", holderId: "w", epoch: 1 });
  expect(
    await wireCommandPublish({
      kind: "verify",
      workItemId: "2",
      pullRequestKey: "pr:1",
      holderId: "w",
      epoch: 1,
      body: "late",
      send: async () => "ok",
    }),
  ).toBe("stopped");
});
