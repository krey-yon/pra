import { expect, test } from "vitest";
import { AppError } from "../../errors/app-error.ts";
import { parsePullRequestReviewCommentPayload } from "./parse-pull-request-review-comment.ts";

test("a minimal pull request review comment payload maps every field", () => {
  const payload = parsePullRequestReviewCommentPayload(
    Buffer.from(JSON.stringify(minimalPullRequestReviewComment())),
  );
  expect(payload).toEqual({
    action: "created",
    installationId: 11,
    repositoryFullName: "acme/widget",
    repositoryOwner: "acme",
    repositoryName: "widget",
    pullRequestNumber: 42,
    commentId: 7,
    commentBody: "Looks good",
    commentPath: "src/index.ts",
    commentUserLogin: "reviewer",
    senderLogin: "octocat",
  });
});

test("a payload missing comment.path throws invalid payload", () => {
  const error = errorFromParse(Buffer.from(JSON.stringify(payloadMissingCommentPath())));
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "invalid_payload",
    message: "invalid payload",
  });
});

function minimalPullRequestReviewComment(): Record<string, unknown> {
  return {
    action: "created",
    installation: { id: 11 },
    repository: {
      full_name: "acme/widget",
      owner: { login: "acme" },
      name: "widget",
    },
    pull_request: { number: 42 },
    comment: {
      id: 7,
      body: "Looks good",
      path: "src/index.ts",
      user: { login: "reviewer" },
    },
    sender: { login: "octocat" },
  };
}

function payloadMissingCommentPath(): Record<string, unknown> {
  return {
    action: "created",
    installation: { id: 11 },
    repository: {
      full_name: "acme/widget",
      owner: { login: "acme" },
      name: "widget",
    },
    pull_request: { number: 42 },
    comment: {
      id: 7,
      body: "Looks good",
      user: { login: "reviewer" },
    },
    sender: { login: "octocat" },
  };
}

function errorFromParse(body: Buffer): unknown {
  try {
    parsePullRequestReviewCommentPayload(body);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}
