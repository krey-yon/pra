import type { Api, Model } from "@earendil-works/pi-ai";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { googleProvider } from "@earendil-works/pi-ai/providers/google";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import { deepseekProvider } from "@earendil-works/pi-ai/providers/deepseek";
import { groqProvider } from "@earendil-works/pi-ai/providers/groq";
import { xaiProvider } from "@earendil-works/pi-ai/providers/xai";
import { cerebrasProvider } from "@earendil-works/pi-ai/providers/cerebras";
import { togetherProvider } from "@earendil-works/pi-ai/providers/together";
import { fireworksProvider } from "@earendil-works/pi-ai/providers/fireworks";
import { nvidiaProvider } from "@earendil-works/pi-ai/providers/nvidia";
import { huggingfaceProvider } from "@earendil-works/pi-ai/providers/huggingface";
import { moonshotaiProvider } from "@earendil-works/pi-ai/providers/moonshotai";
import { minimaxProvider } from "@earendil-works/pi-ai/providers/minimax";
import { zaiProvider } from "@earendil-works/pi-ai/providers/zai";
import { basetenProvider } from "@earendil-works/pi-ai/providers/baseten";
import { opencodeProvider } from "@earendil-works/pi-ai/providers/opencode";

export const factories = {
  openai: openaiProvider,
  anthropic: anthropicProvider,
  google: googleProvider,
  openrouter: openrouterProvider,
  deepseek: deepseekProvider,
  groq: groqProvider,
  xai: xaiProvider,
  cerebras: cerebrasProvider,
  together: togetherProvider,
  fireworks: fireworksProvider,
  nvidia: nvidiaProvider,
  huggingface: huggingfaceProvider,
  moonshotai: moonshotaiProvider,
  minimax: minimaxProvider,
  zai: zaiProvider,
  baseten: basetenProvider,
  opencode: opencodeProvider,
};

export function normalizeModelBaseUrl(baseUrl: string, api?: string): string {
  let clean = baseUrl.trim().replace(/\/+$/, "");
  if (api === "openai-completions" || api === undefined) {
    clean = clean.replace(/\/chat\/completions$/i, "");
  }
  if (api === "openai-responses") {
    clean = clean.replace(/\/responses$/i, "");
  }
  if (api === "anthropic-messages") {
    clean = clean.replace(/\/(?:v1\/)?messages$/i, "");
  }
  return clean.replace(/\/+$/, "");
}

export function withModelCompat(model: Model<Api>): Model<Api> {
  if (model.api !== "openai-completions" || model.provider === "openai") {
    return model;
  }
  const openRouterDeveloperRole =
    model.provider === "openrouter" &&
    (model.id.startsWith("openai/") || model.id.startsWith("anthropic/"));
  if (openRouterDeveloperRole) {
    return model;
  }
  const existing = (model as Model<"openai-completions">).compat;
  return {
    ...model,
    compat: {
      ...existing,
      supportsDeveloperRole: existing?.supportsDeveloperRole ?? false,
    },
  } as Model<Api>;
}
