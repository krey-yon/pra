import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { initializeSecrets } from "./init-secrets.mjs";

test("host bootstrap generates unique secrets, private directory and readable nonroot mounts without rotation", async () => {
  const root = await mkdtemp(join(tmpdir(), "strivon-secret-bootstrap-"));
  try {
    const a = join(root, "a"),
      b = join(root, "b");
    expect((await initializeSecrets(a)).created).toBe(true);
    expect((await initializeSecrets(b)).created).toBe(true);
    const first = await readFile(join(a, "database_url"), "utf8");
    expect(first).not.toBe(await readFile(join(b, "database_url"), "utf8"));
    const password = (await readFile(join(a, "postgres_password"), "utf8")).trim();
    expect(password).toMatch(/^[a-f0-9]{64}$/);
    expect(first.trim()).toBe(`postgresql://pra:${password}@postgres:5432/pra`);
    expect((await stat(a)).mode & 0o777).toBe(0o700);
    expect((await stat(join(a, "database_url"))).mode & 0o777).toBe(0o444);
    expect((await initializeSecrets(a)).created).toBe(false);
    expect(await readFile(join(a, "database_url"), "utf8")).toBe(first);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("partial bootstrap fails closed instead of replacing an existing database credential", async () => {
  const root = await mkdtemp(join(tmpdir(), "strivon-partial-bootstrap-"));
  try {
    await writeFile(join(root, "postgres_password"), "existing-value", { mode: 0o444 });
    await expect(initializeSecrets(root)).rejects.toThrow("incomplete or unsafe");
    expect(await readFile(join(root, "postgres_password"), "utf8")).toBe("existing-value");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("console encryption keys survive repeat installs and cannot be silently regenerated after loss", async () => {
  const root = await mkdtemp(join(tmpdir(), "strivon-console-secrets-"));
  try {
    await initializeSecrets(root);
    const key = await readFile(join(root, "encryption_key"), "utf8");
    const bootstrap = await readFile(join(root, "bootstrap_token"), "utf8");
    expect(key.trim()).toMatch(/^[a-f0-9]{64}$/);
    expect(bootstrap.trim()).toMatch(/^[a-f0-9]{64}$/);
    expect(key).not.toBe(bootstrap);
    await initializeSecrets(root);
    expect(await readFile(join(root, "encryption_key"), "utf8")).toBe(key);
    await rm(join(root, "encryption_key"));
    await expect(initializeSecrets(root)).rejects.toThrow("restore them instead of rotating");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
