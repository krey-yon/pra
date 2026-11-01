import type { ReviewFinding } from "./finding.ts";
export function renderFindingBody(finding: ReviewFinding): string {
  return finding.body.trim();
}
