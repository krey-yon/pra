export type TranscriptMessage = {
  role: "system" | "user" | "assistant" | "tool";
  text: string;
};

export function compactTranscript(messages: readonly TranscriptMessage[], keep: number): TranscriptMessage[] {
  const system = messages.filter((message) => message.role === "system");
  const rest = messages.filter((message) => message.role !== "system");
  const kept = keep < 1 ? [] : rest.slice(-keep);
  return [...system, ...kept];
}
