import { expect, test } from "vitest";
import type { Finding, ModelUsage } from "../execution/contracts.ts";
import type { ModelConfig } from "./config.ts";
import {
  clusterConsensusFindings,
  inferModelFamily,
  permuteFilesForPass,
  runConsensusPasses,
  selectCrossFamilyJudge,
} from "./consensus.ts";

function modelConfig(provider: string, modelId: string): ModelConfig {
  return { provider, modelId, apiKey: "test-key" };
}

function finding(overrides: Partial<Finding> & Pick<Finding, "path" | "line" | "body">): Finding {
  return {
    severity: "medium",
    ...overrides,
  };
}

function usage(overrides: Partial<ModelUsage> = {}): ModelUsage {
  return {
    provider: "openai",
    model: "gpt-4o",
    resolvedModel: "gpt-4o-2024-08-06",
    inputTokens: 100,
    outputTokens: 50,
    cacheReadTokens: 20,
    cacheWriteTokens: 0,
    costUsd: 0.001234,
    ...overrides,
  };
}

test("permuteFilesForPass preserves order for pass 0, reverses for pass 1, and deterministically shuffles for pass >= 2", () => {
  const files = [
    { path: "src/a.ts", id: 1 },
    { path: "src/b.ts", id: 2 },
    { path: "src/c.ts", id: 3 },
    { path: "src/d.ts", id: 4 },
    { path: "src/e.ts", id: 5 },
  ];

  const pass0 = permuteFilesForPass(files, 0);
  expect(pass0).toEqual(files);
  expect(pass0).not.toBe(files);

  expect(permuteFilesForPass(files, -1)).toEqual(files);

  const pass1 = permuteFilesForPass(files, 1);
  expect(pass1.map((f) => f.path)).toEqual(["src/e.ts", "src/d.ts", "src/c.ts", "src/b.ts", "src/a.ts"]);

  const pass2First = permuteFilesForPass(files, 2);
  const pass2Second = permuteFilesForPass(files, 2);
  expect(pass2First).toEqual(pass2Second);
  expect(pass2First.map((f) => f.path).sort()).toEqual(files.map((f) => f.path).sort());
  expect(pass2First.map((f) => f.path)).not.toEqual(files.map((f) => f.path));

  const pass3 = permuteFilesForPass(files, 3);
  expect(pass3).toEqual(permuteFilesForPass(files, 3));
  expect(pass3.map((f) => f.path)).not.toEqual(pass2First.map((f) => f.path));
});

test("clusterConsensusFindings merges cross-pass matches and never double-counts same-pass duplicates", () => {
  const merged = clusterConsensusFindings([
    [
      finding({
        path: "./src/auth.ts",
        line: 10,
        category: "Security",
        severity: "medium",
        body: "Missing authorization check before reading tenant record.",
      }),
      finding({
        path: "src/auth.ts",
        line: 12,
        category: "security",
        severity: "low",
        body: "Tenant authorization check is absent here.",
      }),
    ],
    [
      finding({
        path: "src/auth.ts",
        line: 11,
        category: "security",
        severity: "high",
        title: "Missing tenant auth check",
        body: "Authorization check missing for tenant record lookup.",
      }),
    ],
  ]);

  expect(merged).toHaveLength(1);
  expect(merged[0]).toMatchObject({
    path: "src/auth.ts",
    line: 11,
    severity: "high",
    title: "Missing tenant auth check",
    agreementCount: 2,
  });
});

test("clusterConsensusFindings supports overlapping intervals and Jaccard body fallback", () => {
  const merged = clusterConsensusFindings([
    [
      finding({
        path: "src/worker.ts",
        startLine: 10,
        line: 20,
        category: "reliability",
        body: "Unhandled promise rejection drops retry scheduling permanently when worker restarts.",
      }),
    ],
    [
      finding({
        path: "src/worker.ts",
        line: 12,
        category: "concurrency",
        body: "Unhandled promise rejection drops retry scheduling when worker restarts.",
      }),
    ],
  ]);

  expect(merged).toHaveLength(1);
  expect(merged[0]?.agreementCount).toBe(2);

  const distinct = clusterConsensusFindings([
    [
      finding({
        path: "src/worker.ts",
        line: 10,
        category: "security",
        body: "Command injection via shell interpolation of branch name.",
      }),
    ],
    [
      finding({
        path: "src/worker.ts",
        line: 11,
        category: "performance",
        body: "Unbounded memory growth inside cache map eviction loop.",
      }),
    ],
  ]);

  expect(distinct).toHaveLength(2);
  expect(distinct.every((f) => f.agreementCount === 1)).toBe(true);
});

