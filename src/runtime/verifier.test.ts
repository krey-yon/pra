import { expect, test, vi } from "vitest";
import type { AssistantMessage, Model, ToolCall } from "@earendil-works/pi-ai";
import type { Snapshot } from "../execution/contracts.ts";
import { buildCheckRunOutcome } from "../execution/orchestrator.ts";
import { EvidenceLedger } from "./evidence-ledger.ts";
import { confidenceAtLeast, parseRepoPolicyYaml } from "./repo-policy.ts";
import { reflectOnFindings, verifyCitationsDeterministically } from "./verifier.ts";

const model: Model<"openai-completions"> = {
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
      input: 10,
      output: 5,
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: 0,
      totalTokens: 15,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  } as AssistantMessage;
}

const snapshot: Snapshot = {
  headSha: "head",
  baseSha: "base",
  title: "Change",
  body: "",
  state: "open",
  isFork: false,
  draft: false,
  files: [{ path: "src/a.ts", patch: "@@ -1 +1 @@\n+callMissingGuard()", changedLines: [1] }],
  partial: false,
  trustedInstructions: "",
};

test("min_confidence policy parses and gates blocking confidence", () => {
  const policy = parseRepoPolicyYaml("fail_on: high\nmin_confidence: high\n");
  expect(policy.minConfidence).toBe("high");
  expect(confidenceAtLeast(undefined, "low")).toBe(true);
  expect(confidenceAtLeast(undefined, "high")).toBe(false);
  expect(confidenceAtLeast("medium", "high")).toBe(false);
  expect(confidenceAtLeast("high", "high")).toBe(true);
});

test("blocking check run outcome respects min_confidence gating", () => {
  const output = {
    body: "Review",
    findings: [
      {
        path: "src/a.ts",
        line: 1,
        body: "Possible bug",
        severity: "high" as const,
        confidence: "low" as const,
      },
    ],
    partial: false,
    usage: null,
  };
  const basePolicy = {
    ignorePatterns: [],
    extraInstructions: "",
    maxFindings: 20,
    minSeverity: "low" as const,
    failOnSeverity: "high" as const,
    verifyFindings: true,
    enableSuggestions: true,
  };
  expect(buildCheckRunOutcome(output).conclusion).toBe("success");
  expect(buildCheckRunOutcome(output, { ...basePolicy, minConfidence: "high" }).conclusion).toBe(
    "success",
  );
  expect(
    buildCheckRunOutcome(
      { ...output, findings: [{ ...output.findings[0]!, confidence: "high" }] },
      { ...basePolicy, minConfidence: "high" },
    ).conclusion,
  ).toBe("failure");
});

test("critic uses bounded repo tools for disputed findings and records confidence", async () => {
  const readFile = vi.fn(async () => ({
    ok: true as const,
    path: "src/a.ts",
    ref: "head" as const,
    refSha: "head-sha",
    snapshotId: "head:head-sha",
    totalLines: 10,
    startLine: 1,
    endLine: 1,
    rows: [{ line: 1, text: "function exists() {}" }],
    truncated: true,
  }));
  const toolCall: ToolCall = {
    type: "toolCall",
    id: "call-1",
    name: "read_file",
    arguments: { path: "src/a.ts", ref: "head", startLine: 1 },
  };
  const complete = vi
    .fn()
    .mockResolvedValueOnce(assistant([toolCall], "toolUse"))
    .mockResolvedValueOnce(
      assistant([
        {
          type: "text",
          text: JSON.stringify({
            decisions: [
              {
                index: 0,
                keep: true,
                evidence_status: "confirmed",
                trigger_condition: "Unknown callee throws",
                severity: "high",
                confidence: "high",
                reason: "Verified caller",
              },
            ],
          }),
        },
      ]),
    );
  const result = await reflectOnFindings({
    findings: [{ path: "src/a.ts", line: 1, body: "Missing guard", severity: "medium" }],
    snapshot: {
      ...snapshot,
      repoTools: {
        readFile,
        searchCode: vi.fn(async () => ({
          ok: true as const,
          items: [],
          completeness: {
            status: "unknown" as const,
            reason: "gateway_does_not_report_completeness",
          },
        })),
        listDirectory: vi.fn(async () => ({
          ok: true as const,
          path: "",
          ref: "head" as const,
          refSha: "head-sha",
          snapshotId: "head:head-sha",
          entries: [],
          completeness: {
            status: "unknown" as const,
            reason: "gateway_does_not_report_completeness",
          },
        })),
      },
    },
    model,
    complete,
    signal: AbortSignal.timeout(2_000),
  });
  expect(readFile).toHaveBeenCalledTimes(1);
  expect(result.status).toBe("applied");
  expect(result.degraded).toBe(false);
  expect(result.findings[0]).toMatchObject({ severity: "high", confidence: "high" });
  expect(result.usageDelta?.inputTokens).toBe(20);
  const firstOptions = complete.mock.calls[0]?.[2] as {
    sessionId?: string;
    cacheRetention?: string;
  };
  const secondOptions = complete.mock.calls[1]?.[2] as {
    maxRetries?: number;
    sessionId?: string;
    cacheRetention?: string;
  };
  expect(firstOptions.sessionId).toBe("head:verify");
  expect(firstOptions.cacheRetention).toBe("short");
  expect(secondOptions.sessionId).toBe("head:verify");
  expect(secondOptions.cacheRetention).toBe("short");
  expect(secondOptions.maxRetries).toBe(0);
});

