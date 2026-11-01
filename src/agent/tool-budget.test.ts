import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { admitToolCall, createToolBudget } from "./tool-budget.ts";

test("stops the turn when the tool budget is spent", () => {
  const budget = createToolBudget(1);
  admitToolCall(budget);
  expect(() => {
    admitToolCall(budget);
  }).toThrow(AppError);
  expect(budget.used).toBe(1);
});
