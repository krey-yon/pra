import { expect, test } from "vitest";
import { workKindForComment } from "./work-intake.ts";

test("/review returns review", () => {
  expect(workKindForComment("/review")).toBe("review");
});

test("/help returns null", () => {
  expect(workKindForComment("/help")).toBeNull();
});

test("hello returns null", () => {
  expect(workKindForComment("hello")).toBeNull();
});
