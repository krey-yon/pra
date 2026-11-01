import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import type { ProviderCatalog } from "./catalog.ts";
import { selectFallbackModel } from "./fallback-model.ts";
import type { SelectedModel } from "./primary-model.ts";

const catalog: ProviderCatalog = {
  providers: {
    local: {
      baseUrl: "http://127.0.0.1:11434/v1",
      api: "openai-completions",
      apiKey: "local",
      models: [
        {
          id: "local-chat",
          name: "Local chat",
          reasoning: false,
          input: ["text"],
          contextWindow: 8192,
          maxTokens: 2048,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        },
        {
          id: "local-fallback",
          name: "Local fallback",
          reasoning: true,
          input: ["text"],
          contextWindow: 8192,
          maxTokens: 2048,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        },
      ],
    },
  },
};

const primary: SelectedModel = { provider: "local", modelId: "local-chat" };

test("keeps the primary model on the first attempt", () => {
  expect(
    selectFallbackModel(
      catalog,
      { PI_FALLBACK_PROVIDER: "local", PI_FALLBACK_MODEL: "local-fallback" },
      primary,
      1,
    ),
  ).toEqual(primary);
});

test("uses the fallback model from the second retry onward", () => {
  expect(
    selectFallbackModel(
      catalog,
      { PI_FALLBACK_PROVIDER: "local", PI_FALLBACK_MODEL: "local-fallback" },
      primary,
      2,
    ),
  ).toEqual({ provider: "local", modelId: "local-fallback" });
});

test("rejects a partial fallback pair", () => {
  expect(() => {
    selectFallbackModel(catalog, { PI_FALLBACK_MODEL: "local-fallback" }, primary, 2);
  }).toThrow(AppError);
});
