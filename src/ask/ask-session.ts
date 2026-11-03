import { askPrompt, fenceQuestion } from "./ask-fence.ts";

export type AskTool = "read" | "search";

export function askSessionTools(): readonly AskTool[] {
  return ["read", "search"];
}

export function runAskSession(question: string): string {
  const fenced = fenceQuestion(question);
  return `${askPrompt}\n\n${fenced}\n\nAnswer based on the checkout.`;
}

export function formatAskReply(answer: string): string {
  return answer.trim();
}
