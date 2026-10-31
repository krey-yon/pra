import { expect, test } from "vitest";
import {
  createPrMutationSurface,
  type PrMutationClient,
  type ReviewEvent,
} from "./pr-mutation-surface.ts";

test("createReview and createIssueComment map request fields and return ids", async () => {
  const reviews: Array<{
    owner: string;
    repo: string;
    pull_number: number;
    body: string;
    event: ReviewEvent;
  }> = [];
  const comments: Array<{
    owner: string;
    repo: string;
    issue_number: number;
    body: string;
  }> = [];
  const client: PrMutationClient = {
    createReview: (input) => {
      reviews.push(input);
      return Promise.resolve({ data: { id: 9 } });
    },
    createIssueComment: (input) => {
      comments.push(input);
      return Promise.resolve({ data: { id: 10 } });
    },
  };
  const surface = createPrMutationSurface(client);
  await expect(
    surface.createReview({
      owner: "acme",
      repo: "widgets",
      pullNumber: 4,
      body: "looks good",
      event: "APPROVE",
    }),
  ).resolves.toEqual({ id: 9 });
  await expect(
    surface.createIssueComment({
      owner: "acme",
      repo: "widgets",
      issueNumber: 4,
      body: "note",
    }),
  ).resolves.toEqual({ id: 10 });
  expect(reviews).toEqual([
    {
      owner: "acme",
      repo: "widgets",
      pull_number: 4,
      body: "looks good",
      event: "APPROVE",
    },
  ]);
  expect(comments).toEqual([
    {
      owner: "acme",
      repo: "widgets",
      issue_number: 4,
      body: "note",
    },
  ]);
});
