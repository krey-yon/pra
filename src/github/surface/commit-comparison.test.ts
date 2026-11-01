import { expect, test } from "vitest";
import { AppError } from "../../errors/app-error.ts";
import { readCommitComparison } from "./commit-comparison.ts";

test("a comparison with one commit maps ahead, behind, and the commit", () => {
  const comparison = readCommitComparison({
    ahead_by: 1,
    behind_by: 2,
    commits: [{ sha: "abc123", commit: { message: "add comparison" } }],
  });
  expect(comparison).toEqual({
    aheadBy: 1,
    behindBy: 2,
    commits: [{ sha: "abc123", message: "add comparison" }],
  });
});

test("ahead_by -1 throws invalid comparison", () => {
  const error = errorFromRead({
    ahead_by: -1,
    behind_by: 0,
    commits: [{ sha: "abc123", commit: { message: "add comparison" } }],
  });
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "invalid_comparison",
    message: "invalid comparison",
  });
});

function errorFromRead(body: {
  ahead_by: number;
  behind_by: number;
  commits: readonly { sha: string; commit: { message: string } }[];
}): unknown {
  try {
    readCommitComparison(body);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}