test("malformed verifier JSON retries once and logs degraded when still invalid", async () => {
  const complete = vi
    .fn()
    .mockResolvedValueOnce(assistant([{ type: "text", text: "not-json" }]))
    .mockResolvedValueOnce(
      assistant([
        {
          type: "text",
          text: JSON.stringify({
            decisions: [
              { index: 0, keep: true, evidence_status: "confirmed", confidence: "medium" },
            ],
          }),
        },
      ]),
    );
  const recovered = await reflectOnFindings({
    findings: [{ path: "src/a.ts", line: 1, body: "Bug", severity: "high" }],
    snapshot,
    model,
    complete,
    sessionId: "acme/app#42:head:verify",
    signal: AbortSignal.timeout(2_000),
  });
  expect(complete).toHaveBeenCalledTimes(2);
  expect(recovered.status).toBe("applied");
  expect(recovered.findings[0]?.confidence).toBe("medium");
  const repairOptions = complete.mock.calls[0]?.[2] as {
    sessionId?: string;
    cacheRetention?: string;
  };
  expect(repairOptions.sessionId).toBe("acme/app#42:head:verify");
  expect(repairOptions.cacheRetention).toBe("short");

  const brokenComplete = vi.fn().mockResolvedValue(assistant([{ type: "text", text: "{broken" }]));
  const original = [{ path: "src/a.ts", line: 1, body: "Bug", severity: "high" as const }];
  const degraded = await reflectOnFindings({
    findings: original,
    snapshot,
    model,
    complete: brokenComplete,
    signal: AbortSignal.timeout(2_000),
  });
  expect(brokenComplete).toHaveBeenCalledTimes(2);
  expect(degraded.status).toBe("degraded");
  expect(degraded.degraded).toBe(true);
  expect(degraded.findings).toEqual(
    original.map((f) => ({
      ...f,
      issueId: expect.any(String),
      origin: "model",
      verificationDecision: "unavailable",
    })),
  );
  expect(degraded.claimReviews).toEqual([
    expect.objectContaining({
      decision: "unavailable",
      reasonCode: "verifier_malformed_output",
    }),
  ]);
});

