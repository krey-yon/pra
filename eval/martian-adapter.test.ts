import { describe, expect, it } from "vitest";
import type { Finding, ReviewVerdict } from "../src/execution/contracts.ts";
import {
  computeF1,
  formatMartianPredictions,
  parseMartianDataset,
  type MartianDatasetEntry,
} from "./martian-adapter.ts";
import { scoreCase } from "./scorer.ts";

const SAMPLE_GIT_DIFF = [
  "diff --git a/./src/auth.ts b/./src/auth.ts",
  "index 1111111..2222222 100644",
  "--- a/./src/auth.ts",
  "+++ b/./src/auth.ts",
  "@@ -10,3 +10,5 @@ export function check(user: User) {",
  "   if (!user) return false;",
  "+  const query = `SELECT * FROM users WHERE id = ${user.id}`;",
  "+  return db.execute(query);",
  "   return true;",
  "diff --git a/../secrets.ts b/../secrets.ts",
  "--- a/../secrets.ts",
  "+++ b/../secrets.ts",
  "@@ -1,1 +1,2 @@",
  " export const safe = true;",
  "+export const token = 'hardcoded';",
  "diff --git a//etc/passwd b//etc/passwd",
  "--- a//etc/passwd",
  "+++ b//etc/passwd",
  "@@ -1,1 +1,1 @@",
  "-root:x:0:0",
  "+root:x:1:1",
].join("\n");

const SAMPLE_PLAIN_DIFF = [
  "--- a/src/worker.ts",
  "+++ b/src/worker.ts",
  "@@ -4,3 +4,4 @@",
  " const state = getState();",
  "-// -- deleted note",
  "+state.count += 1;",
  "+saveState(state);",
].join("\n");

describe("computeF1", () => {
  it("computes rounded harmonic mean", () => {
    expect(computeF1(0.8, 0.6)).toBe(0.686);
    expect(computeF1(1, 1)).toBe(1);
  });

  it("returns 0 for zero sum or non-finite values", () => {
    expect(computeF1(0, 0)).toBe(0);
    expect(computeF1(Number.NaN, 0.5)).toBe(0);
    expect(computeF1(0.5, Number.POSITIVE_INFINITY)).toBe(0);
    expect(computeF1(-0.2, 0.2)).toBe(0);
  });
});

