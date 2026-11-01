import { AppError } from "../../errors/app-error.ts";

export function acceptOpenPullRequest(state: string): void {
  if (state === "open") {
    return;
  }
  throw new AppError("closed_pull_request", "closed pull request");
}
