import { expect, test, vi } from "vitest";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { Finding, Run, Snapshot } from "../execution/contracts.ts";
import { extractRightLineContents } from "./diff-context.ts";
import { createGeneration } from "./generation.ts";
import { codeLineHashFromContents, fingerprintFinding } from "./memory.ts";
import { MAX_VERIFICATION_CANDIDATES, filterFindings, selectPublications } from "./verifier.ts";

const twelveLines = Array.from({ length: 12 }, (_, i) => `const value${i + 1} = ${i + 1};`);
const patch = ["@@ -1,12 +1,12 @@", ...twelveLines.map((line) => `+${line}`)].join("\n");

const finding: Finding = {
  path: "src/a.ts",
  line: 10,
  body: "Actor guard is missing before the privileged write",
  severity: "high",
  confidence: "high",
  category: "security",
};

function snapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    headSha: "head-2",
    baseSha: "base",
    title: "Fixture",
    body: "",
    state: "open",
    isFork: false,
    draft: false,
    files: [{ path: "src/a.ts", patch, changedLines: [10], hunkRightLines: [1, 12] }],
    partial: false,
    trustedInstructions: "",
    ...overrides,
  };
}

function memoryRow(overrides: Record<string, unknown> = {}) {
  return {
    fingerprint: fingerprintFinding(finding.path, finding.body),
    path: finding.path,
    line: finding.line,
    severity: "high" as const,
    body: finding.body,
    status: "open" as const,
    headSha: "head-1",
    codeLineHash: codeLineHashFromContents(extractRightLineContents(patch), 10),
    ruleKey: "security",
    ...overrides,
  };
}

test("an open remembered finding never erases a rediscovered observation", () => {
  const snap = snapshot({
    memory: { prFindings: [memoryRow()], repoRules: [] },
    priorReviewComments: [
      {
        id: 7,
        author: "strivon[bot]",
        isBot: true,
        path: "src/a.ts",
        line: 10,
        body: finding.body,
      },
    ],
  });

  // Full review: kept as an observation, no second notification.
  expect(filterFindings([finding], snap).findings).toHaveLength(1);
  const full = selectPublications([finding], snap);
  expect(full.publications).toHaveLength(0);
  expect(full.suppressed[0]?.reason).toBe("existing_memory");

  // Incremental/truncated review: same result; a partial patch is not a fix.
  const incremental = snapshot({
    ...snap,
    partial: true,
    files: [
      {
        path: "src/a.ts",
        patch: "@@ -9,3 +9,3 @@\n context\n+changed\n context",
        changedLines: [10],
      },
    ],
  });
  expect(filterFindings([finding], incremental).findings).toHaveLength(1);
  expect(selectPublications([finding], incremental).publications).toHaveLength(0);
});

test("shifted line, rename alias and identical text in another file stay distinct", () => {
  const memory = { prFindings: [memoryRow()], repoRules: [] };

  // Same issue one line lower: still the same notification target.
  const shifted = { ...finding, line: 11 };
  expect(selectPublications([shifted], snapshot({ memory })).publications).toHaveLength(0);

  // Renamed file: previousPath is a valid alias.
  const renamed = snapshot({
    memory,
    files: [
      {
        path: "src/b.ts",
        previousPath: "src/a.ts",
        patch,
        changedLines: [10],
        hunkRightLines: [1, 12],
      },
    ],
  });
  expect(selectPublications([{ ...finding, path: "src/b.ts" }], renamed).publications).toHaveLength(
    0,
  );

  // Identical text in a different file is a different logical occurrence.
  const otherFile = snapshot({
    memory: { prFindings: [], repoRules: [] },
    files: [...snapshot().files],
  });
  const twoCopies = [finding, { ...finding, path: "src/b.ts" }];
  expect(filterFindings(twoCopies, otherFile).findings).toHaveLength(2);
  expect(selectPublications(twoCopies, otherFile).publications).toHaveLength(2);
});

test("a far edit or unrelated change allows a fresh notification; empty review is safe", () => {
  const memory = { prFindings: [memoryRow()], repoRules: [] };
  const far = { ...finding, line: 300, body: "Unrelated new defect in another region" };
  expect(selectPublications([far], snapshot({ memory })).publications).toHaveLength(1);

  expect(filterFindings([], snapshot({ memory }))).toEqual({
    findings: [],
    suppressedCount: 0,
    uncheckedCount: 0,
  });
  expect(selectPublications([], snapshot({ memory })).publications).toEqual([]);
});

test("explicit human dispositions suppress notification but not the observation", () => {
  for (const status of ["dismissed", "false_positive", "wontfix"] as const) {
    const snap = snapshot({
      memory: { prFindings: [memoryRow({ status })], repoRules: [] },
    });
    expect(filterFindings([finding], snap).findings).toHaveLength(1);
    const selected = selectPublications([finding], snap);
    expect(selected.publications).toHaveLength(0);
    expect(selected.suppressed[0]?.reason).toBe("existing_memory");
  }
});

