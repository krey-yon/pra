import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { queueReviewFromOpenedPullRequest } from "./queue-review-opened.ts";

test("action opened with pullState open and dedupeKey k returns review from an opened pull request", () => {
  const item = queueReviewFromOpenedPullRequest({
    action: "opened",
    pullState: "open",
    dedupeKey: "k",
  });
  expect(item).toMatchObject({
    kind: "review",
    dedupeKey: "k",
    payload: { source: "opened" },
  });
});

test("action synchronize with pullState open returns null", () => {
  expect(
    queueReviewFromOpenedPullRequest({
      action: "synchronize",
      pullState: "open",
      dedupeKey: "k",
    }),
  ).toBeNull();
});

test("action opened with pullState closed throws closed pull request", () => {
  const error = errorFromQueue({
    action: "opened",
    pullState: "closed",
    dedupeKey: "k",
  });
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "closed_pull_request",
    message: "closed pull request",
  });
});

function errorFromQueue(input: { action: string; pullState: string; dedupeKey: string }): unknown {
  try {
    queueReviewFromOpenedPullRequest(input);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}
