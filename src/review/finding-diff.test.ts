import { expect, test } from "vitest";
import { findingMatchesDiff } from "./finding-diff.ts";
test("accepts a finding on a changed line", () => {
  expect(findingMatchesDiff({ path: "a.ts", line: 4, body: "race", severity: "high" }, [{ path: "a.ts", lines: [4, 5] }])).toBe(true);
});
test("rejects a finding on an unchanged file", () => {
  expect(findingMatchesDiff({ path: "b.ts", line: 1, body: "race", severity: "low" }, [{ path: "a.ts", lines: [4] }])).toBe(false);
});
