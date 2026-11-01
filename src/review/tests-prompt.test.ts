import { expect, test } from "vitest";
import { testsPrompt } from "./tests-prompt.ts";
test("testsPrompt is stable", () => { expect(testsPrompt()).toBe(testsPrompt()); expect(testsPrompt().length).toBeGreaterThan(10); });