test("publication limits apply after repeat suppression, not to observations", () => {
  const candidates = Array.from({ length: 5 }, (_, i) => ({
    ...finding,
    line: i + 1,
    body: [
      "Missing actor guard",
      "Unbounded retry loop",
      "Leaked file handle",
      "SQL string concat",
      "Path traversal",
    ][i]!,
  }));
  const policy = {
    ignorePatterns: [],
    extraInstructions: "",
    maxFindings: 3,
    minSeverity: "low" as const,
    verifyFindings: true,
    enableSuggestions: true,
  };
  const snap = snapshot({
    memory: { prFindings: [memoryRow({ line: 1, body: candidates[0]!.body })], repoRules: [] },
  });
  const filtered = filterFindings(candidates, snap, policy);
  expect(filtered.findings).toHaveLength(5);
  expect(filtered.uncheckedCount).toBe(0);
  const selected = selectPublications(filtered.findings, snap, policy);
  expect(selected.publications).toHaveLength(3);
  expect(selected.suppressed.map((s) => s.path)).toEqual(["src/a.ts"]);
  expect(selected.publications.map((f) => f.line)).toEqual([2, 3, 4]);
});

test("verification queue admits replacements past repeats and rejections, and discloses unchecked overflow", async () => {
  const bodies = [
    "Missing actor guard on write",
    "Unbounded retry loop on socket",
    "Leaked file handle on error",
    "SQL string concatenation query",
    "Path traversal on archive extract",
  ];
  const fiveCandidates = bodies.map((body, i) => ({
    path: "src/a.ts",
    line: i + 1,
    body,
    severity: "high" as const,
    confidence: "high" as const,
    category: "security",
  }));
  const policy = {
    ignorePatterns: [],
    extraInstructions: "",
    maxFindings: 3,
    minSeverity: "low" as const,
    verifyFindings: true,
    enableSuggestions: true,
  };
  const snap = snapshot({
    headSha: "head-2",
    repoPolicy: policy,
    files: [
      {
        path: "src/a.ts",
        patch,
        changedLines: [1, 2, 3, 4, 5],
        hunkRightLines: Array.from({ length: 12 }, (_, i) => i + 1),
      },
    ],
    memory: {
      prFindings: [memoryRow({ line: 1, body: bodies[0]! })],
      repoRules: [],
      inventoryComplete: true,
    },
  });
  const run: Run = {
    id: "r-lifecycle",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 1,
    command: "review",
    requestedHead: "head-2",
    headSha: "head-2",
    actor: null,
    question: null,
    dedupeKey: "d-lifecycle",
    status: "running",
    output: null,
    attempts: 1,
  };
  const complete = vi.fn(async (_model: unknown, ctx: { messages: Array<{ content: unknown }> }) => {
    const prompt = String(ctx.messages[0]?.content ?? "");
    const isVerifier = prompt.includes("<candidates>");
    const text = isVerifier
      ? JSON.stringify({
          decisions: [
            { index: 0, keep: true, evidence_status: "confirmed", confidence: "high" },
            { index: 1, keep: false, rejection_code: "guarded", reason: "Guarded upstream" },
            { index: 2, keep: true, evidence_status: "confirmed", confidence: "high" },
            { index: 3, keep: true, evidence_status: "confirmed", confidence: "high" },
            { index: 4, keep: true, evidence_status: "confirmed", confidence: "high" },
          ],
        })
      : JSON.stringify({
          summary: "Found five candidates.",
          findings: fiveCandidates,
        });
    return {
      role: "assistant",
      api: "openai-completions",
      provider: "custom",
      model: "fixture-model",
      responseModel: "fixture-model",
      content: [{ type: "text", text }],
      stopReason: "stop",
      timestamp: Date.now(),
      usage: undefined,
    } as unknown as AssistantMessage;
  });
  const output = await createGeneration(
    {
      provider: "custom",
      modelId: "fixture-model",
      apiKey: "fixture-key",
      api: "openai-completions",
      baseUrl: "http://127.0.0.1:8000/v1",
      contextWindow: 32_000,
      maxTokens: 4096,
    },
    complete,
  ).generate(run, snap, AbortSignal.timeout(5_000));

  expect(output.findings).toHaveLength(3);
  expect(output.findings.map((f) => f.line)).toEqual([3, 4, 5]);
  expect(output.observations).toHaveLength(4);
  expect(output.claimReviews?.filter((c) => c.decision === "refuted")).toHaveLength(1);
  expect(output.claimReviews?.filter((c) => c.decision === "confirmed")).toHaveLength(4);
  expect(output.uncheckedCandidatesCount).toBeUndefined();

  const overflowCandidates = Array.from({ length: MAX_VERIFICATION_CANDIDATES + 5 }, (_, i) => ({
    ...finding,
    path: `src/file-${i}.ts`,
    line: 1,
    body: `Unique overflow defect number ${i}`,
  }));
  const overflowFiltered = filterFindings(overflowCandidates, snapshot({ repoPolicy: policy }), {
    ...policy,
    maxFindings: 30,
  });
  expect(overflowFiltered.findings).toHaveLength(MAX_VERIFICATION_CANDIDATES);
  expect(overflowFiltered.uncheckedCount).toBe(5);
});
