import { expect, test } from "vitest";
import {
  readCheckRuns,
  readCommitStatuses,
  type CheckRunSummary,
  type CommitStatusSummary,
} from "./commit-checks.ts";

test("readCheckRuns returns one summary from page 1", async () => {
  const run: CheckRunSummary = {
    id: 1,
    name: "ci",
    status: "completed",
    conclusion: "success",
  };
  const pages: number[] = [];
  const items = await readCheckRuns(async (page) => {
    pages.push(page);
    if (page === 1) {
      return [run];
    }
    return [];
  });
  expect(items).toEqual([run]);
  expect(pages).toEqual([1]);
});

test("readCommitStatuses returns one summary from page 1", async () => {
  const status: CommitStatusSummary = { context: "ci", state: "success" };
  const pages: number[] = [];
  const items = await readCommitStatuses(async (page) => {
    pages.push(page);
    if (page === 1) {
      return [status];
    }
    return [];
  });
  expect(items).toEqual([status]);
  expect(pages).toEqual([1]);
});
