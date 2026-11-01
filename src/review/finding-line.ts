import { AppError } from "../errors/app-error.ts";
import type { ReviewFinding } from "./finding.ts";
import { findingMatchesDiff, type DiffFile } from "./finding-diff.ts";
export function requireFindingOnPatch(finding: ReviewFinding, files: readonly DiffFile[]): void {
  if (!findingMatchesDiff(finding, files)) throw new AppError("line_outside_patch", "line outside patch");
}
