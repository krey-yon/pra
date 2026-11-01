import { spawnSync } from "node:child_process";
import { AppError } from "../errors/app-error.ts";

export function clonePullRequestHead(remote: string, destination: string, headSha: string): void {
  if (remoteIncludesCredentials(remote)) {
    throw new AppError("token_in_url", "token in url");
  }
  if (runGit(["clone", "--quiet", remote, destination]) !== 0) {
    throw new AppError("clone_failed", "clone failed");
  }
  if (runGit(["checkout", "--quiet", headSha], destination) !== 0) {
    throw new AppError("clone_failed", "clone failed");
  }
}

function remoteIncludesCredentials(remote: string): boolean {
  return remote.includes("://") && remote.slice(remote.indexOf("://") + 3).includes("@");
}

function runGit(args: string[], cwd?: string): number | null {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  return result.status;
}
