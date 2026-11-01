import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { searchWorkspace } from "./workspace-search-fallback.ts";

test("uses git grep when fff fails", async () => {
  const root = mkdtempSync(join(tmpdir(), "pra-grep-"));
  try {
    execFileSync("git", ["init", "--quiet"], { cwd: root });
    writeFileSync(join(root, "note.txt"), "needle\n");
    execFileSync("git", ["add", "note.txt"], { cwd: root });
    const text = await searchWorkspace(root, "needle", () => Promise.reject(new Error("fff down")));
    expect(text).toContain("note.txt");
    expect(text).toContain("needle");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
