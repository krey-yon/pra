import { paginateList } from "../auth/github-pages.ts";

export type PullRequestFile = { filename: string; status: string; sha: string };

export const pullRequestFilePageSize = 100;

export async function readPullRequestFiles(
  readPage: (page: number) => Promise<readonly PullRequestFile[]>,
): Promise<PullRequestFile[]> {
  return paginateList(readPage, pullRequestFilePageSize);
}
