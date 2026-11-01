import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { retentionDue } from "./retention-schedule.ts";

test("now 1000 last 0 interval 1000 is due", () => {
  expect(retentionDue(1000, 0, 1000)).toBe(true);
});

test("now 999 last 0 interval 1000 is not due", () => {
  expect(retentionDue(999, 0, 1000)).toBe(false);
});

test("interval 0 throws invalid retention interval", () => {
  const error = errorFromDue(0);
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "invalid_retention_interval",
    message: "invalid retention interval",
  });
});

function errorFromDue(intervalMs: number): unknown {
  try {
    retentionDue(1000, 0, intervalMs);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}
