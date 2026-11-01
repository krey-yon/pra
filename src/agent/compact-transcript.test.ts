import { expect, test } from "vitest";
import { compactTranscript, type TranscriptMessage } from "./compact-transcript.ts";

test("keeps the system prompt and the newest turns", () => {
  const messages: TranscriptMessage[] = [
    { role: "system", text: "rules" },
    { role: "user", text: "old" },
    { role: "assistant", text: "old answer" },
    { role: "user", text: "new" },
  ];
  expect(compactTranscript(messages, 1)).toEqual([
    { role: "system", text: "rules" },
    { role: "user", text: "new" },
  ]);
});
