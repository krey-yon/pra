import { expect, test, vi } from "vitest";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { Pool } from "pg";
import type { Run, Snapshot } from "../execution/contracts.ts";
import { createManagedGeneration } from "../console/connections.ts";
import { ConsoleStore } from "../console/store.ts";
import { createGeneration } from "./generation.ts";
import { reflectOnFindings } from "./verifier.ts";

const primaryConfig = {
  provider: "custom",
  modelId: "primary-model",
  apiKey: "primary-key",
  api: "openai-completions",
  baseUrl: "http://127.0.0.1:8000/v1",
  contextWindow: 32_000,
  maxTokens: 4096,
};
const utilityConfig = {
  ...primaryConfig,
  modelId: "utility-model",
  apiKey: "utility-key",
  baseUrl: "http://127.0.0.1:8001/v1",
  contextWindow: 16_000,
  maxTokens: 2048,
};

function assistant(text: string): AssistantMessage {
  return {
    role: "assistant",
    api: "openai-completions",
    provider: "custom",
    model: "fixture",
    responseModel: "fixture",
    content: [{ type: "text", text }],
    stopReason: "stop",
    timestamp: Date.now(),
    usage: undefined,
  } as unknown as AssistantMessage;
}

const baseRun: Run = {
  id: "r",
  sourceHost: "github.com",
  installationId: 1,
  owner: "acme",
  repository: "repo",
  prNumber: 1,
  command: "describe",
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

test("describe routes to the utility model while review stays on the primary model", async () => {
  const primary = vi.fn(async () =>
    assistant(JSON.stringify({ summary: "ReviewedByPrimary", findings: [] })),
  );
  const utility = vi.fn(async () => assistant("DescribedByUtility"));
  const gateway = createGeneration(primaryConfig, primary, {
    utilityModelConfig: utilityConfig,
    utilityComplete: utility,
  });
  const described = await gateway.generate(baseRun, snapshot, AbortSignal.timeout(1000));
  expect(described.body).toBe("DescribedByUtility");
  expect(utility).toHaveBeenCalledTimes(1);
  expect(primary).not.toHaveBeenCalled();
  expect(utility.mock.calls[0]?.length).toBe(3);
  const utilityModelArg = (utility.mock.calls[0] as unknown as [unknown, unknown, unknown])[0] as {
    id: string;
  };
  expect(utilityModelArg.id).toBe("utility-model");

  const reviewed = await gateway.generate(
    { ...baseRun, command: "review" },
    snapshot,
    AbortSignal.timeout(1000),
  );
  expect(reviewed.body).toContain("ReviewedByPrimary");
  expect(primary).toHaveBeenCalledTimes(1);
  expect(utility).toHaveBeenCalledTimes(1);
});

test("verifier JSON repair turn routes through the utility completion", async () => {
  const primary = vi.fn(async () => assistant("{malformed"));
  const utility = vi.fn(async () =>
    assistant(
      JSON.stringify({
        decisions: [{ index: 0, keep: true, evidence_status: "confirmed", confidence: "high" }],
      }),
    ),
  );
  const model = {
    id: "primary-model",
    name: "primary-model",
    provider: "custom",
    api: "openai-completions",
    baseUrl: "http://127.0.0.1:8000/v1",
    reasoning: false,
    input: ["text"],
    contextWindow: 32_000,
    maxTokens: 4096,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
  const utilityModel = { ...model, id: "utility-model", contextWindow: 16_000, maxTokens: 2048 };
  const result = await reflectOnFindings({
    findings: [{ path: "src/a.ts", line: 1, body: "Bug", severity: "high" }],
    snapshot,
    model: model as never,
    complete: primary,
    utilityModel: utilityModel as never,
    utilityComplete: utility,
    signal: AbortSignal.timeout(1000),
  });
  expect(result.status).toBe("applied");
  expect(primary).toHaveBeenCalledTimes(1);
  expect(utility).toHaveBeenCalledTimes(1);
  expect(result.findings[0]?.confidence).toBe("high");
});

test("managed generation wires utilityModel through completeFor routing", async () => {
  const calls: string[] = [];
  const gateway = createManagedGeneration(primaryConfig, {
    utilityModel: utilityConfig,
    completeFor: async (config) => {
      calls.push(config.modelId);
      return config.modelId === "utility-model"
        ? assistant("UtilityAnswer")
        : assistant(JSON.stringify({ summary: "ManagedPrimary", findings: [] }));
    },
  });
  const described = await gateway.generate(baseRun, snapshot, AbortSignal.timeout(1000));
  expect(described.body).toBe("UtilityAnswer");
  expect(calls).toEqual(["utility-model"]);
  calls.length = 0;
  const reviewed = await gateway.generate(
    { ...baseRun, command: "review" },
    snapshot,
    AbortSignal.timeout(1000),
  );
  expect(reviewed.body).toContain("ManagedPrimary");
  expect(calls).toEqual(["primary-model"]);
});

test("ConsoleStore validates and persists the utility connection tier", async () => {
  const queries: { sql: string; params: unknown[] }[] = [];
  const validId = "22222222-2222-4222-8222-222222222222";
  const pool = {
    connect: async () => ({ query: pool.query, release: vi.fn() }),
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("SELECT id FROM strivon.model_connection")) {
        const found = params[1] === validId;
        return { rows: found ? [{ id: validId }] : [], rowCount: found ? 1 : 0 };
      }
      return { rows: [], rowCount: 1 };
    }),
  } as unknown as Pool;
  const store = new ConsoleStore(pool, "a".repeat(64));
  await expect(store.saveUtilityConnection("org-1", "bad-id")).rejects.toMatchObject({
    code: "invalid_connection",
  });
  await expect(
    store.saveUtilityConnection("org-1", "33333333-3333-4333-8333-333333333333"),
  ).rejects.toMatchObject({ code: "invalid_connection" });
  await store.saveUtilityConnection("org-1", validId);
  expect(queries.some((query) => query.sql.includes("utility_connection_id"))).toBe(true);
  expect(queries.findLast((q) => q.sql.includes("utility_connection_id"))?.params).toEqual([
    "org-1",
    validId,
  ]);
  await store.saveUtilityConnection("org-1", null);
  expect(queries.findLast((q) => q.sql.includes("utility_connection_id"))?.params).toEqual([
    "org-1",
    null,
  ]);
});
