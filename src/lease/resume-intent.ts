import {
  getPublishIntent,
  markPublishAccepted,
  markPublishUnknown,
  recordPublishIntent,
  type PublishIntent,
} from "./publish-intent.ts";

export type GithubSend = (body: string) => Promise<"ok" | "unknown">;

export async function publishWithIntent(input: {
  operationKey: string;
  workItemId: string;
  body: string;
  send: GithubSend;
}): Promise<{ intent: PublishIntent; sent: boolean }> {
  const existing = getPublishIntent(input.operationKey);
  if (existing?.status === "accepted") {
    return { intent: existing, sent: false };
  }
  const intent =
    existing ??
    recordPublishIntent({
      operationKey: input.operationKey,
      workItemId: input.workItemId,
      body: input.body,
    });
  if (intent.status === "unknown") {
    const result = await input.send(intent.body);
    if (result === "ok") {
      return { intent: markPublishAccepted(intent.operationKey), sent: false };
    }
    return { intent: markPublishUnknown(intent.operationKey), sent: false };
  }
  const result = await input.send(intent.body);
  if (result === "ok") {
    return { intent: markPublishAccepted(intent.operationKey), sent: true };
  }
  return { intent: markPublishUnknown(intent.operationKey), sent: true };
}