describe("parseMartianDataset", () => {
  it("parses JSON array with raw git diff, sanitizes paths, derives keywords and infers security category", () => {
    const entries: MartianDatasetEntry[] = [
      {
        id: "pr-101",
        title: "Update auth query",
        body: "Adds direct query lookup",
        diff: SAMPLE_GIT_DIFF,
        ground_truth_comments: [
          {
            path: "./src/auth.ts",
            line: 11,
            severity: "critical",
            description: "The SQL query interpolates user input directly and allows injection.",
          },
          {
            path: "../escape.ts",
            line: 1,
            severity: "high",
            description: "Traversal path should be skipped.",
          },
          {
            path: "/abs/file.ts",
            line: 1,
            severity: "low",
            description: "Absolute path should be skipped.",
          },
        ],
        repoFiles: { "src/auth.ts": "export function check() {}" },
        offlineCandidates: [
          {
            path: "src/auth.ts",
            line: 11,
            severity: "high",
            body: "SQL injection risk via string interpolation.",
          },
        ],
      },
    ];

    const cases = parseMartianDataset(JSON.stringify(entries));
    expect(cases).toHaveLength(1);
    const evalCase = cases[0]!;
    expect(evalCase.id).toBe("pr-101");
    expect(evalCase.title).toBe("Update auth query");
    expect(evalCase.category).toBe("bug_security");
    expect(evalCase.maxAllowedFalsePositives).toBe(0);
    expect(evalCase.repoFiles).toEqual({ "src/auth.ts": "export function check() {}" });
    expect(evalCase.offlineCandidates).toHaveLength(1);

    // Unsafe traversal and absolute diff paths are stripped.
    expect(evalCase.snapshot.files).toHaveLength(1);
    expect(evalCase.snapshot.files[0]!.path).toBe("src/auth.ts");
    expect(evalCase.snapshot.files[0]!.changedLines).toEqual([11, 12]);
    expect(evalCase.snapshot.files[0]!.hunkRightLines).toEqual([10, 11, 12, 13]);

    expect(evalCase.expectedFindings).toHaveLength(1);
    const expected = evalCase.expectedFindings[0]!;
    expect(expected.path).toBe("src/auth.ts");
    expect(expected.lineRange).toEqual([11, 11]);
    expect(expected.minSeverity).toBe("high");
    expect(expected.keywords.length).toBeGreaterThan(0);
    expect(expected.keywords).toContain("query");
    expect(expected.keywords).toContain("injection");
    expect(expected.keywords).not.toContain("that");
  });

  it("parses JSON object wrappers (cases, items, prs)", () => {
    const entry: MartianDatasetEntry = {
      id: "wrap-1",
      patch: SAMPLE_PLAIN_DIFF,
      expected_issues: [
        {
          path: "src/worker.ts",
          start_line: 5,
          end_line: 6,
          severity: "warning",
          body: "Concurrent race condition when updating shared state without mutex.",
        },
      ],
    };

    for (const key of ["cases", "items", "prs"] as const) {
      const cases = parseMartianDataset(JSON.stringify({ [key]: [entry] }));
      expect(cases).toHaveLength(1);
      expect(cases[0]!.category).toBe("bug_concurrency");
      expect(cases[0]!.expectedFindings[0]!.minSeverity).toBe("medium");
      expect(cases[0]!.expectedFindings[0]!.lineRange).toEqual([5, 6]);
      expect(cases[0]!.snapshot.files[0]!.changedLines).toEqual([5, 6]);
    }
  });

  it("parses JSONL skipping blank lines and detects clean PR and resource category", () => {
    const cleanEntry: MartianDatasetEntry = {
      id: "clean-1",
      files: [
        {
          path: "./src/util.ts",
          patch: "@@ -1,1 +1,2 @@\n export const a = 1;\n+export const b = 2;\n",
        },
      ],
    };
    const resourceEntry: MartianDatasetEntry = {
      id: "res-1",
      files: [
        {
          path: "src/pool.ts",
          patch: "@@ -1,1 +1,2 @@\n const c = open();\n+return c;\n",
        },
      ],
      expected_issues: [
        {
          path: "src/pool.ts",
          line: 2,
          severity: "info",
          description: "The block leaks a database connection handle on error.",
        },
      ],
    };
    const explicitKeywordsEntry: MartianDatasetEntry = {
      id: "kw-1",
      files: [{ path: "src/short.ts", patch: "@@ -1,1 +1,1 @@\n-x\n+y\n" }],
      expected_issues: [
        {
          path: "src/short.ts",
          line: 1,
          severity: "low",
          description: "no",
          keywords: ["  Retry ", "RETRY"],
        },
      ],
    };

    const jsonl = `\n${JSON.stringify(cleanEntry)}\n\n${JSON.stringify(resourceEntry)}\n${JSON.stringify(explicitKeywordsEntry)}\n`;
    const cases = parseMartianDataset(jsonl);
    expect(cases).toHaveLength(3);
    expect(cases[0]!.category).toBe("clean_pr");
    expect(cases[0]!.expectedFindings).toEqual([]);
    // "block" must not trigger concurrency "lock" detection.
    expect(cases[1]!.category).toBe("bug_resource");
    expect(cases[1]!.expectedFindings[0]!.minSeverity).toBe("low");
    expect(cases[2]!.expectedFindings[0]!.keywords).toEqual(["retry"]);
  });

  it("handles plain unified diff with deleted lines starting with --- inside a hunk", () => {
    const diffWithDashes = [
      "--- a/config.yaml",
      "+++ b/config.yaml",
      "@@ -1,2 +1,1 @@",
      "--- document",
      "-old: true",
      "+new: true",
    ].join("\n");
    const cases = parseMartianDataset(JSON.stringify([{ id: "yaml-1", diff: diffWithDashes }]));
    expect(cases[0]!.snapshot.files).toHaveLength(1);
    expect(cases[0]!.snapshot.files[0]!.path).toBe("config.yaml");
    expect(cases[0]!.snapshot.files[0]!.patch).toContain("--- document");
    expect(cases[0]!.snapshot.files[0]!.changedLines).toEqual([1]);
  });

  it("falls back to non-empty keywords when description only has stop/short words", () => {
    const cases = parseMartianDataset(
      JSON.stringify([
        {
          id: "fallback-kw",
          files: [{ path: "src/a.ts", patch: "@@ -1,1 +1,1 @@\n-a\n+b\n" }],
          expected_issues: [
            { path: "src/a.ts", line: 1, description: "to be or not is the" },
          ],
        },
      ]),
    );
    expect(cases[0]!.expectedFindings[0]!.keywords).toEqual(["issue"]);
  });

  it("rejects malformed JSON, unsupported structures, empty datasets, and missing required fields", () => {
    expect(() => parseMartianDataset("")).toThrow(/empty/i);
    expect(() => parseMartianDataset("[]")).toThrow(/empty/i);
    expect(() => parseMartianDataset("{bad json")).toThrow(/malformed/i);
    expect(() => parseMartianDataset('{"id":"a"}\n{broken')).toThrow(/line 2/i);
    expect(() => parseMartianDataset('{"unknown": []}')).toThrow(/unsupported/i);
    expect(() => parseMartianDataset('{"cases": "nope"}')).toThrow(/must be an array/i);
    expect(() => parseMartianDataset("42")).toThrow(/unsupported/i);
    expect(() => parseMartianDataset(JSON.stringify([{}]))).toThrow(/id/i);
    expect(() => parseMartianDataset(JSON.stringify([{ id: "no-diff" }]))).toThrow(/diff/i);
    expect(() => parseMartianDataset(JSON.stringify([{ id: "empty-files", files: [] }]))).toThrow(
      /diff/i,
    );
  });
});

