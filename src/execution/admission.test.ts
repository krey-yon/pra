import { expect, test } from "vitest";
import { loadConfig } from "../config/config.ts";
import { planRuns } from "./admission.ts";
const policy = loadConfig({
  DATABASE_URL: "postgres://fixture@localhost/fixture",
  WEBHOOK_SECRET: "fixture",
  FEATURE_DESCRIBE: "off",
});
const common = { installationId: 1, repositoryOwner: "owner", repositoryName: "repo" };
test("automatic duplicate identity is scoped to head and command; manual mode suppresses auto", () => {
  const dispatch = {
    kind: "pull_request",
    payload: {
      ...common,
      pullRequestNumber: 2,
      pullRequestState: "open",
      action: "opened",
      headSha: "head",
    },
  };
  expect(planRuns("github.com", dispatch, policy)[0]).toMatchObject({
    command: "review",
    dedupeKey: "auto:review:head",
    actor: null,
  });
  expect(planRuns("github.com", dispatch, { ...policy, featureReview: "manual" })).toEqual([]);
  expect(
    planRuns(
      "github.com",
      { ...dispatch, payload: { ...dispatch.payload, action: "synchronize" } },
      policy,
    ),
  ).toEqual([]);
});
test("slash commands require PR comments, a matching actor and a complete command", () => {
  const payload = {
    ...common,
    issueNumber: 2,
    commentId: 3,
    action: "created",
    isPullRequest: true,
    commentUserLogin: "user",
    senderLogin: "user",
    commentBody: "/ask Why is this changed?",
  };
  expect(planRuns("github.com", { kind: "issue_comment", payload }, policy)[0]).toMatchObject({
    command: "ask",
    actor: "user",
    question: "Why is this changed?",
    dedupeKey: "comment:3:ask",
  });
  for (const change of [
    { senderLogin: "another" },
    { isPullRequest: false },
    { action: "edited" },
    { commentBody: "/ask" },
    { commentBody: "Some text /review" },
    { commentBody: "/cancel" },
  ]) {
    expect(
      planRuns("github.com", { kind: "issue_comment", payload: { ...payload, ...change } }, policy),
    ).toEqual([]);
  }
});
test("malformed persisted dispatches and unsafe repository names never become commands", () => {
  expect(planRuns("github.com", null, policy)).toEqual([]);
  expect(
    planRuns(
      "github.com",
      {
        kind: "pull_request",
        payload: { ...common, repositoryName: "../escape", pullRequestNumber: 2 },
      },
      policy,
    ),
  ).toEqual([]);
});
