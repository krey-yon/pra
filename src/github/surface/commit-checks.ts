import { paginateList } from "../auth/github-pages.ts";

export type CheckRunSummary = {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
};

export type CommitStatusSummary = { context: string; state: string };

export const checkPageSize = 100;

export async function readCheckRuns(
  readPage: (page: number) => Promise<readonly CheckRunSummary[]>,
): Promise<CheckRunSummary[]> {
  return paginateList(readPage, checkPageSize);
}

export async function readCommitStatuses(
  readPage: (page: number) => Promise<readonly CommitStatusSummary[]>,
): Promise<CommitStatusSummary[]> {
  return paginateList(readPage, checkPageSize);
}
