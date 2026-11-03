import { expect, test } from "vitest";
import { shouldReviewPush } from "./review-cadence.ts";

test("reviews every later push when cadence is every_push", () => {
  expect(
    shouldReviewPush({ cadence: "every_push", mode: "auto", isFirstHead: false }),
  ).toBe(true);
  expect(shouldReviewPush({ cadence: "once", mode: "auto", isFirstHead: false })).toBe(false);
  expect(() =>
    shouldReviewPush({ cadence: "every_push", mode: "manual", isFirstHead: true }),
  ).toThrow("invalid feature flag");
});
