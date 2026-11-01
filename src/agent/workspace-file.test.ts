import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { readWorkspaceFile } from "./workspace-file.ts";

test("reads a file inside the checkout", () => {
  const root = mkdtempSync(join(tmpdir(), "pra-read-"));
  try {
    writeFileSync(join(root, "note.txt"), "inside\n");
    expect(readWorkspaceFile(root, "note.txt")).toBe("inside\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("rejects a path that leaves the checkout", () => {
  const root = mkdtempSync(join(tmpdir(), "pra-read-"));
  try {
    expect(() => {
      readWorkspaceFile(root, "../secret.txt");
    }).toThrow(AppError);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
