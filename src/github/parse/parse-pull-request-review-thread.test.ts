import { expect, test } from "vitest";
import { parsePullRequestReviewThreadPayload } from "./parse-pull-request-review-thread.ts";

test("parses pull_request_review_thread resolved payload", () => {
  const body = Buffer.from(
    JSON.stringify({
      action: "resolved",
      installation: { id: 7 },
      repository: { full_name: "acme/repo", owner: { login: "acme" }, name: "repo" },
      pull_request: { number: 12 },
      thread: {
        id: "PRRT_kwDO123",
        is_resolved: true,
        path: "src/a.ts",
        line: 9,
        comments: {
          nodes: [{ databaseId: 555, body: "Finding text", author: { login: "strivon[bot]" } }],
        },
      },
      sender: { login: "alice" },
    }),
  );
  expect(parsePullRequestReviewThreadPayload(body)).toEqual({
    action: "resolved",
    installationId: 7,
    repositoryOwner: "acme",
    repositoryName: "repo",
    pullRequestNumber: 12,
    threadId: "PRRT_kwDO123",
    isResolved: true,
    commentId: 555,
    commentAuthorLogin: "strivon[bot]",
    actorLogin: "alice",
    path: "src/a.ts",
    line: 9,
  });
});

test("rejects malformed review thread payloads", () => {
  expect(() => parsePullRequestReviewThreadPayload(Buffer.from("not json"))).toThrow();
  const missing = Buffer.from(
    JSON.stringify({
      action: "resolved",
      installation: { id: 7 },
      repository: { owner: { login: "acme" }, name: "repo" },
      thread: { id: "PRRT_x" },
      sender: { login: "alice" },
    }),
  );
  expect(() => parsePullRequestReviewThreadPayload(missing)).toThrow();
});
