import { expect, test } from "vitest";
import { inheritSummaryFromLedger, publishSummaryComment } from "./publish-summary.ts";

test("publishes the summary comment without a merge verdict", () => {
  const summary = publishSummaryComment({
    findings: ["bug on auth"],
  });
  expect(summary.body).toBe("bug on auth");
  expect(summary.body.includes("approve for merge")).toBe(false);
});

test("inherits summary copy from the ledger", () => {
  expect(inheritSummaryFromLedger(["a", "b"])).toBe("a\nb");
});
