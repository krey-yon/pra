import { AppError } from "../errors/app-error.ts";

export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

const levels: readonly ThinkingLevel[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

export function thinkingLevelFor(value: string | undefined): ThinkingLevel {
  if (value === undefined) {
    return "off";
  }
  const level = levels.find((candidate) => candidate === value);
  if (level === undefined) {
    throw new AppError("invalid_thinking", "invalid thinking");
  }
  return level;
}
