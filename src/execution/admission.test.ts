import { expect, test } from "vitest";
import { loadConfig } from "../config/config.ts";
import { extractReviewThreadUpdate, planRuns } from "./admission.ts";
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
    { commentBody: "/unknown" },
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

test("supports /improve, /remember, /forget, and pull_request_review_comment replies", () => {
  const baseIssueComment = {
    ...common,
    issueNumber: 5,
    commentId: 10,
    action: "created",
    isPullRequest: true,
    commentUserLogin: "maintainer",
    senderLogin: "maintainer",
  };

  expect(
    planRuns(
      "github.com",
      { kind: "issue_comment", payload: { ...baseIssueComment, commentBody: "/improve" } },
      policy,
    )[0],
  ).toMatchObject({
    command: "review",
    reviewMode: "improve",
    dedupeKey: "comment:10:review",
  });

  expect(
    planRuns(
      "github.com",
      {
        kind: "issue_comment",
        payload: { ...baseIssueComment, commentBody: "/remember Always enforce org_id filter" },
      },
      policy,
    )[0],
  ).toMatchObject({
    command: "ask",
    question: "/remember Always enforce org_id filter",
  });

  expect(
    planRuns(
      "github.com",
      {
        kind: "pull_request_review_comment",
        payload: {
          ...common,
          pullRequestNumber: 5,
          commentId: 22,
          inReplyToId: 19,
          commentLine: 44,
          action: "created",
          commentPath: "src/auth.ts",
          commentUserLogin: "maintainer",
          senderLogin: "maintainer",
          commentBody: "Why did you flag this?",
        },
      },
      policy,
    )[0],
  ).toMatchObject({
    command: "ask",
    replyToCommentId: 19,
    commentPath: "src/auth.ts",
    commentLine: 44,
    question: "Why did you flag this?",
    dedupeKey: "review_comment:22:reply",
  });

  // Top-level review comment without slash command does not trigger auto-reply.
  expect(
    planRuns(
      "github.com",
      {
        kind: "pull_request_review_comment",
        payload: {
          ...common,
          pullRequestNumber: 5,
          commentId: 23,
          action: "created",
          commentPath: "src/auth.ts",
          commentUserLogin: "maintainer",
          senderLogin: "maintainer",
          commentBody: "Looks clean to me!",
        },
      },
      policy,
    ),
  ).toEqual([]);

  expect(
    planRuns(
      "github.com",
      {
        kind: "issue_comment",
        payload: { ...baseIssueComment, commentId: 24, commentBody: "/cancel" },
      },
      policy,
    )[0],
  ).toMatchObject({
    command: "ask",
    reviewMode: "cancel",
    question: "/cancel",
    dedupeKey: "comment:24:cancel",
  });

  expect(
    planRuns(
      "github.com",
      {
        kind: "issue_comment",
        payload: { ...baseIssueComment, commentId: 25, commentBody: "/review full" },
      },
      policy,
    )[0],
  ).toMatchObject({
    command: "review",
    reviewMode: "full",
    dedupeKey: "comment:25:review",
  });

  expect(
    planRuns(
      "github.com",
      {
        kind: "issue_comment",
        payload: { ...baseIssueComment, commentId: 26, commentBody: "/diagram auth flow" },
      },
      policy,
    )[0],
  ).toMatchObject({
    command: "diagram",
    question: "auth flow",
    dedupeKey: "comment:26:diagram",
  });

  expect(
    planRuns(
      "github.com",
      {
        kind: "signed_trigger",
        payload: {
          ...common,
          prNumber: 9,
          headSha: "deadbeef",
          action: "improve",
          nonce: "n123",
        },
      },
      policy,
    )[0],
  ).toMatchObject({
    command: "review",
    reviewMode: "improve",
    requestedHead: "deadbeef",
    actor: null,
    dedupeKey: "trigger:n123:improve",
  });
});

test("extractReviewThreadUpdate normalizes review-thread webhook state changes", () => {
  const update = extractReviewThreadUpdate("github.com", {
    kind: "pull_request_review_thread",
    payload: {
      action: "resolved",
      installationId: 11,
      repositoryOwner: "acme",
      repositoryName: "repo",
      pullRequestNumber: 5,
      threadId: "PRRT_1",
      commentId: 88,
      commentAuthorLogin: "strivon[bot]",
      actorLogin: "alice",
    },
  });
  expect(update).toEqual({
    action: "resolved",
    sourceHost: "github.com",
    installationId: 11,
    owner: "acme",
    repository: "repo",
    prNumber: 5,
    threadNodeId: "PRRT_1",
    commentId: "88",
    actorLogin: "alice",
    isBotActor: false,
  });
  expect(extractReviewThreadUpdate("github.com", { kind: "pull_request" })).toBeNull();
});

test("skips draft and bot pull requests at webhook admission while keeping manual slash commands active", () => {
  const basePr = {
    ...common,
    pullRequestNumber: 12,
    pullRequestState: "open",
    action: "opened",
    headSha: "sha-draft",
  };

  expect(
    planRuns(
      "github.com",
      { kind: "pull_request", payload: { ...basePr, isDraft: true } },
      policy,
    ),
  ).toEqual([]);

  expect(
    planRuns(
      "github.com",
      { kind: "pull_request", payload: { ...basePr, authorType: "Bot", authorLogin: "custom-ci" } },
      policy,
    ),
  ).toEqual([]);

  expect(
    planRuns(
      "github.com",
      { kind: "pull_request", payload: { ...basePr, authorLogin: "dependabot[bot]" } },
      policy,
    ),
  ).toEqual([]);

  expect(
    planRuns(
      "github.com",
      {
        kind: "pull_request",
        payload: { ...basePr, isDraft: false, authorType: "User", authorLogin: "octocat" },
      },
      policy,
    ),
  ).toHaveLength(1);

  expect(
    planRuns(
      "github.com",
      {
        kind: "issue_comment",
        payload: {
          ...common,
          issueNumber: 12,
          commentId: 77,
          action: "created",
          isPullRequest: true,
          commentUserLogin: "maintainer",
          senderLogin: "maintainer",
          commentBody: "/review",
        },
      },
      policy,
    ),
  ).toHaveLength(1);
});

test("admits ready_for_review for non-draft PRs and triggers auto describe when enabled", () => {
  const readyPayload = {
    ...common,
    pullRequestNumber: 15,
    pullRequestState: "open",
    action: "ready_for_review",
    headSha: "sha-ready",
    isDraft: false,
    authorType: "User",
    authorLogin: "octocat",
  };

  expect(
    planRuns("github.com", { kind: "pull_request", payload: readyPayload }, policy),
  ).toMatchObject([
    {
      command: "review",
      dedupeKey: "auto:review:sha-ready",
      actor: null,
    },
  ]);

  expect(
    planRuns(
      "github.com",
      { kind: "pull_request", payload: readyPayload },
      { ...policy, featureDescribe: "auto" },
    ).map((r) => r.command),
  ).toEqual(["review", "describe"]);

  expect(
    planRuns(
      "github.com",
      { kind: "pull_request", payload: { ...readyPayload, isDraft: true } },
      policy,
    ),
  ).toEqual([]);
});
