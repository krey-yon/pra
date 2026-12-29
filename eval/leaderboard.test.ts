import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import type { EvalCase } from "./fixtures.ts";
import {
  computeAnchorCompliance,
  createLeaderboardEntry,
  parseMatrixSpec,
  readLeaderboard,
  writeLeaderboard,
} from "./leaderboard.ts";
import { gradeWithRubric, scoreCaseWithRubric, summarizeEval } from "./scorer.ts";

test("parseMatrixSpec accepts ordered provider/model pairs with deduplication and rejects malformed", () => {
  expect(parseMatrixSpec("openai/gpt-4o, anthropic/claude-sonnet-4, openai/gpt-4o")).toEqual([
    { provider: "openai", modelId: "gpt-4o" },
    { provider: "anthropic", modelId: "claude-sonnet-4" },
  ]);
  expect(() => parseMatrixSpec("gpt-4o")).toThrow();
  expect(() => parseMatrixSpec(" ")).toThrow();
});

test("computeAnchorCompliance measures changed/hunk line anchoring", () => {
  const snapshot = {
    headSha: "head",
    baseSha: "base",
    title: "PR",
    body: "",
    state: "open" as const,
    isFork: false,
    draft: false,
    files: [{ path: "src/a.ts", patch: "", changedLines: [5], hunkRightLines: [4, 5, 6] }],
    partial: false,
    trustedInstructions: "",
  };
  expect(computeAnchorCompliance(snapshot, [])).toBe(1);
  expect(
    computeAnchorCompliance(snapshot, [
      { path: "src/a.ts", line: 5, body: "x", severity: "high" },
      { path: "src/a.ts", line: 6, body: "y", severity: "medium" },
      { path: "src/caller.ts", line: 9, body: "z", severity: "low" },
    ]),
  ).toBe(0.667);
});

test("scoreCaseWithRubric allows structured semantic matches beyond strict deterministic range", () => {
  const evalCase: EvalCase = {
    id: "synthetic",
    category: "bug_security",
    title: "Synthetic",
    snapshot: {
      headSha: "h",
      baseSha: "b",
      title: "Synthetic",
      body: "",
      state: "open",
      isFork: false,
      draft: false,
      files: [{ path: "src/a.ts", patch: "", changedLines: [14], hunkRightLines: [10, 11, 12, 13, 14], status: "modified" }],
      partial: false,
      trustedInstructions: "",
    },
    expectedFindings: [
      {
        path: "src/a.ts",
        lineRange: [10, 10],
        minSeverity: "medium",
        keywords: ["authorization bypass"],
      },
    ],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [],
  };
  const semanticFinding = {
    path: "src/a.ts",
    line: 14,
    severity: "high" as const,
    body: "Missing authorization bypass guard allows cross-tenant reads in handler",
  };
  const grade = gradeWithRubric(evalCase, [semanticFinding])[0]!;
  expect(grade).toMatchObject({
    findingIndex: 0,
    expectedIndex: 0,
    confidence: "high",
    rubric: { locationMatch: true, issueMatch: true, severityMatch: true, actionable: true },
  });
  const semanticScore = scoreCaseWithRubric(evalCase, [semanticFinding]);
  expect(semanticScore).toMatchObject({
    truePositives: 1,
    falsePositives: 0,
    falseNegatives: 0,
    passed: true,
    semanticMatches: 1,
  });

  const unrelated = scoreCaseWithRubric(evalCase, [
    { path: "src/b.ts", line: 500, severity: "low", body: "Rename local variable for clarity" },
  ]);
  expect(unrelated).toMatchObject({ truePositives: 0, falsePositives: 1, passed: false });
});

test("createLeaderboardEntry aggregates reflection delta and writeLeaderboard persists JSON", () => {
  const scores = [
    {
      id: "c1",
      category: "bug_security" as const,
      truePositives: 1,
      falsePositives: 0,
      falseNegatives: 0,
      passed: true,
      semanticMatches: 1,
    },
  ];
  const summary = summarizeEval(scores);
  const entry = createLeaderboardEntry({
    provider: "openai",
    modelId: "gpt-4o",
    mode: "live",
    summary,
    costUsd: 0.42,
    inputTokens: 1000,
    outputTokens: 200,
    anchorCompliance: 0.95,
    jsonCompliance: 1,
    reflectionCandidates: 3,
    reflectionKept: 2,
  });
  expect(entry).toMatchObject({
    provider: "openai",
    modelId: "gpt-4o",
    semanticMatches: 1,
    costUsd: 0.42,
    reflectionCandidates: 3,
    reflectionKept: 2,
    reflectionDelta: -1,
    anchorCompliance: 0.95,
    jsonCompliance: 1,
  });
  const dir = mkdtempSync(join(tmpdir(), "strivon-leaderboard-"));
  try {
    const file = join(dir, "leaderboard.json");
    writeLeaderboard(file, [entry]);
    const parsed = JSON.parse(readFileSync(file, "utf8")) as {
      schemaVersion: number;
      entries: unknown[];
    };
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.entries).toHaveLength(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("v2 metadata round-trips while v1 files remain readable", () => {
  const scores = [
    {
      id: "c1",
      category: "bug_security" as const,
      truePositives: 1,
      falsePositives: 0,
      falseNegatives: 0,
      passed: true,
    },
  ];
  const entry = createLeaderboardEntry({
    provider: "offline",
    modelId: "offline-candidates",
    mode: "offline",
    summary: summarizeEval(scores),
    costUsd: null,
    inputTokens: null,
    outputTokens: null,
    anchorCompliance: 1,
    jsonCompliance: 1,
    reflectionCandidates: 0,
    reflectionKept: 0,
    now: new Date("2026-01-02T03:04:05.000Z"),
    metadata: {
      datasetHash: "hash",
      adversarialDatasetHash: "adv",
      gitSha: "abc",
      nodeVersion: "v24.0.0",
      judge: { kind: "heuristic", rubricId: "rubric" },
      seed: 7,
      epochs: 3,
      kValues: [1, 3],
      passHatK: { "1": 1 },
      latencyMs: { mean: 0, p50: 0, p95: 0 },
    },
  });
  const dir = mkdtempSync(join(tmpdir(), "strivon-leaderboard-v2-"));
  try {
    const v2 = join(dir, "v2.json");
    writeLeaderboard(v2, [entry], {
      schemaVersion: 2,
      generatedAt: new Date("2026-01-02T03:04:05.000Z"),
    });
    const readV2 = readLeaderboard(v2);
    expect(readV2.schemaVersion).toBe(2);
    expect(readV2.generatedAt).toBe("2026-01-02T03:04:05.000Z");
    expect(readV2.entries[0]).toMatchObject({
      datasetHash: "hash",
      seed: 7,
      epochs: 3,
      judge: { kind: "heuristic" },
      timestamp: "2026-01-02T03:04:05.000Z",
    });

    const v1 = join(dir, "v1.json");
    writeLeaderboard(v1, [entry]);
    expect(readLeaderboard(v1).schemaVersion).toBe(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
