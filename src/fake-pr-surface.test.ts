import { expect, test } from "vitest";
import { createFakePrSurface } from "./fake-pr-surface.ts";
import { createPrMutationSurface } from "./pr-mutation-surface.ts";
import { createPrReadSurface, type PullRequestSnapshot } from "./pr-read-surface.ts";

const snapshot: PullRequestSnapshot = {
  number: 4,
  title: "T",
  state: "open",
  headSha: "abc",
  baseRef: "main",
};

test("getPullRequest returns the snapshot fields", async () => {
  const fake = createFakePrSurface(snapshot);
  await expect(
    createPrReadSurface(fake.reader).getPullRequest("acme", "widgets", 4),
  ).resolves.toEqual(snapshot);
});

test("createReview records the body and returns id 1", async () => {
  const fake = createFakePrSurface(snapshot);
  await expect(
    createPrMutationSurface(fake.mutations).createReview({
      owner: "acme",
      repo: "widgets",
      pullNumber: 4,
      body: "looks good",
      event: "COMMENT",
    }),
  ).resolves.toEqual({ id: 1 });
  expect(fake.reviews[0]?.body).toBe("looks good");
});
