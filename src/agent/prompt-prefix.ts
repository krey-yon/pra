import type { TranscriptMessage } from "./compact-transcript.ts";

export function stablePromptPrefix(messages: readonly TranscriptMessage[]): string {
  return messages
    .filter((message) => message.role === "system")
    .map((message) => message.text)
    .join("\n");
}
