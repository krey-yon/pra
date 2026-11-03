import { acceptAskComment } from "./ask-quota.ts";
import { storeAskPublish } from "./ask-store.ts";
import { formatAskReply, runAskSession } from "./ask-session.ts";
import { queueAskFromComment } from "./queue-ask.ts";
import { publishWithIntent } from "../lease/resume-intent.ts";

export async function runAskExecutor(input: {
  mode: "off" | "manual";
  commentId: string;
  workItemId: string;
  question: string;
  send: (body: string) => Promise<"ok" | "unknown">;
}): Promise<{ status: "refused" | "published"; reply: string }> {
  if (queueAskFromComment(input.mode, input.question) === "refuse") {
    return { status: "refused", reply: "" };
  }
  if (acceptAskComment(input.commentId) === "refused") {
    return { status: "refused", reply: "Ask quota spent." };
  }
  const reply = formatAskReply(runAskSession(input.question));
  await publishWithIntent({
    operationKey: `ask:${input.commentId}`,
    workItemId: input.workItemId,
    body: reply,
    send: input.send,
  });
  storeAskPublish({ commentId: input.commentId, replyBody: reply });
  return { status: "published", reply };
}
