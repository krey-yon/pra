import type { ReviewFinding } from "./finding.ts";
export type DiffFile = { path: string; lines: number[] };
export function findingMatchesDiff(finding: ReviewFinding, files: readonly DiffFile[]): boolean {
  const file = files.find((candidate) => candidate.path === finding.path);
  return file !== undefined && file.lines.includes(finding.line);
}
