import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { loadConfig } from "./config.ts";
import { maxHostSecretBytes, resolveHostSecret } from "./host-secret.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function fixture(): { root: string; path: string } {
  const root = mkdtempSync(join(tmpdir(), "pra-secret-test-"));
  roots.push(root);
  const path = join(root, "webhook");
  return { root, path };
}
function fileEnvironment(root: string, path: string): NodeJS.ProcessEnv {
  return { SECRET_FILE_ROOT: root, WEBHOOK_SECRET_FILE: path };
}

test("reads a mounted regular secret and removes one final newline only", () => {
  const { root, path } = fixture();
  writeFileSync(path, "  private-secret  \r\n", { mode: 0o600 });
  expect(resolveHostSecret(fileEnvironment(root, path), "WEBHOOK_SECRET", true)).toBe(
    "  private-secret  ",
  );
});

test("loadConfig resolves DATABASE_URL_FILE and WEBHOOK_SECRET_FILE", () => {
  const { root, path } = fixture();
  writeFileSync(path, "test-only-webhook\n");
  const db = join(root, "db");
  writeFileSync(db, "postgres://fixture:fixture@localhost/fixture\n");
  const config = loadConfig({
    SECRET_FILE_ROOT: root,
    DATABASE_URL_FILE: db,
    WEBHOOK_SECRET_FILE: path,
  });
  expect(config.webhookSecret).toBe("test-only-webhook");
  expect(config.databaseUrl).toBe("postgres://fixture:fixture@localhost/fixture");
});

test("inline and file sources conflict; neither silently wins", () => {
  const { root, path } = fixture();
  writeFileSync(path, "file-value");
  expect(() =>
    resolveHostSecret(
      { ...fileEnvironment(root, path), WEBHOOK_SECRET: "inline-value" },
      "WEBHOOK_SECRET",
      true,
    ),
  ).toThrow(AppError);
});

test.each([undefined, "", " \n", "secret\0value", "x".repeat(maxHostSecretBytes + 1)])(
  "rejects missing, blank, NUL and oversized inline secrets",
  (value) =>
    expect(() => resolveHostSecret({ WEBHOOK_SECRET: value }, "WEBHOOK_SECRET", true)).toThrow(
      "WEBHOOK_SECRET",
    ),
);

test("optional absent secret remains undefined, but explicitly empty secret is invalid", () => {
  expect(resolveHostSecret({}, "WEBHOOK_SECRET", false)).toBeUndefined();
  expect(() => resolveHostSecret({ WEBHOOK_SECRET: "" }, "WEBHOOK_SECRET", false)).toThrow(
    AppError,
  );
});

test("rejects final symlinks even when their target is inside the secret root", () => {
  const { root, path } = fixture();
  writeFileSync(path, "private-secret");
  const link = join(root, "linked");
  symlinkSync(path, link);
  expect(() => resolveHostSecret(fileEnvironment(root, link), "WEBHOOK_SECRET", true)).toThrow(
    AppError,
  );
});

test("rejects paths outside the configured host secret root", () => {
  const { root, path } = fixture();
  const other = fixture();
  writeFileSync(other.path, "private-outside");
  expect(() =>
    resolveHostSecret(fileEnvironment(root, other.path), "WEBHOOK_SECRET", true),
  ).toThrow(AppError);
  expect(() =>
    resolveHostSecret(fileEnvironment(root, join(root, "..", "outside")), "WEBHOOK_SECRET", true),
  ).toThrow(AppError);
  expect(() =>
    resolveHostSecret(fileEnvironment(root, "relative-file"), "WEBHOOK_SECRET", true),
  ).toThrow(AppError);
  mkdirSync(path);
  expect(() => resolveHostSecret(fileEnvironment(root, path), "WEBHOOK_SECRET", true)).toThrow(
    AppError,
  );
});

test("rejects an escaping symlinked parent directory", () => {
  const { root } = fixture();
  const other = fixture();
  writeFileSync(other.path, "private-outside");
  symlinkSync(other.root, join(root, "escape"));
  expect(() =>
    resolveHostSecret(
      fileEnvironment(root, join(root, "escape", "webhook")),
      "WEBHOOK_SECRET",
      true,
    ),
  ).toThrow(AppError);
});

test.each([
  Buffer.alloc(maxHostSecretBytes + 1, 97),
  Buffer.from([0xff]),
  Buffer.from("\n"),
  Buffer.from("value\0bad"),
])("rejects unsafe or invalid file contents", (bytes) => {
  const { root, path } = fixture();
  writeFileSync(path, bytes);
  expect(() => resolveHostSecret(fileEnvironment(root, path), "WEBHOOK_SECRET", true)).toThrow(
    AppError,
  );
});

test("file errors contain neither path nor secret content", () => {
  const { root } = fixture();
  const path = join(root, "confidential-file-name");
  try {
    resolveHostSecret(fileEnvironment(root, path), "WEBHOOK_SECRET", true);
    throw new Error("expected invalid secret");
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as Error).message).toBe("invalid WEBHOOK_SECRET secret configuration");
    expect((error as Error).message).not.toContain(root);
    expect((error as Error).message).not.toContain("confidential");
  }
});
