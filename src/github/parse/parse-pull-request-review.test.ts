import { expect, test } from "vitest";
import { AppError } from "../../errors/app-error.ts";
import { parsePullRequestReviewPayload } from "./parse-pull-request-review.ts";

test("a minimal pull request review payload maps every field", () => {
  const payload = parsePullRequestReviewPayload(
    Buffer.from(JSON.stringify(minimalPullRequestReview())),
  );
  expect(payload).toEqual({
    action: "submitted",
    installationId: 11,
    repositoryFullName: "acme/widget",
    repositoryOwner: "acme",
    repositoryName: "widget",
    pullRequestNumber: 42,
    reviewId: 99,
    reviewState: "approved",
    reviewBody: "Looks good",
    reviewUserLogin: "reviewer",
    senderLogin: "octocat",
  });
});

test("a payload missing review.id throws invalid payload", () => {
  const error = errorFromParse(Buffer.from(JSON.stringify(payloadMissingReviewId())));
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "invalid_payload",
    message: "invalid payload",
  });
});

function minimalPullRequestReview(): Record<string, unknown> {
  return {
    action: "submitted",
    installation: { id: 11 },
    repository: {
      full_name: "acme/widget",
      owner: { login: "acme" },
      name: "widget",
    },
    pull_request: { number: 42 },
    review: {
      id: 99,
      state: "approved",
      body: "Looks good",
      user: { login: "reviewer" },
    },
    sender: { login: "octocat" },
  };
}

function payloadMissingReviewId(): Record<string, unknown> {
  return {
    action: "submitted",
    installation: { id: 11 },
    repository: {
      full_name: "acme/widget",
      owner: { login: "acme" },
      name: "widget",
    },
    pull_request: { number: 42 },
    review: {
      state: "approved",
      body: "Looks good",
      user: { login: "reviewer" },
    },
    sender: { login: "octocat" },
  };
}

function errorFromParse(body: Buffer): unknown {
  try {
    parsePullRequestReviewPayload(body);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}
