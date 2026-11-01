import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { admitSpecialistExecute } from "./specialist-limit.ts";

test("a specialist can execute twice and then stops", () => {
  const first = admitSpecialistExecute(0);
  const second = admitSpecialistExecute(first);
  expect(second).toBe(2);
  expect(() => {
    admitSpecialistExecute(second);
  }).toThrow(AppError);
});
