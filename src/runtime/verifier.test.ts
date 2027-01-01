import { expect, test, vi } from "vitest";
import type { AssistantMessage, Model, ToolCall } from "@earendil-works/pi-ai";
import type { Snapshot } from "../execution/contracts.ts";
import { buildCheckRunOutcome } from "../execution/orchestrator.ts";
import { confidenceAtLeast, parseRepoPolicyYaml } from "./repo-policy.ts";
import { reflectOnFindings } from "./verifier.ts";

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
  expect(degraded.findings).toEqual(original);
});
