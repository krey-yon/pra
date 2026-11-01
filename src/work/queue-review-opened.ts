import { acceptOpenPullRequest } from "../github/surface/pull-request-state.ts";
import { createWorkItem, type WorkItem } from "./work-item.ts";

export function queueReviewFromOpenedPullRequest(input: {
  action: string;
  pullState: string;
  dedupeKey: string;
}): WorkItem | null {
  if (input.action !== "opened") {
    return null;
  }
  acceptOpenPullRequest(input.pullState);
  return createWorkItem({
    kind: "review",
    dedupeKey: input.dedupeKey,
    payload: { source: "opened" },
  });
}
