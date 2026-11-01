import { expect, test } from "vitest";
import { sharedPromptPrefix } from "./shared-prompt.ts";

test("the shared prompt prefix is stable", () => {
  expect(sharedPromptPrefix()).toBe(sharedPromptPrefix());
  expect(sharedPromptPrefix()).toContain("one pull request");
});
