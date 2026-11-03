import { fenceGithubWrite } from "./write-fence.ts";
import { publishWithIntent } from "./resume-intent.ts";

export async function wireCommandPublish(input: {
  kind: "describe" | "ask" | "verify";
  workItemId: string;
  pullRequestKey: string;
  holderId: string;
  epoch: number;
  body: string;
  send: (body: string) => Promise<"ok" | "unknown">;
}): Promise<"published" | "stopped"> {
  const fenced = fenceGithubWrite({
    pullRequestKey: input.pullRequestKey,
    holderId: input.holderId,
    epoch: input.epoch,
    body: input.body,
  });
  if (fenced === null) {
    return "stopped";
  }
  await publishWithIntent({
    operationKey: `${input.kind}:${input.workItemId}`,
    workItemId: input.workItemId,
    body: input.body,
    send: input.send,
  });
  return "published";
}
