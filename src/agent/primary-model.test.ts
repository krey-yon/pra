import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import type { ProviderCatalog } from "./catalog.ts";
import { selectPrimaryModel } from "./primary-model.ts";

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
      ],
    },
  },
};

test("uses the first catalog model when no provider is configured", () => {
  expect(selectPrimaryModel(catalog, {})).toEqual({ provider: "local", modelId: "local-chat" });
});

test("uses PI_PROVIDER and PI_MODEL when both are set", () => {
  expect(selectPrimaryModel(catalog, { PI_PROVIDER: "local", PI_MODEL: "local-chat" })).toEqual({
    provider: "local",
    modelId: "local-chat",
  });
});

test("rejects an unknown model", () => {
  expect(() => {
    selectPrimaryModel(catalog, { PI_PROVIDER: "local", PI_MODEL: "missing" });
  }).toThrow(AppError);
});
