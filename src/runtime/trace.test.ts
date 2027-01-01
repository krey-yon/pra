import { expect, test, vi } from "vitest";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { Pool } from "pg";
import type {
  RepoListResult,
  RepoReadResult,
  RepoSearchResult,
  Run,
  Snapshot,
} from "../execution/contracts.ts";
import { ConsoleQueries } from "../console/queries.ts";
import { ExecutionStore } from "../execution/store.ts";
import { createGeneration } from "./generation.ts";
import { reflectOnFindings } from "./verifier.ts";
import { sanitizeTracePayload } from "./trace.ts";

test("trace payloads are redacted, truncated array fields, and bounded to 1.5 KB", () => {
  const small = sanitizeTracePayload({
    tool: "search_code",
    target: "token ghp_secretValue123",
    count: 2,
  });
  expect(JSON.stringify(small)).not.toContain("ghp_secretValue123");
  expect(JSON.stringify(small)).toContain("redacted");
  const huge = sanitizeTracePayload({
    stage: "generation",
    details: "x".repeat(10_000),
    list: Array.from({ length: 100 }, (_, index) => `item-${index}`),
  });
  expect(Buffer.byteLength(JSON.stringify(huge), "utf8")).toBeLessThanOrEqual(1_500);
  expect(huge.truncated).toBe(true);
});

const run: Run = {
  id: "r",
  sourceHost: "github.com",
  installationId: 1,
  owner: "acme",
  repository: "repo",
  prNumber: 1,
  command: "ask",
  requestedHead: "head",
  headSha: "head",
  actor: null,
  question: "Why?",
  dedupeKey: "d",
  status: "running",
  output: null,
  attempts: 1,
};

function assistant(
  content: AssistantMessage["content"],
  stopReason: AssistantMessage["stopReason"] = "stop",
): AssistantMessage {
  return {
    role: "assistant",
    api: "openai-completions",
    provider: "custom",
    model: "fixture-model",
    responseModel: "fixture-model",
    content,
    stopReason,
    timestamp: Date.now(),
    usage: {
      input: 50,
      output: 10,
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: 0,
      totalTokens: 60,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  } as AssistantMessage;
}

test("generation emits redacted agent_turn and repo_tool_call events without raw file dumps", async () => {
  const events: { event: string; payload: Record<string, unknown> }[] = [];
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
    trace: (event, payload) => events.push({ event, payload }),
    repoTools: {
      readFile: vi.fn(async (): Promise<RepoReadResult> => ({
        ok: true,
        path: "src/a.ts",
        ref: "head",
        refSha: "head-sha",
        snapshotId: "head:head-sha",
        totalLines: 2,
        startLine: 1,
        endLine: 1,
        rows: [{ line: 1, text: "SECRET_FILE_CONTENT_MARKER" }],
        truncated: true,
      })),
      searchCode: vi.fn(async (): Promise<RepoSearchResult> => ({
        ok: true,
        items: [],
        completeness: { status: "unknown", reason: "gateway_does_not_report_completeness" },
      })),
      listDirectory: vi.fn(async (): Promise<RepoListResult> => ({
        ok: true,
        path: "",
        ref: "head",
        refSha: "head-sha",
        snapshotId: "head:head-sha",
        entries: [],
        completeness: { status: "unknown", reason: "gateway_does_not_report_completeness" },
      })),
    },
  };
  const complete = vi
    .fn()
    .mockResolvedValueOnce(
      assistant(
        [
          {
            type: "toolCall",
            id: "call-1",
            name: "read_file",
            arguments: { path: "src/a.ts", ref: "head", startLine: 1 },
          },
        ],
        "toolUse",
      ),
    )
    .mockResolvedValueOnce(assistant([{ type: "text", text: "Because the guard is missing." }]));
  const config = {
    provider: "custom",
    modelId: "fixture-model",
    apiKey: "fixture-key",
    api: "openai-completions",
    baseUrl: "http://127.0.0.1:8000/v1",
    contextWindow: 32_000,
    maxTokens: 4096,
  };
  const output = await createGeneration(config, complete).generate(
    run,
    snapshot,
    AbortSignal.timeout(1000),
  );
  expect(output.body).toContain("guard is missing");
  expect(events.map((entry) => entry.event)).toEqual([
    "usage_observed",
    "agent_turn",
    "repo_tool_call",
    "usage_observed",
    "agent_turn",
  ]);
  const toolEvent = events.find((entry) => entry.event === "repo_tool_call")!;
  expect(toolEvent.payload).toMatchObject({
    turn: 0,
    tool: "read_file",
    target: "src/a.ts",
    ok: true,
  });
  expect(JSON.stringify(events)).not.toContain("SECRET_FILE_CONTENT_MARKER");
  expect(JSON.stringify(events)).not.toContain("fixture-key");
  const stopTurn = events.at(-1)!;
  expect(stopTurn.payload).toMatchObject({
    turn: 1,
    stopReason: "stop",
    inputTokens: 50,
    outputTokens: 10,
  });
  for (const entry of events) {
    expect(Buffer.byteLength(JSON.stringify(entry.payload), "utf8")).toBeLessThanOrEqual(1_500);
  }
});

