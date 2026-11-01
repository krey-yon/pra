import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { cloneExistingHead } from "./missing-head.ts";

test("refuses to check out a missing head", () => {
  const root = mkdtempSync(join(tmpdir(), "pra-missing-head-"));
  try {
    const env = {
      ...process.env,
      GIT_AUTHOR_NAME: "pra",
      GIT_AUTHOR_EMAIL: "pra@localhost",
      GIT_COMMITTER_NAME: "pra",
      GIT_COMMITTER_EMAIL: "pra@localhost",
    };
    execFileSync("git", ["init", "--quiet"], { cwd: root, env });
    writeFileSync(join(root, "note.txt"), "note\n");
    execFileSync("git", ["add", "note.txt"], { cwd: root, env });
    execFileSync("git", ["commit", "--quiet", "-m", "seed"], { cwd: root, env });
    expect(() => {
      cloneExistingHead(root, join(root, "out"), "a".repeat(40));
    }).toThrow(AppError);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
