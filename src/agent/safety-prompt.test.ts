import { expect, test } from "vitest";
import { toolSafetyPrompt } from "./safety-prompt.ts";

test("the tool and safety block names the read rule", () => {
  expect(toolSafetyPrompt()).toContain("Read a file before you cite it.");
});