describe("formatMartianPredictions", () => {
  it("exports schema-compliant payload with micro metrics, costs, and preserved comment metadata", () => {
    const cases = parseMartianDataset(
      JSON.stringify([
        {
          id: "bug-1",
          diff: SAMPLE_GIT_DIFF,
          pr_url: "https://github.com/org/repo/pull/1",
          ground_truth_comments: [
            {
              path: "src/auth.ts",
              line: 11,
              severity: "high",
              keywords: ["sql", "injection"],
            },
          ],
        },
        {
          id: "clean-1",
          files: [{ path: "src/ok.ts", patch: "@@ -1,1 +1,2 @@\n const a = 1;\n+const b = 2;\n" }],
        },
      ]),
    );

    const bugFinding: Finding = {
      path: "src/auth.ts",
      line: 11,
      startLine: 10,
      severity: "high",
      title: "SQL Injection",
      body: "User input is interpolated into SQL, causing injection risk.",
      confidenceScore: 0.92,
      agreementCount: 2,
    };
    const fpFinding: Finding = {
      path: "src/ok.ts",
      line: 2,
      severity: "low",
      body: "Unnecessary constant.",
    };
    const verdict: ReviewVerdict = {
      decision: "request_changes",
      checkConclusion: "failure",
      exitCode: 1,
      blockingCount: 1,
      openPriorBlockingCount: 0,
      reasons: ["high severity finding"],
    };

    const payload = formatMartianPredictions({
      provider: "openai",
      model: "gpt-5",
      suite: "martian-smoke",
      results: [
        {
          id: "bug-1",
          findings: [bugFinding],
          score: scoreCase(cases[0]!, [bugFinding]),
          verdict,
          anchorCompliance: 1,
          costUsd: 0.04,
          prUrl: "https://github.com/org/repo/pull/1",
        },
        {
          id: "clean-1",
          findings: [fpFinding],
          score: scoreCase(cases[1]!, [fpFinding]),
          anchorCompliance: 0.5,
          costUsd: 0.02,
        },
      ],
    });

    expect(payload.schemaVersion).toBe(1);
    expect(payload.benchmark).toBe("martian-compat");
    expect(payload.provider).toBe("openai");
    expect(payload.model).toBe("gpt-5");
    expect(payload.suite).toBe("martian-smoke");
    expect(Number.isNaN(Date.parse(payload.generatedAt))).toBe(false);

    expect(payload.metrics).toEqual({
      casesTotal: 2,
      casesPassed: 1,
      precision: 0.5,
      recall: 1,
      f1: 0.667,
      falsePositiveRate: 1,
      anchorCompliance: 0.75,
      totalCostUsd: 0.06,
      costPerPrUsd: 0.03,
    });

    expect(payload.predictions).toHaveLength(2);
    expect(payload.predictions[0]).toEqual({
      id: "bug-1",
      pr_url: "https://github.com/org/repo/pull/1",
      verdict: "request_changes",
      passed: true,
      true_positives: 1,
      false_positives: 0,
      false_negatives: 0,
      anchor_compliance: 1,
      cost_usd: 0.04,
      comments: [
        {
          path: "src/auth.ts",
          line: 11,
          start_line: 10,
          severity: "high",
          body: "User input is interpolated into SQL, causing injection risk.",
          title: "SQL Injection",
          confidence_score: 0.92,
          agreement_count: 2,
        },
      ],
    });
    expect(payload.predictions[1]?.verdict).toBeUndefined();
    expect(payload.predictions[1]?.pr_url).toBeUndefined();
    expect(payload.predictions[1]?.passed).toBe(false);
    expect(payload.predictions[1]?.false_positives).toBe(1);
  });

  it("reports null costs when no result provides costUsd", () => {
    const payload = formatMartianPredictions({
      provider: "offline",
      model: "mock",
      suite: "unit",
      results: [
        {
          id: "c1",
          findings: [],
          score: {
            id: "c1",
            category: "clean_pr",
            truePositives: 0,
            falsePositives: 0,
            falseNegatives: 0,
            passed: true,
          },
          anchorCompliance: 1,
          costUsd: null,
        },
      ],
    });

    expect(payload.metrics.precision).toBe(1);
    expect(payload.metrics.recall).toBe(1);
    expect(payload.metrics.f1).toBe(1);
    expect(payload.metrics.falsePositiveRate).toBe(0);
    expect(payload.metrics.totalCostUsd).toBeNull();
    expect(payload.metrics.costPerPrUsd).toBeNull();
  });
});