test("verifier receives trusted conventions, impact summary, prior findings, and prior review comments", async () => {
  let capturedPrompt = "";
  const complete = vi.fn(async (_m: unknown, ctx: { messages: Array<{ content: unknown }> }) => {
    capturedPrompt = String(ctx.messages[0]?.content ?? "");
    return assistant([
      {
        type: "text",
        text: JSON.stringify({
          decisions: [
            {
              index: 0,
              keep: true,
              evidence_status: "confirmed",
              trigger_condition: "Missing tenant filter on lookup",
              confidence: "high",
            },
          ],
        }),
      },
    ]);
  });

  const richSnapshot: Snapshot = {
    ...snapshot,
    trustedInstructions: "Always require tenantId on queries.",
    impactSummary: "chargeCustomer is called from src/api/checkout.ts",
    memory: {
      repoRules: [],
      prFindings: Array.from({ length: 22 }, (_, i) => ({
        fingerprint: `fp-${i}`,
        path: "src/a.ts",
        line: i + 1,
        severity: "medium" as const,
        body: `Prior finding ${i}`,
        status: "open" as const,
        headSha: "prev",
      })),
    },
    priorReviewComments: Array.from({ length: 18 }, (_, i) => ({
      id: i + 1,
      author: "alice",
      isBot: false,
      path: "src/a.ts",
      line: i + 1,
      body: `Review comment ${i}`,
    })),
  };

  await reflectOnFindings({
    findings: [{ path: "src/a.ts", line: 1, body: "Missing tenant check", severity: "high" }],
    snapshot: richSnapshot,
    model,
    complete,
    signal: AbortSignal.timeout(2_000),
  });

  expect(capturedPrompt).toContain("<trusted_repo_conventions>");
  expect(capturedPrompt).toContain("Always require tenantId on queries.");
  expect(capturedPrompt).toContain("<change_impact_summary>");
  expect(capturedPrompt).toContain("src/api/checkout.ts");
  expect(capturedPrompt).toContain("<prior_pr_findings>");
  expect(capturedPrompt).toContain("Prior finding 19");
  expect(capturedPrompt).not.toContain("Prior finding 20");
  expect(capturedPrompt).toContain("<prior_review_comments>");
  expect(capturedPrompt).toContain("Review comment 17");
  expect(capturedPrompt).not.toContain("Review comment 2\n");
});

test("missing candidate index triggers repair retry and degrades when still incomplete", async () => {
  const candidates = [
    { path: "src/a.ts", line: 1, body: "Finding zero", severity: "high" as const },
    { path: "src/a.ts", line: 2, body: "Finding one", severity: "medium" as const },
  ];

  // First response omits index 1; repair response includes both indices.
  const recoveredComplete = vi
    .fn()
    .mockResolvedValueOnce(
      assistant([
        {
          type: "text",
          text: JSON.stringify({
            decisions: [{ index: 0, keep: true, evidence_status: "confirmed" }],
          }),
        },
      ]),
    )
    .mockResolvedValueOnce(
      assistant([
        {
          type: "text",
          text: JSON.stringify({
            decisions: [
              { index: 0, keep: true, evidence_status: "confirmed" },
              {
                index: 1,
                keep: false,
                evidence_status: "refuted",
                rejection_code: "guarded",
                reason: "Already guarded above",
              },
            ],
          }),
        },
      ]),
    );

  const traceEvents: Array<{ event: string; payload: Record<string, unknown> }> = [];
  const recovered = await reflectOnFindings({
    findings: candidates,
    snapshot: { ...snapshot, trace: (event, payload) => traceEvents.push({ event, payload }) },
    model,
    complete: recoveredComplete,
    signal: AbortSignal.timeout(2_000),
  });
  expect(recoveredComplete).toHaveBeenCalledTimes(2);
  expect(recovered.status).toBe("applied");
  expect(recovered.degraded).toBe(false);
  expect(recovered.droppedCount).toBe(1);
  expect(traceEvents.find((e) => e.event === "verifier_decision")?.payload).toMatchObject({
    degraded: false,
    dropped: 1,
    droppedFindings: [
      {
        path: "src/a.ts",
        line: 2,
        reason: "Already guarded above",
        evidenceStatus: "refuted",
        rejectionCode: "guarded",
      },
    ],
  });

  // Still missing index 1 after repair -> degraded, never falsely applied.
  const stillMissingComplete = vi.fn().mockResolvedValue(
    assistant([
      {
        type: "text",
        text: JSON.stringify({
          decisions: [{ index: 0, keep: true, evidence_status: "confirmed" }],
        }),
      },
    ]),
  );
  const degraded = await reflectOnFindings({
    findings: candidates,
    snapshot,
    model,
    complete: stillMissingComplete,
    signal: AbortSignal.timeout(2_000),
  });
  expect(stillMissingComplete).toHaveBeenCalledTimes(2);
  expect(degraded.status).toBe("degraded");
  expect(degraded.degraded).toBe(true);
  expect(degraded.findings).toEqual(
    candidates.map((f) => ({
      ...f,
      issueId: expect.any(String),
      origin: "model",
      verificationDecision: "unavailable",
    })),
  );
  expect(degraded.claimReviews.every((r) => r.decision === "unavailable")).toBe(true);
});

