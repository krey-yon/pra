import { expect, test } from "vitest";
import { AppError } from "../../errors/app-error.ts";
import { parseIssueCommentPayload } from "./parse-issue-comment.ts";

test("a payload whose issue.pull_request is an object yields isPullRequest true and maps the other fields", () => {
  const payload = parseIssueCommentPayload(Buffer.from(JSON.stringify(issueComment(true))));
  expect(payload).toEqual({
    action: "created",
    installationId: 11,
    repositoryFullName: "acme/widget",
    repositoryOwner: "acme",
    repositoryName: "widget",
    issueNumber: 42,
    commentId: 7,
    commentBody: "Looks good",
    commentUserLogin: "reviewer",
    senderLogin: "octocat",
    isPullRequest: true,
  });
});

test("a payload with no issue.pull_request yields isPullRequest false", () => {
  const payload = parseIssueCommentPayload(Buffer.from(JSON.stringify(issueComment(false))));
  expect(payload.isPullRequest).toBe(false);
});

test("a payload missing comment.body throws invalid_payload", () => {
  const error = errorFromParse(Buffer.from(JSON.stringify(payloadMissingCommentBody())));
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "invalid_payload",
    message: "invalid payload",
  });
});

function issueComment(includePullRequest: boolean): Record<string, unknown> {
  const issue: Record<string, unknown> = { number: 42 };
  if (includePullRequest) {
    issue.pull_request = { url: "https://example.test/pulls/42" };
  }
  return {
    action: "created",
    installation: { id: 11 },
    repository: {
      full_name: "acme/widget",
      owner: { login: "acme" },
      name: "widget",
    },
    issue,
    comment: {
      id: 7,
      body: "Looks good",
      user: { login: "reviewer" },
    },
    sender: { login: "octocat" },
  };
}

function payloadMissingCommentBody(): Record<string, unknown> {
  return {
    action: "created",
    installation: { id: 11 },
    repository: {
      full_name: "acme/widget",
      owner: { login: "acme" },
      name: "widget",
    },
    issue: { number: 42 },
    comment: {
      id: 7,
      user: { login: "reviewer" },
    },
    sender: { login: "octocat" },
  };
}

function errorFromParse(body: Buffer): unknown {
  try {
    parseIssueCommentPayload(body);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}
