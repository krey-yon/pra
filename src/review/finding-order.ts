import type { ReviewFinding } from "./finding.ts";
export function sortFindings(findings: readonly ReviewFinding[]): ReviewFinding[] {
  return [...findings].sort((left, right) => left.path.localeCompare(right.path) || left.line - right.line);
}
