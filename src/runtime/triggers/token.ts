import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export type TriggerAction = "review" | "improve" | "describe" | "diagram";

export type TriggerTokenPayload = {
  v: 1;
  installationId: number;
  owner: string;
  repository: string;
  prNumber: number;
  headSha: string;
  action: TriggerAction;
  exp: number;
  nonce: string;
};

const VALID_ACTIONS = new Set<TriggerAction>(["review", "improve", "describe", "diagram"]);
const DEFAULT_TTL_SECONDS = 72 * 3600;

function signBytes(secret: string, body: string): Buffer {
  return createHmac("sha256", secret).update(body).digest();
}

function encodePayload(payload: TriggerTokenPayload): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

/** Mints a URL-safe HMAC-SHA256 signed trigger token scoped to a PR head and action. */
export function signTriggerToken(
  input: Omit<TriggerTokenPayload, "v" | "exp" | "nonce"> & { ttlSeconds?: number; nowMs?: number },
  secret: string,
): string {
  if (!secret) throw new Error("Trigger signing secret is required.");
  const nowSec = Math.floor((input.nowMs ?? Date.now()) / 1000);
  const payload: TriggerTokenPayload = {
    v: 1,
    installationId: input.installationId,
    owner: input.owner,
    repository: input.repository,
    prNumber: input.prNumber,
    headSha: input.headSha,
    action: input.action,
    exp: nowSec + (input.ttlSeconds ?? DEFAULT_TTL_SECONDS),
    nonce: randomBytes(12).toString("hex"),
  };
  const encoded = encodePayload(payload);
  const sig = signBytes(secret, encoded).toString("base64url");
  return `${encoded}.${sig}`;
}

/** Verifies an HMAC trigger token's signature, expiry, and structural validity. */
export function verifyTriggerToken(
  token: string,
  secret: string,
  nowMs: number = Date.now(),
): TriggerTokenPayload | null {
  if (!secret || !token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sigRaw] = parts as [string, string];
  if (!encoded || !sigRaw) return null;

  let actualSig: Buffer;
  try {
    actualSig = Buffer.from(sigRaw, "base64url");
  } catch {
    return null;
  }
  const expectedSig = signBytes(secret, encoded);
  if (actualSig.length !== expectedSig.length || !timingSafeEqual(actualSig, expectedSig)) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const p = parsed as Record<string, unknown>;
  const nowSec = Math.floor(nowMs / 1000);

  if (
    p.v !== 1 ||
    typeof p.installationId !== "number" ||
    !Number.isSafeInteger(p.installationId) ||
    p.installationId <= 0 ||
    typeof p.owner !== "string" ||
    !/^[A-Za-z0-9_.-]+$/.test(p.owner) ||
    typeof p.repository !== "string" ||
    !/^[A-Za-z0-9_.-]+$/.test(p.repository) ||
    typeof p.prNumber !== "number" ||
    !Number.isSafeInteger(p.prNumber) ||
    p.prNumber <= 0 ||
    typeof p.headSha !== "string" ||
    !/^[a-fA-F0-9]{7,64}$/.test(p.headSha) ||
    typeof p.action !== "string" ||
    !VALID_ACTIONS.has(p.action as TriggerAction) ||
    typeof p.exp !== "number" ||
    !Number.isSafeInteger(p.exp) ||
    p.exp < nowSec ||
    typeof p.nonce !== "string" ||
    !/^[a-f0-9]{16,64}$/.test(p.nonce)
  ) {
    return null;
  }

  return p as unknown as TriggerTokenPayload;
}

/** Creates a short-lived HMAC confirmation proof binding a GET preview to its POST submit. */
export function signConfirmProof(
  token: string,
  secret: string,
  nowMs: number = Date.now(),
): string {
  const issuedAt = Math.floor(nowMs / 1000);
  const msg = `${issuedAt}.${token}`;
  const mac = signBytes(secret, `confirm:${msg}`).toString("base64url");
  return `${issuedAt}.${mac}`;
}

export function verifyConfirmProof(
  token: string,
  proof: string,
  secret: string,
  nowMs: number = Date.now(),
  maxAgeSeconds = 900,
): boolean {
  const dot = proof.indexOf(".");
  if (dot <= 0) return false;
  const issuedAt = Number(proof.slice(0, dot));
  const sigRaw = proof.slice(dot + 1);
  if (!Number.isSafeInteger(issuedAt) || !sigRaw) return false;
  const nowSec = Math.floor(nowMs / 1000);
  if (issuedAt > nowSec + 30 || nowSec - issuedAt > maxAgeSeconds) return false;

  let actualSig: Buffer;
  try {
    actualSig = Buffer.from(sigRaw, "base64url");
  } catch {
    return false;
  }
  const expectedSig = signBytes(secret, `confirm:${issuedAt}.${token}`);
  return actualSig.length === expectedSig.length && timingSafeEqual(actualSig, expectedSig);
}

export function buildTriggerActionUrl(
  publicBaseUrl: string,
  input: Omit<TriggerTokenPayload, "v" | "exp" | "nonce">,
  secret: string,
): string {
  const base = publicBaseUrl.replace(/\/+$/, "");
  const token = signTriggerToken(input, secret);
  return `${base}/actions/trigger?token=${encodeURIComponent(token)}`;
}