test("verifyCitationsDeterministically ignores backticked API URL paths and unknown extensions", () => {
  const res = verifyCitationsDeterministically(
    [
      {
        path: "src/a.ts",
        line: 1,
        severity: "medium",
        body: "Request to `api/v1/users.json` and `https://example.com/hook.ts` and `v1/payload.customext` lacks timeout.",
      },
      {
        path: "src/a.ts",
        line: 1,
        severity: "high",
        body: "Missing check in `src/imaginary/missing.ts`.",
      },
    ],
    snapshot,
    [],
  );

  expect(res.droppedCount).toBe(1);
  expect(res.findings).toHaveLength(1);
  expect(res.findings[0]?.body).toContain("api/v1/users.json");
});

test("verifyCitationsDeterministically enforces EvidenceLedger coverage independent of verifyFindings", () => {
  const ledger = new EvidenceLedger(snapshot.headSha);
  ledger.recordDiffFiles(snapshot.files, snapshot.headSha);

  const res = verifyCitationsDeterministically(
    [
      {
        path: "src/a.ts",
        line: 1,
        severity: "high",
        body: "Missing guard on changed line.",
      },
      {
        path: "src/b.ts",
        line: 10,
        severity: "medium",
        anchorScope: "file",
        body: "Out-of-diff finding without delivered head read.",
      },
      {
        path: "src/a.ts",
        line: 1,
        severity: "low",
        body: "See caller in src/c.ts:5 which was never read.",
      },
    ],
    {
      ...snapshot,
      repoPolicy: parseRepoPolicyYaml("verify_findings: false"),
    },
    ["src/b.ts listed by search_code"],
    ledger,
  );

  expect(res.droppedCount).toBe(2);
  expect(res.findings).toEqual([
    {
      path: "src/a.ts",
      line: 1,
      severity: "high",
      body: "Missing guard on changed line.",
    },
  ]);
});

test("reflectOnFindings records verifier read_file outcomes into evidenceLedger", async () => {
  const ledger = new EvidenceLedger("head-sha");
  const readFile = vi.fn(async () => ({
    ok: true as const,
    path: "src/extra.ts",
    ref: "head" as const,
    refSha: "head-sha",
    snapshotId: "head:head-sha",
    totalLines: 10,
    startLine: 7,
    endLine: 7,
    rows: [{ line: 7, text: "if (!ok) throw new Error('boom');" }],
    truncated: true,
  }));
  const complete = vi
    .fn()
    .mockResolvedValueOnce(
      assistant(
        [
          {
            type: "toolCall",
            id: "verify-read-1",
            name: "read_file",
            arguments: { path: "src/extra.ts", ref: "head", startLine: 7, endLine: 7 },
          },
        ],
        "toolUse",
      ),
    )
    .mockResolvedValueOnce(
      assistant([
        {
          type: "text",
          text: JSON.stringify({
            decisions: [
              {
                index: 0,
                keep: true,
                evidence_status: "confirmed",
                trigger_condition: "Throws on empty input",
                confidence: "high",
              },
            ],
          }),
        },
      ]),
    );

  const result = await reflectOnFindings({
    findings: [{ path: "src/a.ts", line: 1, body: "Missing guard", severity: "medium" }],
    snapshot: {
      ...snapshot,
      headSha: "head-sha",
      repoTools: {
        readFile,
        searchCode: vi.fn(async () => ({
          ok: true as const,
          items: [],
          completeness: {
            status: "unknown" as const,
            reason: "gateway_does_not_report_completeness",
          },
        })),
        listDirectory: vi.fn(async () => ({
          ok: true as const,
          path: "",
          ref: "head" as const,
          refSha: "head-sha",
          snapshotId: "head:head-sha",
          entries: [],
          completeness: {
            status: "unknown" as const,
            reason: "gateway_does_not_report_completeness",
          },
        })),
      },
    },
    evidenceLedger: ledger,
    model,
    complete,
    signal: AbortSignal.timeout(2_000),
  });

  expect(result.status).toBe("applied");
  expect(readFile).toHaveBeenCalledTimes(1);
  expect(ledger.covers("src/extra.ts", 7)).toEqual({ ok: true });
});

