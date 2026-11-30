import { randomBytes } from "node:crypto";
import { chmod, lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** Host bootstrap only: create once, never rotate credentials of an existing database. */
export async function initializeSecrets(directory) {
  const root = resolve(directory);
  await mkdir(root, { recursive: true, mode: 0o700 });
  const stat = await lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("unsafe secret directory");
  await chmod(root, 0o700);
  const existing = await Promise.all(
    ["postgres_password", "database_url", "webhook_secret"].map(async (name) => {
      try {
        const info = await lstat(resolve(root, name));
        return info;
      } catch (error) {
        if (error.code === "ENOENT") return undefined;
        throw error;
      }
    }),
  );
  if (existing.some(Boolean)) {
    if (
      !existing.every(
        (info) => info?.isFile() && !info.isSymbolicLink() && (info.mode & 0o222) === 0,
      )
    ) {
      throw new Error(
        "incomplete or unsafe existing secrets; restore the complete set, do not regenerate database credentials",
      );
    }
    // Ensure an interrupted/edited set cannot be reported as usable.
    const password = (await readFile(resolve(root, "postgres_password"), "utf8")).trim();
    const database = (await readFile(resolve(root, "database_url"), "utf8")).trim();
    const webhook = (await readFile(resolve(root, "webhook_secret"), "utf8")).trim();
    if (
      !password ||
      !webhook ||
      database !== `postgresql://pra:${encodeURIComponent(password)}@postgres:5432/pra`
    ) {
      throw new Error("existing secret set is inconsistent; inspect host configuration");
    }
    await initializeConsoleKeys(root);
    return { directory: root, created: false };
  }
  const password = randomBytes(32).toString("hex");
  const files = {
    postgres_password: password,
    database_url: `postgresql://pra:${password}@postgres:5432/pra`,
    webhook_secret: randomBytes(32).toString("hex"),
  };
  // The private 0700 host directory prevents traversal by other host users.
  // Read-only files allow nonroot container users to read individual Compose mounts.
  // Compose file-backed secrets do not remap uid/gid/mode like Swarm secrets do.
  // Exclusive writes fail closed after interrupted bootstrap or concurrent installers.
  for (const [name, value] of Object.entries(files)) {
    await writeFile(resolve(root, name), `${value}\n`, { flag: "wx", mode: 0o444 });
  }
  await initializeConsoleKeys(root);
  return { directory: root, created: true };
}

async function initializeConsoleKeys(root) {
  const marker = resolve(root, "console_keys_initialized");
  let initialized = false;
  try {
    const info = await lstat(marker);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error("unsafe console marker");
    initialized = true;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  for (const name of ["encryption_key", "bootstrap_token"]) {
    const file = resolve(root, name);
    try {
      const info = await lstat(file);
      if (!info.isFile() || info.isSymbolicLink() || (info.mode & 0o222) !== 0)
        throw new Error("unsafe console secret");
      const value = (await readFile(file, "utf8")).trim();
      if (!/^[a-f0-9]{64}$/.test(value)) throw new Error("invalid console secret");
    } catch (error) {
      if (error.code !== "ENOENT" || initialized)
        throw new Error("console keys missing or invalid; restore them instead of rotating");
      await writeFile(file, randomBytes(32).toString("hex") + "\n", { flag: "wx", mode: 0o444 });
    }
  }
  if (!initialized) await writeFile(marker, "1\n", { flag: "wx", mode: 0o444 });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await initializeSecrets(process.env.STRIVON_SECRETS_DIR ?? ".secrets");
    console.info(
      result.created
        ? "Host secrets created with restricted permissions."
        : "Existing host secrets retained.",
    );
    console.info("Set STRIVON_SECRETS_DIR to your secret directory before running Docker Compose.");
    console.info(
      "Existing PostgreSQL volumes retain their original password; changing a file does not rotate the database password.",
    );
  } catch {
    console.error(
      "Secret initialization failed. Check directory safety and whether an incomplete/existing secret set needs recovery.",
    );
    process.exitCode = 1;
  }
}
