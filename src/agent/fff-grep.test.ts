import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { searchWorkspace } from "./workspace-search-fallback.ts";

test("fff failure uses git grep", async () => {
  const root = mkdtempSync(join(tmpdir(), "pra-fff-fail-"));
  try {
    execFileSync("git", ["init", "--quiet"], { cwd: root });
    writeFileSync(join(root, "note.txt"), "token word\n");
    execFileSync("git", ["add", "note.txt"], { cwd: root });
    const text = await searchWorkspace(root, "token", () => Promise.reject(new Error("fff")));
    expect(text).toContain("note.txt");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
