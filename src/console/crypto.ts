import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { AppError } from "../errors/app-error.ts";

export function rootKey(value: string): Buffer {
  if (!/^[0-9a-f]{64}$/i.test(value))
    throw new AppError("invalid_console_key", "invalid console encryption key");
  return Buffer.from(value, "hex");
}
export function tokenHash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
export function equalTokens(a: string, b: string): boolean {
  const ah = Buffer.from(tokenHash(a), "hex"),
    bh = Buffer.from(tokenHash(b), "hex");
  return timingSafeEqual(ah, bh);
}
export function csrfFor(key: Buffer, token: string): string {
  return createHmac("sha256", key).update(`csrf:${token}`).digest("hex");
}
export function encryptValue(key: Buffer, orgId: string, slot: string, value: unknown): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(`strivon:v1:${orgId}:${slot}`));
  const plain = JSON.stringify(value);
  if (Buffer.byteLength(plain) > 65_536)
    throw new AppError("invalid_configuration", "configuration is too large");
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return JSON.stringify({
    version: 1,
    nonce: nonce.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    ciphertext: ciphertext.toString("base64"),
  });
}
export function decryptValue<T>(key: Buffer, orgId: string, slot: string, value: string): T {
  try {
    const envelope = JSON.parse(value);
    if (
      envelope.version !== 1 ||
      typeof envelope.nonce !== "string" ||
      typeof envelope.tag !== "string" ||
      typeof envelope.ciphertext !== "string"
    )
      throw new Error();
    const nonce = Buffer.from(envelope.nonce, "base64"),
      tag = Buffer.from(envelope.tag, "base64");
    if (nonce.length !== 12 || tag.length !== 16) throw new Error();
    const decipher = createDecipheriv("aes-256-gcm", key, nonce);
    decipher.setAAD(Buffer.from(`strivon:v1:${orgId}:${slot}`));
    decipher.setAuthTag(tag);
    return JSON.parse(
      Buffer.concat([
        decipher.update(Buffer.from(envelope.ciphertext, "base64")),
        decipher.final(),
      ]).toString("utf8"),
    ) as T;
  } catch {
    throw new AppError("credential_unavailable", "saved credentials could not be decrypted");
  }
}