test("clusterConsensusFindings picks strongest representative and sorts deterministically", () => {
  const merged = clusterConsensusFindings([
    [
      finding({
        path: "src/b.ts",
        line: 5,
        severity: "medium",
        body: "Short body",
      }),
      finding({
        path: "src/a.ts",
        line: 30,
        severity: "low",
        body: "Single pass low finding",
      }),
      finding({
        path: "src/a.ts",
        line: 10,
        severity: "high",
        body: "Single pass high finding",
      }),
    ],
    [
      finding({
        path: "src/b.ts",
        line: 5,
        severity: "medium",
        body: "With fix:\n```suggestion\nconst ok = true;\n```",
      }),
    ],
    [
      finding({
        path: "src/b.ts",
        line: 5,
        severity: "medium",
        title: "Has title",
        body: "Longer body without a suggestion fence that should lose to the suggestion fence.",
      }),
    ],
  ]);

  expect(merged.map((f) => ({ path: f.path, line: f.line, agreementCount: f.agreementCount }))).toEqual([
    { path: "src/b.ts", line: 5, agreementCount: 3 },
    { path: "src/a.ts", line: 10, agreementCount: 1 },
    { path: "src/a.ts", line: 30, agreementCount: 1 },
  ]);
  expect(merged[0]?.body).toContain("```suggestion");
});

test("inferModelFamily and selectCrossFamilyJudge classify vendors including routed model ids", () => {
  expect(inferModelFamily(modelConfig("openrouter", "anthropic/claude-sonnet-4"))).toBe("anthropic");
  expect(inferModelFamily(modelConfig("azure", "gpt-4o"))).toBe("openai");
  expect(inferModelFamily(modelConfig("openai", "o3-mini"))).toBe("openai");
  expect(inferModelFamily(modelConfig("openrouter", "google/gemini-2.5-pro"))).toBe("google");
  expect(inferModelFamily(modelConfig("openrouter", "deepseek/deepseek-r1"))).toBe("deepseek");
  expect(inferModelFamily(modelConfig("x", "grok-3"))).toBe("xai");
  expect(inferModelFamily(modelConfig("together", "meta-llama/Llama-3.3-70B"))).toBe("meta");
  expect(inferModelFamily(modelConfig("dashscope", "qwen-max"))).toBe("qwen");
  expect(inferModelFamily(modelConfig("mistral", "codestral-latest"))).toBe("mistral");
  expect(inferModelFamily(modelConfig("CustomHost", "custom-model"))).toBe("customhost");
  expect(inferModelFamily(modelConfig("  ", "custom-model"))).toBe("unknown");

  const primary = modelConfig("anthropic", "claude-sonnet-4");
  const sameFamily = modelConfig("bedrock", "anthropic.claude-3-7-sonnet");
  const otherFamily = modelConfig("openai", "gpt-4o");
  expect(selectCrossFamilyJudge(primary, [sameFamily, otherFamily])).toBe(otherFamily);
  expect(selectCrossFamilyJudge(primary, [sameFamily])).toBeUndefined();
});

test("runConsensusPasses runs pass 0 directly when passCount is clamped to 1", async () => {
  const calls: number[] = [];
  const f = finding({ path: "src/a.ts", line: 1, body: "Issue" });
  const result = await runConsensusPasses({
    passCount: 0,
    runPass: async (index) => {
      calls.push(index);
      return {
        body: "Direct summary",
        findings: [f],
        partial: false,
        usage: usage(),
        toolEvidence: ["read:src/a.ts"],
      };
    },
  });

  expect(calls).toEqual([0]);
  expect(result).toEqual({
    body: "Direct summary",
    findings: [f],
    partial: false,
    usage: usage(),
    toolEvidence: ["read:src/a.ts"],
    passCount: 1,
    succeededCount: 1,
    receipts: [],
    candidateProvenance: [],
    degradedEvidence: false,
    evidenceDisagreements: {},
  });
});

