import { beforeEach, expect, test } from "vitest";
import { clearReviewedHeads, reviewOncePerHead } from "./review-once.ts";

beforeEach(() => {
  clearReviewedHeads();
});

test("reviews once per admitted head", () => {
  expect(reviewOncePerHead("sha1")).toBe("start");
  expect(reviewOncePerHead("sha1")).toBe("skip");
  expect(reviewOncePerHead("sha2")).toBe("start");
});
