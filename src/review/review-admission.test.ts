import { expect, test } from "vitest";
import { shouldStartReviewOnOpen } from "./review-admission.ts";

test("reviews a trusted open and holds an untrusted fork", () => {
  expect(
    shouldStartReviewOnOpen({ mode: "auto", fork: "trusted", approved: false }),
  ).toBe("start");
  expect(
    shouldStartReviewOnOpen({ mode: "auto", fork: "untrusted", approved: false }),
  ).toBe("hold");
});

test("an untrusted fork waits for approval", () => {
  expect(
    shouldStartReviewOnOpen({ mode: "approval", fork: "untrusted", approved: false }),
  ).toBe("hold");
  expect(
    shouldStartReviewOnOpen({ mode: "approval", fork: "untrusted", approved: true }),
  ).toBe("start");
});