test("runConsensusPasses drops unreceipted findings and produces identical results across all 6 completion orders", async () => {
  const { computeCandidateId } = await import("./evidence-receipts.ts");
  const supported = finding({
    path: "src/a.ts",
    line: 10,
    category: "reliability",
    body: "Verified bug body",
  });
  const unsupported = finding({
    path: "src/b.ts",
    line: 20,
    category: "security",
    body: "Unsupported finding without completed receipt",
  });
  const makeScope = (pass: number) => ({
    runId: "r1",
    headSha: "h1",
    bundleKey: "k1",
    pass,
    role: "review" as const,
    attempt: 1,
  });

  const orders = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ];
  const outputs = [];
  for (const order of orders) {
    const out = await runConsensusPasses({
      passCount: 3,
      runPass: async (index) => {
        const delayMs = order.indexOf(index) * 5;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        if (index === 0) {
          return {
            body: "Pass 0",
            findings: [supported, unsupported],
            partial: false,
            usage: null,
            toolEvidence: [],
            receipts: [{ scope: makeScope(0), callId: "call-0", turn: 0, spans: [], completed: true }],
            candidateProvenance: [
              { candidateId: computeCandidateId(supported), path: "src/a.ts", line: 10, receiptIds: ["call-0"] },
              { candidateId: computeCandidateId(unsupported), path: "src/b.ts", line: 20, receiptIds: ["missing"] },
            ],
          };
        }
        return {
          body: `Pass ${index}`,
          findings: [supported],
          partial: false,
          usage: null,
          toolEvidence: [],
          receipts: [
            { scope: makeScope(index), callId: `call-${index}`, turn: 0, spans: [], completed: true },
          ],
          candidateProvenance: [
            {
              candidateId: computeCandidateId(supported),
              path: "src/a.ts",
              line: 10,
              receiptIds: [`call-${index}`],
            },
          ],
        };
      },
    });
    outputs.push({
      findings: out.findings,
      provenance: out.candidateProvenance,
    });
  }

  expect(outputs[0]?.findings).toHaveLength(1);
  expect(outputs[0]?.findings[0]).toMatchObject({ path: "src/a.ts", line: 10, agreementCount: 3 });
  expect(outputs[0]?.provenance[0]?.receiptIds).toEqual(["call-0", "call-1", "call-2"]);
  for (const other of outputs.slice(1)) {
    expect(other).toEqual(outputs[0]);
  }
});

test("runConsensusPasses executes K >= 2 passes in parallel, merges outputs, and caps passCount at 3", async () => {
  const calls: number[] = [];
  const result = await runConsensusPasses({
    passCount: 5,
    runPass: async (index) => {
      calls.push(index);
      const evidence = Array.from({ length: 15 }, (_, i) => `ev-${index}-${i}`);
      return {
        body: index === 1 ? "Longer representative review summary." : "Short.",
        findings: [
          finding({
            path: "src/a.ts",
            line: 10 + (index === 2 ? 1 : 0),
            category: "security",
            body: `Pass ${index} finding`,
          }),
        ],
        partial: false,
        usage: usage({
          inputTokens: 100,
          outputTokens: 50,
          cacheReadTokens: 10,
          cacheWriteTokens: 5,
          costUsd: 0.001,
        }),
        toolEvidence: ["shared", ...evidence],
      };
    },
  });

  expect(calls).toEqual([0, 1, 2]);
  expect(result.passCount).toBe(3);
  expect(result.succeededCount).toBe(3);
  expect(result.partial).toBe(false);
  expect(result.body).toBe("Longer representative review summary.");
  expect(result.findings).toHaveLength(1);
  expect(result.findings[0]?.agreementCount).toBe(3);
  expect(result.usage).toMatchObject({
    inputTokens: 300,
    outputTokens: 150,
    cacheReadTokens: 30,
    cacheWriteTokens: 15,
    costUsd: 0.003,
  });
  expect(result.toolEvidence).toHaveLength(32);
  expect(result.toolEvidence[0]).toBe("shared");
});

test("runConsensusPasses tolerates partial pass failure and rethrows when all passes fail", async () => {
  const partialResult = await runConsensusPasses({
    passCount: 2,
    runPass: async (index) => {
      if (index === 1) throw new Error("boom");
      return {
        body: "Surviving summary",
        findings: [finding({ path: "src/x.ts", line: 4, body: "Surviving finding" })],
        partial: false,
        usage: usage({ costUsd: null }),
        toolEvidence: ["ev-0"],
      };
    },
  });

  expect(partialResult.passCount).toBe(2);
  expect(partialResult.succeededCount).toBe(1);
  expect(partialResult.partial).toBe(true);
  expect(partialResult.body).toBe("Surviving summary");
  expect(partialResult.findings[0]?.agreementCount).toBe(1);
  expect(partialResult.usage?.costUsd).toBeNull();

  const firstError = new Error("first failure");
  await expect(
    runConsensusPasses({
      passCount: 2,
      runPass: async (index) => {
        throw index === 0 ? firstError : new Error("second failure");
      },
    }),
  ).rejects.toBe(firstError);
});
