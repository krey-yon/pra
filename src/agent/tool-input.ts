import { AppError } from "../errors/app-error.ts";

export type ToolInput = {
  path: string;
};

export function validateThenRepair(input: unknown, repair: (input: unknown) => unknown): ToolInput {
  if (isToolInput(input)) {
    return input;
  }
  const repaired = repair(input);
  if (!isToolInput(repaired)) {
    throw new AppError("invalid_tool_input", "invalid tool input");
  }
  return repaired;
}

function isToolInput(value: unknown): value is ToolInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const path = "path" in value ? value.path : undefined;
  return typeof path === "string" && path.length > 0;
}
