import { expect, test } from "vitest";
import { budgetReviewByDiffSize, partialCoverageSentence } from "./review-budget.ts";

test("budgets a review by diff size", () => {
  const budget = budgetReviewByDiffSize(["a", "b", "c"], 2);
  expect(budget.partial).toBe(true);
  expect(partialCoverageSentence(budget)).toContain("Not covered");
});
