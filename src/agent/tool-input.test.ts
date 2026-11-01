import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { validateThenRepair } from "./tool-input.ts";

test("repairs an invalid tool payload once", () => {
  let repairs = 0;
  const result = validateThenRepair({ path: "" }, () => {
    repairs += 1;
    return { path: "note.txt" };
  });
  expect(result).toEqual({ path: "note.txt" });
  expect(repairs).toBe(1);
});

test("rejects a payload that is still invalid after one repair", () => {
  expect(() => {
    validateThenRepair({ path: 1 }, () => {
      return { path: "" };
    });
  }).toThrow(AppError);
});
