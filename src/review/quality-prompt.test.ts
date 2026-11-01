import { expect, test } from "vitest";
import { qualityPrompt } from "./quality-prompt.ts";
test("qualityPrompt is stable", () => { expect(qualityPrompt()).toBe(qualityPrompt()); expect(qualityPrompt().length).toBeGreaterThan(10); });
