export type ReviewBudget = {
  coveredPaths: readonly string[];
  uncoveredPaths: readonly string[];
  partial: boolean;
};

export function budgetReviewByDiffSize(
  paths: readonly string[],
  maxPaths: number,
): ReviewBudget {
  if (paths.length <= maxPaths) {
    return { coveredPaths: paths, uncoveredPaths: [], partial: false };
  }
  return {
    coveredPaths: paths.slice(0, maxPaths),
    uncoveredPaths: paths.slice(maxPaths),
    partial: true,
  };
}

export function partialCoverageSentence(budget: ReviewBudget): string | null {
  if (!budget.partial) {
    return null;
  }
  return `Partial review. Not covered: ${budget.uncoveredPaths.join(", ")}.`;
}
