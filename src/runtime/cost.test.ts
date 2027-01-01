import { expect, test, vi } from "vitest";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { Pool, PoolClient } from "pg";
import type { Run, Snapshot } from "../execution/contracts.ts";
import { mergeUsage } from "./agent-loop.ts";
import { createGeneration } from "./generation.ts";
import { resolveModelCost, normalizePricing } from "./pricing.ts";
import { ExecutionStore } from "../execution/store.ts";

test("pricing resolution prefers configured rates, then known cost, then explicit map", () => {
  expect(normalizePricing({ inputPerMillion: -1, outputPerMillion: 1 })).toBeNull();
  expect(
    normalizePricing({
      inputPerMillion: 2,
      outputPerMillion: 10,
      cacheReadPerMillion: 0.5,
    }),
  ).toEqual({ input: 2, output: 10, cacheRead: 0.5, cacheWrite: 2 });
  expect(
    resolveModelCost("custom", "unknown-model", undefined, {
      inputPerMillion: 1,
      outputPerMillion: 2,
    }),
  ).toEqual({ input: 1, output: 2, cacheRead: 1, cacheWrite: 1 });
  expect(
    resolveModelCost("openai", "gpt-4o", {
      input: 2.5,
      output: 10,
      cacheRead: 1.25,
      cacheWrite: 2.5,
    }),
  ).toEqual({ input: 2.5, output: 10, cacheRead: 1.25, cacheWrite: 2.5 });
  expect(resolveModelCost("custom", "unknown-model", undefined)).toBeNull();
  expect(
    resolveModelCost("openai", "gpt-4o", { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }),
  ).toMatchObject({
    input: 2.5,
    output: 10,
  });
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

function response(costTotal = 0): AssistantMessage {
  return {
    role: "assistant",
    api: "openai-completions",
    provider: "custom",
    model: "fixture-model",
    responseModel: "resolved-model",
    content: [
      {
        type: "text",
        text: JSON.stringify({ summary: "Summary", findings: [] }),
      },
    ],
    stopReason: "stop",
    timestamp: Date.now(),
    usage: {
      input: 100,
      output: 30,
      cacheRead: 20,
      cacheWrite: 0,
      reasoning: 0,
      totalTokens: 150,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: costTotal },
    },
  } as AssistantMessage;
}

const baseConfig = {
  provider: "custom",
  modelId: "fixture-model",
  apiKey: "fixture-key",
  api: "openai-completions",
  baseUrl: "http://127.0.0.1:8000/v1",
  contextWindow: 32_000,
  maxTokens: 4096,
};

test("generation records costUsd from configured custom pricing without double-counting caches", async () => {
  const output = await createGeneration(
    {
      ...baseConfig,
      pricing: {
        inputPerMillion: 2,
        outputPerMillion: 10,
        cacheReadPerMillion: 0.5,
      },
    },
    async () => response(0),
  ).generate(run, snapshot, AbortSignal.timeout(1000));
  // (100*2 + 30*10 + 20*0.5 + 0*2) / 1e6
  expect(output.usage?.costUsd).toBeCloseTo(0.00051, 9);
});

test("generation reports null costUsd when custom model pricing is unavailable", async () => {
  const output = await createGeneration(baseConfig, async () => response(0)).generate(
    run,
    snapshot,
    AbortSignal.timeout(1000),
  );
  expect(output.usage?.costUsd).toBeNull();
  const unknownWithReported = await createGeneration(baseConfig, async () =>
    response(0.25),
  ).generate(run, snapshot, AbortSignal.timeout(1000));
  expect(unknownWithReported.usage?.costUsd).toBe(0.25);
});

test("mergeUsage aggregates costUsd and keeps unknown totals null", () => {
  const first = mergeUsage(
    null,
    {
      ...response(0),
      usage: {
        ...response(0).usage,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    },
    "custom",
    "fixture-model",
    { cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } },
  );
  const second = mergeUsage(
    first,
    {
      ...response(0),
      usage: {
        ...response(0).usage,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    },
    "custom",
    "fixture-model",
    { cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } },
  );
  expect(second.costUsd).toBeCloseTo((130 / 1_000_000) * 2, 9);
  const unknown = mergeUsage(first, response(0), "custom", "fixture-model");
  expect(unknown.costUsd).toBeNull();
});

function budgetPool(options: {
  repoBudget: string | null;
  orgBudget: string | null;
  spent: string;
  reserved?: string;
}) {
  const queries: { sql: string; params: unknown[] }[] = [];
  const client = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
      if (
        sql.includes("FROM strivon.console_repository cr") &&
        sql.includes("JOIN strivon.app_configuration c")
      ) {
        return {
          rows: [
            {
              org_id: "org-1",
              monthly_budget_usd: options.orgBudget,
              budget_policy: "hold",
              repo_budget: options.repoBudget,
              repo_policy: "hold",
            },
          ],
        };
      }
      if (sql.includes("FROM strivon.budget_reservation")) {
        return { rows: [{ spent: options.reserved ?? "0" }] };
      }
      if (sql.includes("SELECT COALESCE(sum(")) {
        return { rows: [{ spent: options.spent }] };
      }
      return { rows: [], rowCount: 1 };
    }),
    release: vi.fn(),
  } as unknown as PoolClient;
  const pool = {
    connect: vi.fn(async () => client),
  } as unknown as Pool;
  return { pool, queries };
}

test("checkBudgetCap holds a run when monthly spend reaches configured caps", async () => {
  const repoCase = budgetPool({ repoBudget: "10", orgBudget: "100", spent: "10.5" });
  const repoStore = new ExecutionStore(repoCase.pool);
  expect(await repoStore.checkBudgetCap(run)).toMatchObject({
    allowed: false,
    policy: "hold",
    limitUsd: 10,
    spentUsd: 10.5,
  });
  expect(repoCase.queries.some((query) => query.sql.includes("FOR UPDATE OF c, cr"))).toBe(true);

  const reservedCase = budgetPool({
    repoBudget: "10",
    orgBudget: "100",
    spent: "8.0",
    reserved: "2.25",
  });
  expect(await new ExecutionStore(reservedCase.pool).checkBudgetCap(run)).toMatchObject({
    allowed: false,
    policy: "hold",
    limitUsd: 10,
    spentUsd: 10.25,
  });

  const orgCase = budgetPool({ repoBudget: null, orgBudget: "25", spent: "24.99" });
  const orgStore = new ExecutionStore(orgCase.pool);
  expect(await orgStore.checkBudgetCap(run)).toMatchObject({ allowed: true, spentUsd: 24.99 });

  const noCap = budgetPool({ repoBudget: null, orgBudget: null, spent: "500" });
  expect(await new ExecutionStore(noCap.pool).checkBudgetCap(run)).toEqual({
    allowed: true,
    policy: "hold",
  });
});
