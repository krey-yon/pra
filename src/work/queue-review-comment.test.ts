import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { queueReviewFromComment } from "./queue-review-comment.ts";

test("body /review with association MEMBER, empty logins, pullState open, and dedupeKey k returns review from a comment", () => {
  const item = queueReviewFromComment({
    body: "/review",
    association: "MEMBER",
    senderLogin: "",
    authorLogin: "",
    pullState: "open",
    dedupeKey: "k",
  });
  expect(item).toMatchObject({
    kind: "review",
    dedupeKey: "k",
    payload: { source: "comment" },
  });
});

test("association NONE with sender a and author b returns null", () => {
  expect(
    queueReviewFromComment({
      body: "/review",
      association: "NONE",
      senderLogin: "a",
      authorLogin: "b",
      pullState: "open",
      dedupeKey: "k",
    }),
  ).toBeNull();
});

test("body /help with association MEMBER and pullState open returns null", () => {
  expect(
    queueReviewFromComment({
      body: "/help",
      association: "MEMBER",
      senderLogin: "",
      authorLogin: "",
      pullState: "open",
      dedupeKey: "k",
    }),
  ).toBeNull();
});

test("body /review with association MEMBER and pullState closed throws closed pull request", () => {
  const error = errorFromQueue({
    body: "/review",
    association: "MEMBER",
    senderLogin: "",
    authorLogin: "",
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

function errorFromQueue(input: {
  body: string;
  association: string;
  senderLogin: string;
  authorLogin: string;
  pullState: string;
  dedupeKey: string;
}): unknown {
  try {
    queueReviewFromComment(input);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}
