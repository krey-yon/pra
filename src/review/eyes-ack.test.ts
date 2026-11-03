import { expect, test } from "vitest";
import { ackReviewWithEyes } from "./eyes-ack.ts";

test("acks a review with the eyes reaction", () => {
  expect(ackReviewWithEyes(false)).toBe("eyes");
  expect(ackReviewWithEyes(true)).toBe("skip");
});
