import { expect, test } from "vitest";
import { postProgressComment, transferProgressComment } from "./progress-comment.ts";

test("posts and transfers the progress comment", () => {
  const posted = postProgressComment("reviewing", "c1");
  const transferred = transferProgressComment(posted, "review-2");
  expect(transferred.id).toBe("c1");
  expect(transferred.body).toContain("review-2");
});
