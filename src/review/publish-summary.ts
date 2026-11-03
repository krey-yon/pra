export type SummaryComment = {
  body: string;
  previousReviewUrl: string | null;
};

export function publishSummaryComment(input: {
  findings: readonly string[];
  previousReviewUrl?: string | null;
}): SummaryComment {
  return {
    body: input.findings.join("\n"),
    previousReviewUrl: input.previousReviewUrl ?? null,
  };
}

export function inheritSummaryFromLedger(entries: readonly string[]): string {
  return entries.join("\n");
}
