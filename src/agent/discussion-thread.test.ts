import { expect, test } from "vitest";
import { discussionContext } from "./discussion-thread.ts";

test("builds the discussion thread as session context", () => {
  expect(
    discussionContext([
      { author: "reviewer", body: "why this change?" },
      { author: "pra", body: "it fixes the race" },
    ]),
  ).toBe("reviewer: why this change?\npra: it fixes the race");
});
