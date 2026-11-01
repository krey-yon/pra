import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { thinkingLevelFor } from "./thinking-policy.ts";

test("defaults thinking to off", () => {
  expect(thinkingLevelFor(undefined)).toBe("off");
});

test("accepts a known thinking level", () => {
  expect(thinkingLevelFor("medium")).toBe("medium");
});

test("rejects an unknown thinking level", () => {
  expect(() => {
    thinkingLevelFor("auto");
  }).toThrow(AppError);
});
