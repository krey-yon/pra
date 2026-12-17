import { expect, test } from "vitest";
import { providerChoices, listModels, localPresetProviders } from "../console/connections.ts";
import { createGeneration } from "./generation.ts";
import { factories } from "./provider-catalog.ts";

test("provider catalog matches native console choices and validates budgets for every provider", () => {
  const catalogIds = Object.keys(factories).sort();
  const consoleIds = providerChoices
    .map((c) => c.id)
    .filter((id) => id !== "custom" && !localPresetProviders.has(id))
    .sort();

  expect(catalogIds).toEqual(consoleIds);
  expect(catalogIds).toHaveLength(17);

  for (const id of catalogIds) {
    const models = listModels(id);
    expect(models.length, `expected valid models for provider ${id}`).toBeGreaterThan(0);
    for (const model of models.slice(0, 3)) {
      expect(model.contextWindow).toBeGreaterThan(0);
      expect(model.maxTokens).toBeGreaterThan(0);
      expect(() =>
        createGeneration({
          provider: id,
          modelId: model.id,
          apiKey: "fixture-contract-key",
        }),
      ).not.toThrow();
    }
  }
});

test("custom HTTPS endpoint protocol matrix initializes across all 4 wire protocols", () => {
  for (const api of [
    "openai-completions",
    "openai-responses",
    "anthropic-messages",
    "google-generative-ai",
  ]) {
    const gateway = createGeneration({
      provider: "custom",
      modelId: "fixture-custom-model",
      apiKey: "fixture-key",
      api,
      baseUrl: "https://llm.internal.example/v1",
      contextWindow: 64_000,
      maxTokens: 4096,
    });
    expect(typeof gateway.generate).toBe("function");
  }
});
