import { expect, test } from "vitest";
import { securityPrompt } from "./security-prompt.ts";
test("securityPrompt is stable", () => { expect(securityPrompt()).toBe(securityPrompt()); expect(securityPrompt().length).toBeGreaterThan(10); });
