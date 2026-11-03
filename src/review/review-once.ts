const reviewedHeads = new Set<string>();

export function reviewOncePerHead(headSha: string): "start" | "skip" {
  if (reviewedHeads.has(headSha)) {
    return "skip";
  }
  reviewedHeads.add(headSha);
  return "start";
}

export function clearReviewedHeads(): void {
  reviewedHeads.clear();
}
