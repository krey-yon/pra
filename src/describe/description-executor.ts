import { mergeManagedBlock } from "./merge-body.ts";
import { publishDescription } from "./publish-description.ts";
import { runDescriptionSession } from "./description-session.ts";
import { queueDescriptionOnOpen } from "./queue-description.ts";
import { publishWithIntent } from "../lease/resume-intent.ts";

export async function runDescriptionExecutor(input: {
  mode: "off" | "manual" | "auto";
  workItemId: string;
  existingBody: string;
  currentTitle: string;
  titleRewrite: boolean;
  diffSummary: string;
  send: (body: string) => Promise<"ok" | "unknown">;
}): Promise<{ status: "refused" | "published"; body: string; title: string }> {
  if (queueDescriptionOnOpen(input.mode) === "refuse" && input.mode === "off") {
    return { status: "refused", body: input.existingBody, title: input.currentTitle };
  }
  const session = runDescriptionSession(input.diffSummary);
  const body = mergeManagedBlock(input.existingBody, session.managedBody);
  const published = publishDescription({
    titleRewrite: input.titleRewrite,
    currentTitle: input.currentTitle,
    nextTitle: session.title,
    body,
  });
  await publishWithIntent({
    operationKey: `describe:${input.workItemId}`,
    workItemId: input.workItemId,
    body: published.body,
    send: input.send,
  });
  return { status: "published", body: published.body, title: published.title };
}
