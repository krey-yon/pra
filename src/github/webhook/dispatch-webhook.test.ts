import { createHmac } from "node:crypto";
import { expect, test } from "vitest";
import { dispatchWebhook } from "./dispatch-webhook.ts";

const secret = "top-secret";

test("the dispatcher ignores an unsigned request", () => {
  const result = dispatchWebhook({
    event: "pull_request",
    signatureHeader: undefined,
    rawBody: Buffer.from("{"),
    secret: "s",
  });
  expect(result).toEqual({ kind: "unmatched" });
});

test("a wrong signature and a non-JSON body returns unmatched", () => {
  const rawBody = Buffer.from("not-json");
  const result = dispatchWebhook({
    event: "pull_request",
    signatureHeader: "sha256=00",
    rawBody,
    secret,
  });
  expect(result).toEqual({ kind: "unmatched" });
});

test("a matching signature and event pull_request returns the pull request number", () => {
  const rawBody = Buffer.from(JSON.stringify(minimalPullRequest()));
  const result = dispatchWebhook({
    event: "pull_request",
    signatureHeader: signedHeader(rawBody),
    rawBody,
    secret,
  });
  expect(result).toMatchObject({
    kind: "pull_request",
    payload: { pullRequestNumber: 42 },
  });
});

test("a matching signature and event ping returns ignored", () => {
  const rawBody = Buffer.from("{}");
  const result = dispatchWebhook({
    event: "ping",
    signatureHeader: signedHeader(rawBody),
    rawBody,
    secret,
  });
  expect(result).toEqual({ kind: "ignored", event: "ping" });
});

function signedHeader(rawBody: Buffer): string {
  return `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
}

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

test("pull_request_review_thread webhook dispatches parsed thread payload", () => {
  const rawBody = Buffer.from(
    JSON.stringify({
      action: "resolved",
      installation: { id: 11 },
      repository: { owner: { login: "acme" }, name: "widget" },
      pull_request: { number: 42 },
      thread: {
        id: "PRRT_42",
        is_resolved: true,
        path: "src/a.ts",
        line: 3,
        comments: {
          nodes: [{ databaseId: 9, body: "Finding", author: { login: "strivon[bot]" } }],
        },
      },
      sender: { login: "alice" },
    }),
  );
  const result = dispatchWebhook({
    event: "pull_request_review_thread",
    signatureHeader: signedHeader(rawBody),
    rawBody,
    secret,
  });
  expect(result).toMatchObject({
    kind: "pull_request_review_thread",
    payload: { threadId: "PRRT_42", commentId: 9, actorLogin: "alice" },
  });
});