test("cross-family judgeModel and judgeComplete handle verification instead of primary model", async () => {
  const judgeModel: Model<"anthropic-messages"> = {
    id: "claude-sonnet-fixture",
    name: "claude-sonnet-fixture",
    provider: "anthropic",
    api: "anthropic-messages",
    baseUrl: "http://127.0.0.1:8001/v1",
    reasoning: false,
    input: ["text"],
    contextWindow: 32_000,
    maxTokens: 2048,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
  const primaryComplete = vi.fn(async () => {
    throw new Error("primary model must not be called for judge verification");
  });
  const judgeComplete = vi.fn(async (activeModel: Model<string>) =>
    assistant([
      {
        type: "text",
        text: JSON.stringify({
          decisions: [
            {
              index: 0,
              keep: true,
              evidence_status: "confirmed",
              trigger_condition: "Null input throws",
              confidence: "high",
              confidence_score: 91,
              reason: `${activeModel.id} confirmed`,
            },
          ],
        }),
      },
    ]),
  );

  const result = await reflectOnFindings({
    findings: [{ path: "src/a.ts", line: 1, body: "Missing guard", severity: "high" }],
    snapshot,
    model,
    complete: primaryComplete,
    judgeModel,
    judgeComplete,
    signal: AbortSignal.timeout(2_000),
  });

  expect(primaryComplete).not.toHaveBeenCalled();
  expect(judgeComplete).toHaveBeenCalledTimes(1);
  expect(judgeComplete.mock.calls[0]?.[0]).toBe(judgeModel);
  expect(result.status).toBe("applied");
  expect(result.findings[0]).toMatchObject({ confidence: "high", confidenceScore: 91 });
  expect(result.usageDelta).toMatchObject({
    provider: "anthropic",
    model: "claude-sonnet-fixture",
  });
});

test("hydrated_evidence embeds numbered ±6 lines from diff hunks and delivered read envelopes", async () => {
  let capturedPrompt = "";
  const complete = vi.fn(async (_m: unknown, ctx: { messages: Array<{ content: unknown }> }) => {
    capturedPrompt = String(ctx.messages[0]?.content ?? "");
    return assistant([
      {
        type: "text",
        text: JSON.stringify({
          decisions: [
            { index: 0, keep: true, evidence_status: "confirmed", confidence_score: 88 },
            { index: 1, keep: true, evidence_status: "confirmed", confidence_score: 84 },
          ],
        }),
      },
    ]);
  });

  const patchLines = Array.from({ length: 20 }, (_, i) => `+const line${i + 1} = ${i + 1};`);
  const diffSnapshot: Snapshot = {
    ...snapshot,
    files: [
      {
        path: "src/a.ts",
        patch: `@@ -1,1 +1,20 @@\n${patchLines.join("\n")}`,
        changedLines: Array.from({ length: 20 }, (_, i) => i + 1),
      },
    ],
  };

  const readEnvelope = [
    '<tool_output trust="untrusted">',
    JSON.stringify({
      tool: "read_file",
      source: { path: "src/b.ts", ref: "head", refSha: "head", snapshotId: "head:head" },
      completeness: { status: "complete" },
      payload: {
        kind: "read",
        totalLines: 30,
        startLine: 1,
        endLine: 30,
        lines: Array.from({ length: 30 }, (_, i) => `${String(i + 1).padStart(4)} | export const b${i + 1} = ${i + 1};`),
      },
    }),
    "</tool_output>",
  ].join("\n");

  await reflectOnFindings({
    findings: [
      { path: "src/a.ts", line: 10, body: "Issue in diff", severity: "high" },
      { path: "src/b.ts", line: 20, body: "Issue in read envelope", severity: "medium", anchorScope: "file" },
    ],
    snapshot: diffSnapshot,
    toolEvidence: [readEnvelope],
    model,
    complete,
    signal: AbortSignal.timeout(2_000),
  });

  expect(capturedPrompt).toContain("<hydrated_evidence>");
  expect(capturedPrompt).toContain("</hydrated_evidence>");
  const hydratedStart = capturedPrompt.indexOf("<hydrated_evidence>");
  const hydratedEnd = capturedPrompt.indexOf("</hydrated_evidence>");
  const hydrated = capturedPrompt.slice(hydratedStart, hydratedEnd);

  // src/a.ts anchored at 10 -> includes 4..16, excludes 3 and 17.
  expect(hydrated).toContain("4 | const line4 = 4;");
  expect(hydrated).toContain("10 | const line10 = 10;");
  expect(hydrated).toContain("16 | const line16 = 16;");
  expect(hydrated).not.toContain("3 | const line3 = 3;");
  expect(hydrated).not.toContain("17 | const line17 = 17;");

  // src/b.ts anchored at 20 -> includes 14..26, excludes 13 and 27.
  expect(hydrated).toContain("14 | export const b14 = 14;");
  expect(hydrated).toContain("20 | export const b20 = 20;");
  expect(hydrated).toContain("26 | export const b26 = 26;");
  expect(hydrated).not.toContain("13 | export const b13 = 13;");
  expect(hydrated).not.toContain("27 | export const b27 = 27;");
});

test("confidence_score gates findings at 80 by default and respects minConfidenceScore fallback mapping", async () => {
  const traceEvents: Array<{ event: string; payload: Record<string, unknown> }> = [];
  const scoreComplete = vi.fn(async () =>
    assistant([
      {
        type: "text",
        text: JSON.stringify({
          decisions: [
            {
              index: 0,
              keep: true,
              evidence_status: "confirmed",
              confidence_score: 79,
              reason: "Slightly uncertain",
            },
            {
              index: 1,
              keep: true,
              evidence_status: "confirmed",
              confidence_score: 80,
              reason: "Just meets threshold",
            },
          ],
        }),
      },
    ]),
  );

  const defaultGate = await reflectOnFindings({
    findings: [
      { path: "src/a.ts", line: 1, body: "Borderline low", severity: "medium" },
      { path: "src/a.ts", line: 1, body: "Borderline pass", severity: "high" },
    ],
    snapshot: { ...snapshot, trace: (event, payload) => traceEvents.push({ event, payload }) },
    model,
    complete: scoreComplete,
    signal: AbortSignal.timeout(2_000),
  });

  expect(defaultGate.droppedCount).toBe(1);
  expect(defaultGate.findings).toHaveLength(1);
  expect(defaultGate.findings[0]).toMatchObject({
    body: "Borderline pass",
    confidenceScore: 80,
  });
  expect(traceEvents.find((e) => e.event === "verifier_decision")?.payload).toMatchObject({
    dropped: 1,
    droppedFindings: [
      {
        path: "src/a.ts",
        line: 1,
        rejectionCode: "low_confidence",
      },
    ],
  });

  const policyTrace: Array<{ event: string; payload: Record<string, unknown> }> = [];
  const policyComplete = vi.fn(async () =>
    assistant([
      {
        type: "text",
        text: JSON.stringify({
          decisions: [
            { index: 0, keep: true, evidence_status: "confirmed", confidence: "medium" },
            { index: 1, keep: true, evidence_status: "confirmed", confidence: "high" },
          ],
        }),
      },
    ]),
  );

  const policyGate = await reflectOnFindings({
    findings: [
      { path: "src/a.ts", line: 1, body: "Medium mapped to 75", severity: "medium" },
      { path: "src/a.ts", line: 1, body: "High mapped to 90", severity: "high" },
    ],
    snapshot: { ...snapshot, trace: (event, payload) => policyTrace.push({ event, payload }) },
    model,
    complete: policyComplete,
    minConfidenceScore: 85,
    signal: AbortSignal.timeout(2_000),
  });

  expect(policyGate.droppedCount).toBe(1);
  expect(policyGate.findings).toHaveLength(1);
  expect(policyGate.findings[0]).toMatchObject({
    body: "High mapped to 90",
    confidence: "high",
  });
  expect(policyGate.findings[0]?.confidenceScore).toBeUndefined();
  expect(policyTrace.find((e) => e.event === "verifier_decision")?.payload).toMatchObject({
    dropped: 1,
    droppedFindings: [
      {
        rejectionCode: "low_confidence",
      },
    ],
  });
});

test("agreementCount greater than 1 is included in verifier candidates prompt", async () => {
  let capturedPrompt = "";
  const complete = vi.fn(async (_m: unknown, ctx: { messages: Array<{ content: unknown }> }) => {
    capturedPrompt = String(ctx.messages[0]?.content ?? "");
    return assistant([
      {
        type: "text",
        text: JSON.stringify({
          decisions: [
            { index: 0, keep: true, evidence_status: "confirmed" },
            { index: 1, keep: true, evidence_status: "confirmed" },
          ],
        }),
      },
    ]);
  });

  await reflectOnFindings({
    findings: [
      { path: "src/a.ts", line: 1, body: "Agreed finding", severity: "high", agreementCount: 2 },
      { path: "src/a.ts", line: 1, body: "Single-pass finding", severity: "low", agreementCount: 1 },
    ],
    snapshot,
    model,
    complete,
    signal: AbortSignal.timeout(2_000),
  });

  const match = /<candidates>\n([\s\S]*?)\n<\/candidates>/.exec(capturedPrompt);
  expect(match).not.toBeNull();
  const candidates = JSON.parse(match![1]!) as Array<Record<string, unknown>>;
  expect(candidates[0]?.agreementCount).toBe(2);
  expect(candidates[1]).not.toHaveProperty("agreementCount");
});

test("reflectOnFindings emits per-claim ClaimReview records for confirmed, refuted, and unavailable outcomes", async () => {
  const mixedComplete = vi.fn(async () =>
    assistant([
      {
        type: "text",
        text: JSON.stringify({
          decisions: [
            { index: 0, keep: true, evidence_status: "confirmed", confidence: "high" },
            { index: 1, keep: false, rejection_code: "guarded", reason: "Caller already checks" },
          ],
        }),
      },
    ]),
  );
  const mixed = await reflectOnFindings({
    findings: [
      { path: "src/a.ts", line: 1, body: "Confirmed issue", severity: "high" },
      { path: "src/a.ts", line: 2, body: "Refuted issue", severity: "medium" },
    ],
    snapshot,
    model,
    complete: mixedComplete,
    signal: AbortSignal.timeout(2_000),
  });
  expect(mixed.findings).toHaveLength(1);
  expect(mixed.findings[0]).toMatchObject({
    origin: "model",
    verificationDecision: "confirmed",
  });
  expect(mixed.claimReviews).toHaveLength(2);
  expect(mixed.claimReviews[0]).toMatchObject({
    head: "head",
    origin: "model",
    decision: "confirmed",
    reasonCode: "confirmed",
  });
  expect(mixed.claimReviews[1]).toMatchObject({
    head: "head",
    origin: "model",
    decision: "refuted",
    reasonCode: "guarded",
    notice: "silent",
  });

  const malformedComplete = vi.fn(async () =>
    assistant([{ type: "text", text: "not json at all" }]),
  );
  const degraded = await reflectOnFindings({
    findings: [{ path: "src/a.ts", line: 1, body: "Unverified issue", severity: "high" }],
    snapshot,
    model,
    complete: malformedComplete,
    signal: AbortSignal.timeout(2_000),
  });
  expect(degraded.degraded).toBe(true);
  expect(degraded.findings[0]?.verificationDecision).toBe("unavailable");
  expect(degraded.claimReviews).toHaveLength(1);
  expect(degraded.claimReviews[0]).toMatchObject({
    decision: "unavailable",
    reasonCode: "verifier_malformed_output",
  });
});
