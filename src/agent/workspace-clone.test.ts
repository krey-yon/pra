import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { clonePullRequestHead } from "./workspace-clone.ts";

test("clones a pull request head into a local directory", () => {
  const root = mkdtempSync(join(tmpdir(), "pra-origin-"));
  const checkout = mkdtempSync(join(tmpdir(), "pra-checkout-"));
  const destination = join(checkout, "repo");
  try {
    const sha = seedOrigin(root);
    clonePullRequestHead(root, destination, sha);
    const shown = execFileSync("git", ["rev-parse", "HEAD"], { cwd: destination, encoding: "utf8" }).trim();
    expect(shown).toBe(sha);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(checkout, { recursive: true, force: true });
  }
});

function seedOrigin(directory: string): string {
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: "pra",
    GIT_AUTHOR_EMAIL: "pra@localhost",
    GIT_COMMITTER_NAME: "pra",
    GIT_COMMITTER_EMAIL: "pra@localhost",
  };
  execFileSync("git", ["init", "--quiet"], { cwd: directory, env });
  writeFileSync(join(directory, "readme.txt"), "hello\n");
  execFileSync("git", ["add", "readme.txt"], { cwd: directory, env });
  execFileSync("git", ["commit", "--quiet", "-m", "seed"], { cwd: directory, env });
  return execFileSync("git", ["rev-parse", "HEAD"], { cwd: directory, encoding: "utf8" }).trim();
}
