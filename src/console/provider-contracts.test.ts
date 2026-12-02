import { describe, expect, test } from "vitest";
import { createConnectionServices, listModels } from "./connections.ts";
import {
  factories,
  normalizeModelBaseUrl,
  withModelCompat,
} from "../runtime/provider-catalog.ts";

describe("provider baseUrl normalization and compatibility", () => {
  test("strips accidental endpoint suffixes and trailing slashes per protocol", () => {
    expect(
      normalizeModelBaseUrl("https://api.groq.com/openai/v1/chat/completions/", "openai-completions"),
    ).toBe("https://api.groq.com/openai/v1");
    expect(
      normalizeModelBaseUrl("https://api.openai.com/v1/responses", "openai-responses"),
    ).toBe("https://api.openai.com/v1");
    expect(
      normalizeModelBaseUrl("https://api.anthropic.com/v1/messages", "anthropic-messages"),
    ).toBe("https://api.anthropic.com");
    expect(
      normalizeModelBaseUrl("https://generativelanguage.googleapis.com/v1beta/", "google-generative-ai"),
    ).toBe("https://generativelanguage.googleapis.com/v1beta");
  });

  test("disables developer role for non-OpenAI openai-completions models so providers like Groq succeed", () => {
    const groqQwen = factories.groq().getModels().find((m) => m.id === "qwen/qwen3.8-27b");
    expect(groqQwen).toBeDefined();
    const compatGroq = withModelCompat(groqQwen!);
    expect((compatGroq as { compat?: { supportsDeveloperRole?: boolean } }).compat?.supportsDeveloperRole).toBe(
      false,
    );

    const openAiModel = factories.openai().getModels()[0]!;
    expect(withModelCompat(openAiModel)).toEqual(openAiModel);

    const openRouterAnthropic = factories
      .openrouter()
      .getModels()
      .find((m) => m.api === "openai-completions" && m.id.startsWith("openai/"));
    if (openRouterAnthropic) {
      expect(
        (withModelCompat(openRouterAnthropic) as { compat?: { supportsDeveloperRole?: boolean } }).compat
          ?.supportsDeveloperRole,
      ).toBeUndefined();
    }
  });

  test("accepts custom baseUrl with /chat/completions suffix without rejecting valid config", async () => {
    // Rejects with network/DNS error for unreachable host, not invalid_connection URL syntax error.
    await expect(
      createConnectionServices().testModel(
        {
          provider: "custom",
          modelId: "test-model",
          apiKey: "test-key",
          baseUrl: "https://nonexistent.invalid/v1/chat/completions",
          api: "openai-completions",
          contextWindow: 128000,
          maxTokens: 4096,
        },
        AbortSignal.timeout(2000),
      ),
    ).rejects.toMatchObject({
      code: "invalid_connection",
      message: "The model endpoint could not be resolved.",
    });
  });

  test("every provider in catalog exposes at least one valid model", () => {
    for (const provider of Object.keys(factories)) {
      expect(listModels(provider).length).toBeGreaterThan(0);
    }
  });
});

// Optional live provider verification suite (runs when provider keys are supplied via env vars).
describe("optional live provider smoke tests", () => {
  const groqKey = process.env.LIVE_GROQ_API_KEY;
  test.skipIf(!groqKey)("Groq live connection test succeeds for qwen/qwen3.8-27b", async () => {
    await createConnectionServices().testModel(
      {
        provider: "groq",
        modelId: "qwen/qwen3.8-27b",
        apiKey: groqKey!,
      },
      AbortSignal.timeout(20_000),
    );
  });

  const googleKey = process.env.LIVE_GOOGLE_API_KEY;
  test.skipIf(!googleKey)("Google Gemini live connection test succeeds for gemini-2.5-flash", async () => {
    await createConnectionServices().testModel(
      {
        provider: "google",
        modelId: "gemini-2.5-flash",
        apiKey: googleKey!,
      },
      AbortSignal.timeout(20_000),
    );
  });

  const openAiKey = process.env.LIVE_OPENAI_API_KEY;
  test.skipIf(!openAiKey)("OpenAI live connection test succeeds for gpt-4.1-mini", async () => {
    await createConnectionServices().testModel(
      {
        provider: "openai",
        modelId: "gpt-4.1-mini",
        apiKey: openAiKey!,
      },
      AbortSignal.timeout(20_000),
    );
  });

  const anthropicKey = process.env.LIVE_ANTHROPIC_API_KEY;
  test.skipIf(!anthropicKey)("Anthropic live connection test succeeds", async () => {
    const model = listModels("anthropic")[0]!;
    await createConnectionServices().testModel(
      {
        provider: "anthropic",
        modelId: model.id,
        apiKey: anthropicKey!,
      },
      AbortSignal.timeout(20_000),
    );
  });
});
