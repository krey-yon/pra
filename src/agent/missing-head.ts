import { spawnSync } from "node:child_process";
import { AppError } from "../errors/app-error.ts";
import { clonePullRequestHead } from "./workspace-clone.ts";

export function cloneExistingHead(remote: string, destination: string, headSha: string): void {
  const found = spawnSync("git", ["cat-file", "-e", `${headSha}^{commit}`], { cwd: remote, encoding: "utf8" });
  if (found.status !== 0) {
    throw new AppError("missing_head", "missing head");
  }
  clonePullRequestHead(remote, destination, headSha);
}
