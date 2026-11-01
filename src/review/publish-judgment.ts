import { AppError } from "../errors/app-error.ts";
import type { JudgedFinding } from "./judgment.ts";
export function requireJudgment(finding: JudgedFinding | { body: string }): asserts finding is JudgedFinding {
  if (!("severity" in finding)) throw new AppError("unjudged_report", "unjudged report");
}
