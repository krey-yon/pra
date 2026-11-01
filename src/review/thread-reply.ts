export type ThreadReplyClass = "resolved" | "question" | "disagree" | "note";
export function classifyThreadReply(body: string): ThreadReplyClass {
  const text = body.toLowerCase();
  if (text.includes("resolved") || text.includes("fixed")) return "resolved";
  if (text.includes("?")) return "question";
  if (text.includes("disagree")) return "disagree";
  return "note";
}
