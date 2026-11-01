import { readHiddenFindingId } from "./finding-id.ts";
export type OpenFinding = { id: string; body: string };
export function rebuildOpenFindings(comments: readonly { body: string }[]): OpenFinding[] {
  const findings: OpenFinding[] = [];
  for (const comment of comments) {
    const id = readHiddenFindingId(comment.body);
    if (id !== null) findings.push({ id, body: comment.body });
  }
  return findings;
}
