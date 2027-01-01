import { expect, test, vi } from "vitest";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { Run, Snapshot } from "../execution/contracts.ts";
import { createGeneration } from "./generation.ts";
import { parseRepoPolicyYaml } from "./repo-policy.ts";
import { computeConservativeAttemptBoundMicros, RunBudgetLedger } from "./run-budget-ledger.ts";

test("optional allowance zero declines compact and join before dispatch (Probe 6)", () => {
  const ledger = new RunBudgetLedger({
    capMicros: 200_000n,
    finalReserveMicros: 50_000n,
    finalReserveMs: 15_000,
    maxOptionalCalls: 0,
  });
  expect(
    ledger.admitAttempt({
      attemptId: "compact-1",
      phase: "compact",
      optional: true,
      nextBoundMicros: 5_000n,
      remainingMs: 60_000,
      estimatedMs: 5_000,
    }),
  ).toEqual({ allowed: false, reason: "optional_limit" });
  expect(
    ledger.admitAttempt({
      attemptId: "join-1",
      phase: "join",
      optional: true,
      nextBoundMicros: 5_000n,
      remainingMs: 60_000,
      estimatedMs: 5_000,
    }),
  ).toEqual({ allowed: false, reason: "optional_limit" });
});

test("replay overlap uses journal authority without double-counting restored checkpoints (Probe 7)", () => {
  // Prior journal 30,000 already includes restored 30,000. Adding 20,000 new yields 50,000 used.
  const ledger = new RunBudgetLedger({
    capMicros: 115_000n,
    finalReserveMicros: 50_000n,
    finalReserveMs: 15_000,
    maxOptionalCalls: 1,
    priorKnownMicros: 30_000n,
    priorAttemptIds: ["restored-b0"],
  });
  ledger.recordSettledAttempt("restored-b0", {
    phase: "review",
    status: "known",
    actualMicros: 30_000n,
  });
  ledger.recordSettledAttempt("new-b1", {
    phase: "review",
    status: "known",
    actualMicros: 20_000n,
  });
  expect(ledger.usedAndHeldMicros()).toBe(50_000n);
  expect(
    ledger.admitAttempt({
      attemptId: "join-1",
      phase: "join",
      optional: true,
      nextBoundMicros: 10_000n,
      remainingMs: 45_000,
      estimatedMs: 5_000,
    }),
  ).toEqual({ allowed: true, reservedMicros: 10_000n });
});

test("one microdollar beyond reserve rejects bounded attempt, verify may spend reserve, and uncertain keeps hold (Probe 8)", () => {
  const ledger = new RunBudgetLedger({
    capMicros: 70_001n,
    finalReserveMicros: 50_000n,
    finalReserveMs: 15_000,
    maxOptionalCalls: 1,
  });
  ledger.recordSettledAttempt("b0", {
    phase: "review",
    status: "known",
    actualMicros: 20_000n,
  });
  expect(
    ledger.admitAttempt({
      attemptId: "join-too-big",
      phase: "join",
      optional: true,
      nextBoundMicros: 2n,
      remainingMs: 45_000,
      estimatedMs: 5_000,
    }),
  ).toEqual({ allowed: false, reason: "budget" });

  // Final verify phase can consume its protected reserve and time window.
  expect(
    ledger.admitAttempt({
      attemptId: "verify-final",
      phase: "verify",
      optional: false,
      nextBoundMicros: 40_000n,
      remainingMs: 10_000,
      estimatedMs: 5_000,
    }),
  ).toEqual({ allowed: true, reservedMicros: 40_000n });

  // Uncertain timeout retains its hold and cannot release on repeated uncertain settlement.
  ledger.recordSettledAttempt("verify-final", {
    phase: "verify",
    status: "uncertain",
    actualMicros: null,
  });
  ledger.recordSettledAttempt("verify-final", {
    phase: "verify",
    status: "released",
    actualMicros: null,
  });
  expect(ledger.usedAndHeldMicros()).toBe(60_000n);
});

test("simultaneous compact and join racing for one optional slot grant exactly one", () => {
  const ledger = new RunBudgetLedger({
    capMicros: 200_000n,
    finalReserveMicros: 50_000n,
    finalReserveMs: 15_000,
    maxOptionalCalls: 1,
  });
  const compact = ledger.admitAttempt({
    attemptId: "compact-1",
    phase: "compact",
    optional: true,
    nextBoundMicros: 5_000n,
    remainingMs: 60_000,
    estimatedMs: 5_000,
  });
  const join = ledger.admitAttempt({
    attemptId: "join-1",
    phase: "join",
    optional: true,
    nextBoundMicros: 5_000n,
    remainingMs: 60_000,
    estimatedMs: 5_000,
  });
  expect(compact.allowed).toBe(true);
  expect(join).toEqual({ allowed: false, reason: "optional_limit" });
  expect(computeConservativeAttemptBoundMicros({ maxInputBytes: 10_000, maxOutputTokens: 512 })).toBeNull();
});

