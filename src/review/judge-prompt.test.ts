import { expect, test } from "vitest";
import { judgePrompt } from "./judge-prompt.ts";
test("judgePrompt is stable", () => { expect(judgePrompt()).toBe(judgePrompt()); expect(judgePrompt().length).toBeGreaterThan(10); });
