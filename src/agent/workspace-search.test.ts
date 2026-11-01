import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { searchWorkspaceFiles } from "./workspace-search.ts";

test("finds a workspace file with fff", async () => {
  const root = mkdtempSync(join(tmpdir(), "pra-fff-"));
  try {
    writeFileSync(join(root, "alpha.txt"), "alpha\n");
    const paths = await searchWorkspaceFiles(root, "alpha");
    expect(paths).toContain("alpha.txt");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
