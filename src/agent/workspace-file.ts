import { readFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { AppError } from "../errors/app-error.ts";

export function readWorkspaceFile(root: string, filePath: string): string {
  const full = resolve(root, filePath);
  const fromRoot = relative(resolve(root), full);
  if (fromRoot === "" || fromRoot.startsWith(`..${sep}`) || fromRoot === ".." || fromRoot.startsWith("/")) {
    throw new AppError("path_escape", "path escape");
  }
  return readFileSync(full, "utf8");
}
