import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { reactionTarget } from "./comment-ack.ts";

test("comment id 15 returns eyes on that comment", () => {
  expect(reactionTarget(15)).toEqual({ commentId: 15, content: "eyes" });
});

test("comment id 0 throws invalid comment", () => {
  const error = errorFromReaction(0);
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "invalid_comment",
    message: "invalid comment",
  });
});

function errorFromReaction(commentId: number): unknown {
  try {
    reactionTarget(commentId);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}
