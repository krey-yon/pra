import { expect, test } from "vitest";
import { readRepoPolicyRules, snapshotPolicyFromBase } from "./policy-snapshot.ts";

test("snapshots policy from the base commit", () => {
  const snapshot = snapshotPolicyFromBase("abc", ["rule-a"]);
  expect(snapshot.baseSha).toBe("abc");
  expect(readRepoPolicyRules([{ path: ".pr-agent/x.mdc", body: "keep" }])).toEqual(["keep"]);
});
