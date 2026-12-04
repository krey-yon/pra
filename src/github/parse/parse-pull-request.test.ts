import { expect, test } from "vitest";
import { AppError } from "../../errors/app-error.ts";
import { parsePullRequestPayload } from "./parse-pull-request.ts";

test("a minimal pull request payload maps every field", () => {
  const payload = parsePullRequestPayload(Buffer.from(JSON.stringify(minimalPullRequest())));
  expect(payload).toEqual({
    action: "opened",
    installationId: 11,
    repositoryFullName: "acme/widget",
    repositoryOwner: "acme",
    repositoryName: "widget",
    pullRequestNumber: 42,
    pullRequestTitle: "Add parser",
    pullRequestState: "open",
    headSha: "headsha",
    headRef: "feature",
    baseSha: "basesha",
    baseRef: "main",
    senderLogin: "octocat",
  });
});

test("a payload missing pull_request.number throws invalid payload", () => {
  const error = errorFromParse(Buffer.from(JSON.stringify(payloadMissingPullRequestNumber())));
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "invalid_payload",
    message: "invalid payload",
  });
});

test("extracts optional draft, author, and label metadata when present", () => {
  const raw = minimalPullRequest();
  const pr = raw.pull_request as Record<string, unknown>;
  pr.draft = true;
  pr.user = { login: "dependabot[bot]", type: "Bot" };
  pr.labels = [{ name: "dependencies" }, { name: "skip-review" }, { name: "" }, null];

  const payload = parsePullRequestPayload(Buffer.from(JSON.stringify(raw)));
  expect(payload).toMatchObject({
    isDraft: true,
    authorLogin: "dependabot[bot]",
    authorType: "Bot",
    labels: ["dependencies", "skip-review"],
  });
});

function minimalPullRequest(): Record<string, unknown> {
  return {
    action: "opened",
    installation: { id: 11 },
    repository: {
      full_name: "acme/widget",
      owner: { login: "acme" },
      name: "widget",
    },
    pull_request: {
      number: 42,
      title: "Add parser",
      state: "open",
      head: { sha: "headsha", ref: "feature" },
      base: { sha: "basesha", ref: "main" },
    },
    sender: { login: "octocat" },
  };
}

function payloadMissingPullRequestNumber(): Record<string, unknown> {
  return {
    action: "opened",
    installation: { id: 11 },
    repository: {
      full_name: "acme/widget",
      owner: { login: "acme" },
      name: "widget",
    },
    pull_request: {
      title: "Add parser",
      state: "open",
      head: { sha: "headsha", ref: "feature" },
      base: { sha: "basesha", ref: "main" },
    },
    sender: { login: "octocat" },
  };
}

function errorFromParse(body: Buffer): unknown {
  try {
    parsePullRequestPayload(body);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}
