import { expect, test } from "vitest";
import { pointAtPreviousReview } from "./previous-summary.ts";

test("points a later summary at the previous review", () => {
  expect(pointAtPreviousReview("done", "https://example/pr#1")).toContain("https://example/pr#1");
  expect(pointAtPreviousReview("done", null)).toBe("done");
});
