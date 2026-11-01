import { AppError } from "../errors/app-error.ts";

export type ToolBudget = {
  used: number;
  limit: number;
};

export function createToolBudget(limit: number): ToolBudget {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new AppError("invalid_tool_budget", "invalid tool budget");
  }
  return { used: 0, limit };
}

export function admitToolCall(budget: ToolBudget): void {
  if (budget.used >= budget.limit) {
    throw new AppError("tool_budget", "tool budget");
  }
  budget.used += 1;
}
