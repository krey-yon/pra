export type EvidenceClass = "trusted" | "untrusted";

export function classifyPullRequestText(_text: string): EvidenceClass {
  return "untrusted";
}
