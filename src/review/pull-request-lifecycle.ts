export type PullRequestLifecycle = "opened" | "synchronize" | "closed";
export function recordPullRequestLifecycle(action: string): PullRequestLifecycle | null {
  if (action === "opened" || action === "synchronize" || action === "closed") return action;
  return null;
}
