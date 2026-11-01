import { spawnSync } from "node:child_process";
import { AppError } from "../errors/app-error.ts";

export function gitGrep(root: string, query: string): string {
  const result = spawnSync("git", ["grep", "-n", "-F", "--", query], { cwd: root, encoding: "utf8" });
  if (result.status === 1) {
    return "";
  }
  if (result.status !== 0) {
    throw new AppError("search_failed", "search failed");
  }
  return result.stdout;
}

export async function searchWorkspace(root: string, query: string, fff: () => Promise<string[]>): Promise<string> {
  try {
    const paths = await fff();
    return paths.join("\n");
  } catch {
    return gitGrep(root, query);
  }
}