test("verifier emits dropped-finding decision logs and degraded status", async () => {
  const events: { event: string; payload: Record<string, unknown> }[] = [];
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
    trace: (event, payload) => events.push({ event, payload }),
  };
  const model = {
    id: "fixture-model",
    name: "fixture-model",
    provider: "custom",
    api: "openai-completions",
    baseUrl: "http://127.0.0.1:8000/v1",
    reasoning: false,
    input: ["text"],
    contextWindow: 32_000,
    maxTokens: 4096,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
  await reflectOnFindings({
    findings: [{ path: "src/a.ts", line: 2, body: "Speculative claim", severity: "high" }],
    snapshot,
    model: model as never,
    complete: async () =>
      assistant([
        {
          type: "text",
          text: JSON.stringify({
            decisions: [
              {
                index: 0,
                keep: false,
                evidence_status: "refuted",
                trigger_condition: "Guard exists",
                reason: "Guard is checked in caller",
              },
            ],
          }),
        },
      ]),
    signal: AbortSignal.timeout(1000),
  });
  const decision = events.find((entry) => entry.event === "verifier_decision")!;
  expect(decision.payload).toMatchObject({
    degraded: false,
    candidates: 1,
    kept: 0,
    dropped: 1,
    droppedFindings: [
      {
        path: "src/a.ts",
        line: 2,
        reason: "Guard is checked in caller",
        evidenceStatus: "refuted",
      },
    ],
  });
});

test("store recordRunEvent filters unknown events and sanitizes known payloads", async () => {
  const queries: { sql: string; params: unknown[] }[] = [];
  const pool = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      return { rows: [], rowCount: 1 };
    }),
  } as unknown as Pool;
  const store = new ExecutionStore(pool);
  await store.recordRunEvent("run-1", "lifecycle_custom", { ok: true });
  expect(queries).toHaveLength(0);
  await store.recordRunEvent("run-1", "agent_turn", {
    turn: 0,
    stopReason: "stop",
    prompt: "ghp_leakyToken999 " + "x".repeat(4_000),
  });
  expect(queries).toHaveLength(1);
  expect(queries[0]?.sql).toContain("INSERT INTO strivon.run_event");
  const serialized = JSON.stringify(queries[0]?.params[2]);
  expect(serialized).not.toContain("ghp_leakyToken999");
  expect(Buffer.byteLength(serialized, "utf8")).toBeLessThanOrEqual(1_500);
});

test("ConsoleQueries.runTimeline maps scoped ordered events and validates runId", async () => {
  const queries: { sql: string; params: unknown[] }[] = [];
  const pool = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      return {
        rows: [
          {
            sequence: "3",
            event: "agent_turn",
            occurred_at: new Date("2026-01-01T00:00:00.000Z"),
            payload: { turn: 0, stopReason: "stop" },
          },
        ],
        rowCount: 1,
      };
    }),
  } as unknown as Pool;
  const queriesModel = new ConsoleQueries(pool);
  expect(await queriesModel.runTimeline("org-1", "not-a-run")).toEqual([]);
  expect(queries).toHaveLength(0);
  const events = await queriesModel.runTimeline("org-1", "11111111-1111-4111-8111-111111111111");
  expect(events).toEqual([
    {
      sequence: 3,
      event: "agent_turn",
      occurredAt: "2026-01-01T00:00:00.000Z",
      payload: { turn: 0, stopReason: "stop" },
    },
  ]);
  expect(queries[0]?.sql).toContain("ORDER BY e.sequence ASC");
  expect(queries[0]?.params).toEqual(["org-1", "11111111-1111-4111-8111-111111111111", 500]);
});
