import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { readWorkspaceFile } from "./workspace-file.ts";

test("a session can read a file from the checkout", () => {
  const root = mkdtempSync(join(tmpdir(), "pra-session-read-"));
  try {
    writeFileSync(join(root, "note.txt"), "from checkout\n");
    expect(readWorkspaceFile(root, "note.txt")).toBe("from checkout\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
