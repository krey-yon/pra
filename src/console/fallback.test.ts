import { expect, test, vi } from "vitest";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { Pool } from "pg";
import type { Run, Snapshot } from "../execution/contracts.ts";
import {
  connectionKey,
  createManagedGeneration,
  isContextOverflowError,
  isTransientProviderError,
} from "./connections.ts";
import { ConsoleStore } from "./store.ts";
import type { ModelConfig } from "../runtime/config.ts";

const primary: ModelConfig = {
  provider: "custom",
  modelId: "primary-model",
  apiKey: "primary-secret",
  api: "openai-completions",
  baseUrl: "http://127.0.0.1:8000/v1",
  contextWindow: 32_000,
  maxTokens: 4096,
};
const fallback = (name: string, port: number): ModelConfig => ({
  ...primary,
  modelId: name,
  apiKey: `${name}-secret`,
  baseUrl: `http://127.0.0.1:${port}/v1`,
});

const run: Run = {
  id: "r",
  sourceHost: "github.com",
  installationId: 1,
  owner: "acme",
  repository: "repo",
  prNumber: 1,
  command: "review",
  requestedHead: "head",
  headSha: "head",
  actor: null,
  question: null,
  dedupeKey: "d",
  status: "running",
  output: null,
  attempts: 1,
};
const snapshot: Snapshot = {
  headSha: "head",
  baseSha: "base",
  title: "Change",
  body: "",
  state: "open",
  isFork: false,
  draft: false,
  files: [{ path: "src/a.ts", patch: "@@ -1 +1 @@\n+bad", changedLines: [1] }],
  partial: false,
  trustedInstructions: "",
};

function assistant(summary = "ok"): AssistantMessage {
  return {
    role: "assistant",
    api: "openai-completions",
    provider: "custom",
    model: "fixture",
    responseModel: "fixture",
    content: [{ type: "text", text: JSON.stringify({ summary, findings: [] }) }],
    stopReason: "stop",
    timestamp: Date.now(),
    usage: undefined,
  } as unknown as AssistantMessage;
}

test("transient 503 fails over to the ordered fallback and cools down the primary", async () => {
  const calls: string[] = [];
  const failed: string[] = [];
  let clock = 1_000;
  const completeFor = vi.fn(async (config: ModelConfig) => {
    calls.push(config.modelId);
    if (config.modelId === "primary-model") throw new Error("HTTP 503 service unavailable");
    return assistant();
  });
  const gateway = createManagedGeneration(primary, {
    fallbackConnections: [fallback("fallback-one", 8001), fallback("fallback-two", 8002)],
    onConnectionFailure: (config) => {
      failed.push(config.modelId);
    },
    completeFor,
    now: () => clock,
  });
  const out = await gateway.generate(run, snapshot, AbortSignal.timeout(1000));
  expect(out.body).toBe("ok");
  expect(calls).toEqual(["primary-model", "fallback-one"]);
  expect(failed).toEqual(["primary-model"]);

  calls.length = 0;
  const second = await gateway.generate(run, snapshot, AbortSignal.timeout(1000));
  expect(second.body).toBe("ok");
  expect(calls).toEqual(["fallback-one"]);

  clock += 3_600_000;
  calls.length = 0;
  await gateway.generate(run, snapshot, AbortSignal.timeout(1000));
  expect(calls).toEqual(["primary-model", "fallback-one"]);
});

test("401 auth errors never fail over to another provider", async () => {
  const calls: string[] = [];
  const gateway = createManagedGeneration(primary, {
    fallbackConnections: [fallback("fallback-one", 8001)],
    completeFor: async (config) => {
      calls.push(config.modelId);
      throw new Error("HTTP 401 Unauthorized invalid_api_key");
    },
  });
  await expect(gateway.generate(run, snapshot, AbortSignal.timeout(1000))).rejects.toMatchObject({
    code: "model_request_failed",
  });
  expect(calls).toEqual(["primary-model"]);
  expect(isTransientProviderError(new Error("HTTP 403 forbidden"))).toBe(false);
  expect(isTransientProviderError(new Error("HTTP 429 rate limit"))).toBe(true);
});

test("context overflow routes to the configured context fallback", async () => {
  const calls: string[] = [];
  const contextModel = fallback("context-large", 8009);
  const gateway = createManagedGeneration(primary, {
    fallbackConnections: [fallback("fallback-one", 8001)],
    contextFallbackConnection: contextModel,
    completeFor: async (config) => {
      calls.push(config.modelId);
      if (config.modelId === "primary-model") {
        throw new Error("maximum context length exceeded for this model");
      }
      return assistant();
    },
  });
  await gateway.generate(run, snapshot, AbortSignal.timeout(1000));
  expect(calls).toEqual(["primary-model", "context-large"]);
  expect(isContextOverflowError(new Error("context_length_exceeded"))).toBe(true);
  expect(connectionKey(primary)).toBe("custom:primary-model:http://127.0.0.1:8000/v1");
});

test("fallback hops are capped at three and all-cooled state avoids extra provider calls", async () => {
  const calls: string[] = [];
  const response = assistant();
  const gateway = createManagedGeneration(primary, {
    fallbackConnections: [
      fallback("fb1", 8001),
      fallback("fb2", 8002),
      fallback("fb3", 8003),
      fallback("fb4", 8004),
    ],
    completeFor: async (config) => {
      calls.push(config.modelId);
      if (config.modelId === "fb4") return response;
      throw new Error("HTTP 503 overloaded");
    },
    now: () => 1_000,
  });
  await expect(gateway.generate(run, snapshot, AbortSignal.timeout(1000))).rejects.toMatchObject({
    code: "model_request_failed",
  });
  expect(calls).toEqual(["primary-model", "fb1", "fb2", "fb3"]);

  calls.length = 0;
  await expect(gateway.generate(run, snapshot, AbortSignal.timeout(1000))).rejects.toBeDefined();
  expect(calls).toEqual([]);
});

test("ConsoleStore validates fallback connection lists and records connection health", async () => {
  const queries: { sql: string; params: unknown[] }[] = [];
  const pool = {
    connect: async () => pool,
    release: () => {},
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("SELECT id FROM strivon.model_connection")) {
        return { rows: [{ id: "11111111-1111-4111-8111-111111111111" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    }),
  } as unknown as Pool;
  const store = new ConsoleStore(pool, "a".repeat(64));
  const validId = "11111111-1111-4111-8111-111111111111";
  await expect(
    store.saveFallbackConnections("org-1", {
      fallbackConnectionIds: [validId, validId],
      contextFallbackConnectionId: null,
    }),
  ).rejects.toMatchObject({ code: "invalid_connection" });
  await expect(
    store.saveFallbackConnections("org-1", {
      fallbackConnectionIds: ["not-a-uuid"],
      contextFallbackConnectionId: null,
    }),
  ).rejects.toMatchObject({ code: "invalid_connection" });
  await store.saveFallbackConnections("org-1", {
    fallbackConnectionIds: [validId],
    contextFallbackConnectionId: null,
  });
  expect(queries.some((query) => query.sql.includes("fallback_connection_ids"))).toBe(true);

  await store.recordConnectionFailure("org-1", primary);
  expect(queries.at(-1)?.params).toEqual([
    "org-1",
    "custom",
    "primary-model",
    "http://127.0.0.1:8000/v1",
  ]);
  expect(queries.at(-1)?.sql).toContain("cooldown_until=clock_timestamp()");
  await store.recordConnectionSuccess("org-1", primary);
  expect(queries.at(-1)?.sql).toContain("consecutive_failures=0");
});
