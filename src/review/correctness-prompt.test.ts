import { expect, test } from "vitest";
import { correctnessPrompt } from "./correctness-prompt.ts";
test("correctnessPrompt is stable", () => { expect(correctnessPrompt()).toBe(correctnessPrompt()); expect(correctnessPrompt().length).toBeGreaterThan(10); });
