import { expect, test } from "vitest";
import { applyReviewCommand } from "./review-commands.ts";

test("starts, replaces, and cancels a review", () => {
  const started = applyReviewCommand("review", null, "r1");
  expect(started.status).toBe("queued");
  const replaced = applyReviewCommand("review_force", started, "r2");
  expect(replaced.status).toBe("replaced");
  const cancelled = applyReviewCommand("cancel", started, "r3");
  expect(cancelled.status).toBe("cancelled");
});
