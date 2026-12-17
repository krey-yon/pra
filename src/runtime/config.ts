import { createPrivateKey } from "node:crypto";
import { AppError } from "../errors/app-error.ts";
import { resolveHostSecret } from "../config/host-secret.ts";
import type { ModelPricing } from "./pricing.ts";

export type ModelConfig = {
  provider: string;
  modelId: string;
  apiKey: string;
  baseUrl?: string;
  api?: string;
  contextWindow?: number;
  maxTokens?: number;
  pricing?: ModelPricing;
};
export type RuntimeConfig = { appId: string; privateKey: string; model: ModelConfig };
export function loadRuntimeConfig(env: NodeJS.ProcessEnv): RuntimeConfig {
  const appId = required(env.GITHUB_APP_ID);
  if (!/^\d+$/.test(appId)) throw invalid();
  const privateKey = resolveHostSecret(env, "GITHUB_APP_PRIVATE_KEY", true)!;
  try {
    const key = createPrivateKey(privateKey);
    if (key.asymmetricKeyType !== "rsa" || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048)
      throw invalid();
  } catch {
    throw invalid();
  }
  return {
    appId,
    privateKey,
    model: {
      provider: required(env.MODEL_PROVIDER),
      modelId: required(env.MODEL_ID),
      apiKey: resolveHostSecret(env, "MODEL_API_KEY", true)!,
      baseUrl: env.MODEL_BASE_URL === undefined ? undefined : endpoint(env.MODEL_BASE_URL),
      api: env.MODEL_API,
      contextWindow: positive(env.MODEL_CONTEXT_WINDOW),
      maxTokens: positive(env.MODEL_MAX_TOKENS),
    },
  };
}
export function endpoint(value: string): string {
  try {
    const u = new URL(value);
    const local =
      ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) &&
      /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/.test(value);
    if (
      u.username ||
      u.password ||
      u.hash ||
      u.search ||
      (u.protocol !== "https:" && !(u.protocol === "http:" && local))
    )
      throw invalid();
    return value;
  } catch {
    throw invalid();
  }
}
function required(value: string | undefined): string {
  if (
    !value ||
    value.length > 300 ||
    [...value].some((c) => c.charCodeAt(0) <= 32 || c.charCodeAt(0) === 127)
  )
    throw invalid();
  return value;
}
function positive(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) throw invalid();
  return Number(value);
}
export function invalid(): AppError {
  return new AppError("invalid_runtime_config", "invalid model or GitHub runtime configuration");
}
