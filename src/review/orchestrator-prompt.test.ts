import { expect, test } from "vitest";
import { orchestratorPrompt } from "./orchestrator-prompt.ts";
test("orchestratorPrompt is stable", () => { expect(orchestratorPrompt()).toBe(orchestratorPrompt()); expect(orchestratorPrompt().length).toBeGreaterThan(10); });
