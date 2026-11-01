export function compactionPrompt(): string {
  return [
    "Summarize the transcript so far.",
    "Keep file paths, defect claims, and open questions.",
    "Drop repeated tool output.",
  ].join("\n");
}
