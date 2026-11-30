import { constants, closeSync, fstatSync, openSync, readSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { AppError } from "../errors/app-error.ts";

export const maxHostSecretBytes = 16_384;
type SecretName =
  | "DATABASE_URL"
  | "WEBHOOK_SECRET"
  | "GITHUB_APP_PRIVATE_KEY"
  | "MODEL_API_KEY"
  | "ENCRYPTION_KEY"
  | "BOOTSTRAP_TOKEN";

/** Resolves only host-supplied configuration. Never expose this API to browser input. */
export function resolveHostSecret(
  env: NodeJS.ProcessEnv,
  name: SecretName,
  required: boolean,
): string | undefined {
  const value = env[name];
  const file = env[`${name}_FILE`];
  if (value !== undefined && file !== undefined) {
    throw invalidSecret(name);
  }
  const secret = file === undefined ? value : readSecretFile(file, env.SECRET_FILE_ROOT, name);
  if (secret === undefined && !required) {
    return undefined;
  }
  if (
    secret === undefined ||
    secret.trim().length === 0 ||
    secret.includes("\0") ||
    Buffer.byteLength(secret, "utf8") > maxHostSecretBytes
  ) {
    throw invalidSecret(name);
  }
  return secret;
}

function readSecretFile(file: string, root: string | undefined, name: SecretName): string {
  let descriptor: number | undefined;
  try {
    const secretRoot = root ?? "/run/secrets";
    if (!isAbsolute(file) || !isAbsolute(secretRoot)) {
      throw invalidSecret(name);
    }
    const resolvedRoot = realpathSync(secretRoot);
    const resolvedParent = realpathSync(dirname(file));
    const resolvedFile = resolve(resolvedParent, file.slice(file.lastIndexOf(sep) + 1));
    const fromRoot = relative(resolvedRoot, resolvedFile);
    if (
      fromRoot === "" ||
      fromRoot === ".." ||
      fromRoot.startsWith(`..${sep}`) ||
      isAbsolute(fromRoot)
    ) {
      throw invalidSecret(name);
    }
    // No following the final path component; fstat validates the opened handle.
    descriptor = openSync(
      resolvedFile,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const stat = fstatSync(descriptor);
    if (!stat.isFile() || stat.size > maxHostSecretBytes) {
      throw invalidSecret(name);
    }
    const bytes = Buffer.alloc(maxHostSecretBytes + 1);
    let size = 0;
    while (size < bytes.length) {
      const count = readSync(descriptor, bytes, size, bytes.length - size, null);
      if (count === 0) break;
      size += count;
    }
    if (size > maxHostSecretBytes) throw invalidSecret(name);
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size));
    return text.replace(/\r?\n$/, "");
  } catch {
    throw invalidSecret(name);
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

function invalidSecret(name: SecretName): AppError {
  return new AppError("invalid_config", `invalid ${name} secret configuration`);
}
