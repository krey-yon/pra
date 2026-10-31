import { expect, test } from "vitest";
import {
  createThrottledOctokit,
  retryPrimaryLimit,
  retrySecondaryLimit,
} from "./github-throttle.ts";

test("retryPrimaryLimit allows the first three attempts", () => {
  expect(retryPrimaryLimit(2)).toBe(true);
  expect(retryPrimaryLimit(3)).toBe(false);
});

test("retrySecondaryLimit allows the first three attempts", () => {
  expect(retrySecondaryLimit(0)).toBe(true);
  expect(retrySecondaryLimit(3)).toBe(false);
});

test("createThrottledOctokit returns a client", () => {
  expect(createThrottledOctokit("ghs_local")).toBeTypeOf("object");
});
