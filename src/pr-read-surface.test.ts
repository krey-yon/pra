import { expect, test } from "vitest";
import { createPrReadSurface, type PullRequestReader } from "./pr-read-surface.ts";

test("getPullRequest maps the reader payload and records pull_number", async () => {
  const recorded: Array<{ owner: string; repo: string; pull_number: number }> = [];
  const reader: PullRequestReader = {
    getPullRequest: (input) => {
      recorded.push(input);
      return Promise.resolve({
        data: {
          number: 4,
          title: "T",
          state: "open",
          head: { sha: "abc" },
          base: { ref: "main" },
        },
      });
    },
  };
  const surface = createPrReadSurface(reader);
  await expect(surface.getPullRequest("acme", "widgets", 4)).resolves.toEqual({
    number: 4,
    title: "T",
    state: "open",
    headSha: "abc",
    baseRef: "main",
  });
  expect(recorded[0]?.pull_number).toBe(4);
});
