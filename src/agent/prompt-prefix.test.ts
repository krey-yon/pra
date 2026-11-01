import { expect, test } from "vitest";
import type { TranscriptMessage } from "./compact-transcript.ts";
import { stablePromptPrefix } from "./prompt-prefix.ts";

test("the prefix ignores turns that come after the system prompt", () => {
  const messages: TranscriptMessage[] = [
    { role: "system", text: "rules" },
    { role: "user", text: "one" },
    { role: "user", text: "two" },
  ];
  expect(stablePromptPrefix(messages)).toBe("rules");
  expect(stablePromptPrefix(messages)).toBe(stablePromptPrefix(messages.slice(0, 1)));
});
