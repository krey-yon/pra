export type CheckConclusion = "success" | "neutral" | "failure";

export function setCheckFromFindings(input: {
  publishedCount: number;
  earlierFindingsLoadable: boolean;
}): CheckConclusion {
  if (!input.earlierFindingsLoadable) {
    return "neutral";
  }
  if (input.publishedCount === 0) {
    return "success";
  }
  return "failure";
}
