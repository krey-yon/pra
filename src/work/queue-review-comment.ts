import { acceptOpenPullRequest } from "../github/surface/pull-request-state.ts";
import { mayRunSlashCommand } from "../commands/slash-permission.ts";
import { workKindForComment } from "./work-intake.ts";
import { createWorkItem, type WorkItem } from "./work-item.ts";

export function queueReviewFromComment(input: {
  body: string;
  association: string;
  senderLogin: string;
  authorLogin: string;
  pullState: string;
  dedupeKey: string;
}): WorkItem | null {
  if (workKindForComment(input.body) !== "review") {
    return null;
  }
  if (
    !mayRunSlashCommand({
      association: input.association,
      senderLogin: input.senderLogin,
      authorLogin: input.authorLogin,
    })
  ) {
    return null;
  }
  acceptOpenPullRequest(input.pullState);
  return createWorkItem({
    kind: "review",
    dedupeKey: input.dedupeKey,
    payload: { source: "comment" },
  });
}
