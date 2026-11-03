export type AskMode = "off" | "manual";

export function parseAsk(text: string, botLogin: string): string | null {
  const ask = text.match(/^\/ask\s+([\s\S]+)/m);
  if (ask?.[1] !== undefined) {
    return ask[1].trim();
  }
  const mention = text.match(new RegExp(`@${botLogin}\\s+([\\s\\S]+)`, "m"));
  if (mention?.[1] !== undefined) {
    return mention[1].trim();
  }
  return null;
}

export function queueAskFromComment(mode: AskMode, question: string | null): "queue" | "refuse" {
  if (mode === "off" || question === null || question.length === 0) {
    return "refuse";
  }
  return "queue";
}
