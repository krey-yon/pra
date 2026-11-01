import { expect, test } from "vitest";
import { AppError } from "../../errors/app-error.ts";
import { actionsLogMaxBytes, readActionsLog } from "./actions-log.ts";

test("a short buffer returns that text", () => {
  expect(readActionsLog(Buffer.from("hello log"))).toBe("hello log");
});

test("a buffer of actionsLogMaxBytes + 1 throws log too large", () => {
  const error = errorFromRead(Buffer.alloc(actionsLogMaxBytes + 1));
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "log_too_large",
    message: "log too large",
  });
});

function errorFromRead(body: Buffer): unknown {
  try {
    readActionsLog(body);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}
