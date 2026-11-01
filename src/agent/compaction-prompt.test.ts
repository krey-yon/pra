import { expect, test } from "vitest";
import { compactionPrompt } from "./compaction-prompt.ts";

test("the compaction prompt keeps defect claims", () => {
  expect(compactionPrompt()).toContain("defect claims");
});
