import { AppError } from "../errors/app-error.ts";

export type ReactionTarget = { commentId: number; content: "eyes" };

export function reactionTarget(commentId: number): ReactionTarget {
  if (!Number.isInteger(commentId) || commentId < 1) {
    throw new AppError("invalid_comment", "invalid comment");
  }
  return { commentId, content: "eyes" };
}
