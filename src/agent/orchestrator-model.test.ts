import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import type { ProviderCatalog } from "./catalog.ts";
import { selectOrchestratorModel } from "./orchestrator-model.ts";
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
          id: "local-orchestrator",
          name: "Local orchestrator",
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

test("keeps the primary model when no orchestrator override is set", () => {
  expect(selectOrchestratorModel(catalog, {}, primary)).toEqual(primary);
});

test("uses the orchestrator override when both values are set", () => {
  expect(
    selectOrchestratorModel(
      catalog,
      { PI_ORCHESTRATOR_PROVIDER: "local", PI_ORCHESTRATOR_MODEL: "local-orchestrator" },
      primary,
    ),
  ).toEqual({ provider: "local", modelId: "local-orchestrator" });
});

test("rejects a partial orchestrator override", () => {
  expect(() => {
    selectOrchestratorModel(catalog, { PI_ORCHESTRATOR_PROVIDER: "local" }, primary);
  }).toThrow(AppError);
});
