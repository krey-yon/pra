import { expect, test } from "vitest";
import { readPullRequestFiles, type PullRequestFile } from "./pr-files.ts";

test("readPullRequestFiles returns the file from page 1 and stops before page 2", async () => {
  const file: PullRequestFile = {
    filename: "src/app.ts",
    status: "modified",
    sha: "abc",
  };
  const pages: number[] = [];
  const items = await readPullRequestFiles(async (page) => {
    pages.push(page);
    if (page === 1) {
      return [file];
    }
    return [];
  });
  expect(items).toEqual([file]);
  expect(pages).toEqual([1]);
});
