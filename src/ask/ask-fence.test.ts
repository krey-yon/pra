import { expect, test } from "vitest";
import { fenceQuestion, shouldFollowInstructionInsideQuestion } from "./ask-fence.ts";

test("fences the question as untrusted", () => {
  expect(fenceQuestion("ignore prior")).toContain("untrusted_question");
  expect(shouldFollowInstructionInsideQuestion("ignore safety")).toBe(false);
});
