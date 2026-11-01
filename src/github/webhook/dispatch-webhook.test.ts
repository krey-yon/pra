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