test("createGeneration skips joint review in shadow and enforce when maxOptionalCalls is zero (Probe 6)", async () => {
  const pad = Array.from({ length: 180 }, (_, i) => `+export const pad_${i} = ${i};`).join("\n");
  const producerCode = "export function fetchPage(): number | null { return 0; }\n";
  const callerCode = 'import { fetchPage } from "./producer";\nexport function run() { if (!fetchPage()) return "done"; return "more"; }\n';
  const snapshot: Snapshot = {
    headSha: "head",
    baseSha: "base",
    title: "Cross-file cursor change",
    body: "",
    state: "open",
    isFork: false,
    draft: false,
    files: [
      {
        path: "packages/api/producer.ts",
        patch: `@@ -1,1 +1,181 @@\n-export function fetchPage(): number | null { return null; }\n+export function fetchPage(): number | null { return 0; }\n${pad}`,
        changedLines: [1],
      },
      {
        path: "apps/web/caller.ts",
        patch: `@@ -1,2 +1,182 @@\n+import { fetchPage } from "../../packages/api/producer";\n+export function run() { if (!fetchPage()) return "done"; return "more"; }\n${pad}`,
        changedLines: [1, 2],
      },
    ],
    partial: false,
    trustedInstructions: "",
    repoPolicy: parseRepoPolicyYaml("verify_findings: false"),
    repoTools: {
      readFile: vi.fn(async (path: string) => ({
        ok: true as const,
        path,
        ref: "head" as const,
        refSha: "head",
        snapshotId: "head:head",
        totalLines: 2,
        startLine: 1,
        endLine: 2,
        rows: (path.includes("producer") ? producerCode : callerCode)
          .trimEnd()
          .split("\n")
          .map((text, idx) => ({ line: idx + 1, text })),
        truncated: false,
      })),
      searchCode: vi.fn(async () => ({
        ok: true as const,
        items: [{ path: "apps/web/caller.ts", fragment: "fetchPage" }],
        completeness: { status: "complete" as const },
      })),
      listDirectory: vi.fn(async () => ({
        ok: true as const,
        path: "",
        ref: "head" as const,
        refSha: "head",
        snapshotId: "head:head",
        entries: [],
        completeness: { status: "complete" as const },
      })),
    },
  };
  const run: Run = {
    id: "r-opt0",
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
    dedupeKey: "k-opt0",
    status: "running",
    output: null,
    attempts: 1,
  };

  for (const jointReviewMode of ["shadow", "enforce"] as const) {
    const traces: Array<{ event: string; payload: Record<string, unknown> }> = [];
    const complete = vi.fn(async () => ({
      role: "assistant",
      api: "openai-completions",
      provider: "custom",
      model: "fixture-model",
      responseModel: "fixture-model",
      content: [{ type: "text", text: JSON.stringify({ summary: "Reviewed bundle.", findings: [] }) }],
      stopReason: "stop",
      timestamp: Date.now(),
      usage: {
        input: 100,
        output: 20,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 120,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.001 },
      },
    }) as unknown as AssistantMessage);
    await createGeneration(
      {
        provider: "custom",
        modelId: "fixture-model",
        apiKey: "fixture-key",
        api: "openai-completions",
        baseUrl: "http://127.0.0.1:8000/v1",
        contextWindow: 32_000,
        maxTokens: 2_048,
      },
      complete,
      {
        jointReviewMode,
        maxJointChecks: 1,
        scheduler: {
          mode: "enforce",
          maxOptionalCalls: 0,
          maxRunMicros: "200000",
          finalReserveMicros: "50000",
        },
      },
    ).generate(
      run,
      { ...snapshot, trace: (event, payload) => traces.push({ event, payload }) },
      AbortSignal.timeout(5_000),
    );
    const joinEvents = traces.filter((t) => t.payload.stage === "joint_review");
    for (const ev of joinEvents) {
      expect(ev.payload.status).toBe("skipped");
      expect(ev.payload.reason).toBe("optional_limit");
    }
  }
});
