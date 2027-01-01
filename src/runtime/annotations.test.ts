import { expect, test, vi } from "vitest";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type {
  Finding,
  RepoListResult,
  RepoReadResult,
  RepoSearchResult,
  Run,
  Snapshot,
  SnapshotFile,
} from "../execution/contracts.ts";
import { buildCheckRunOutcome } from "../execution/orchestrator.ts";
import { createGeneration } from "./generation.ts";
import { parseAndAnchorReview, partitionFindingsByAnchor } from "./line-anchor.ts";
import { verifyCitationsDeterministically } from "./verifier.ts";

const files: SnapshotFile[] = [
  {
    path: "src/a.ts",
    patch: "@@ -1,2 +1,2 @@\n-old\n+new\n context",
    changedLines: [1],
    hunkRightLines: [1, 2],
  },
];

test("partitionFindingsByAnchor separates inline findings from file annotations", () => {
  const inline: Finding = { path: "src/a.ts", line: 2, body: "Inline", severity: "high" };
  const outsideHunk: Finding = {
    path: "src/a.ts",
    line: 99,
    body: "Outside hunk",
    severity: "medium",
  };
  const untouched: Finding = {
    path: "src/caller.ts",
    line: 7,
    body: "Broken caller",
    severity: "low",
  };
  const traversal: Finding = { path: "../secret.ts", line: 1, body: "Bad", severity: "low" };
  const result = partitionFindingsByAnchor([inline, outsideHunk, untouched, traversal], files);
  expect(result.inlineFindings).toEqual([inline]);
  expect(result.annotationFindings).toEqual([
    { ...outsideHunk, anchorScope: "file" },
    { ...untouched, anchorScope: "file" },
  ]);
});

test("parseAndAnchorReview allows out-of-diff annotations only when enabled", () => {
  const text = JSON.stringify({
    summary: "Summary",
    findings: [
      { path: "src/caller.ts", line: 7, body: "Caller breaks", severity: "high" },
      { path: "src/a.ts", line: 99, body: "Outside hunk", severity: "medium" },
    ],
  });
  expect(() => parseAndAnchorReview(text, files, 20)).toThrow();
  const parsed = parseAndAnchorReview(text, files, 20, { allowOutOfDiff: true });
  expect(parsed.findings).toHaveLength(2);
  expect(parsed.findings.every((finding) => finding.anchorScope === "file")).toBe(true);
});

test("citation verifier drops out-of-diff paths absent from tool evidence and keeps evidenced ones", () => {
  const snapshot: Snapshot = {
    headSha: "head",
    baseSha: "base",
    title: "PR",
    body: "",
    state: "open",
    isFork: false,
    draft: false,
    files,
    partial: false,
    trustedInstructions: "",
  };
  const unverified = verifyCitationsDeterministically(
    [
      {
        path: "src/caller.ts",
        line: 7,
        body: "Broken caller",
        severity: "high",
        anchorScope: "file",
      },
    ],
    snapshot,
    [],
  );
  expect(unverified.findings).toHaveLength(0);
  expect(unverified.droppedCount).toBe(1);

  const verified = verifyCitationsDeterministically(
    [
      {
        path: "src/caller.ts",
        line: 7,
        body: "Broken caller",
        severity: "high",
        anchorScope: "file",
      },
    ],
    snapshot,
    ["File: src/caller.ts (ref=head, totalLines=20)\n  7 | callBroken()"],
  );
  expect(verified.findings).toHaveLength(1);
});

test("buildCheckRunOutcome exposes annotation levels for out-of-diff and inline findings", () => {
  const outcome = buildCheckRunOutcome({
    body: "Review",
    findings: [{ path: "src/a.ts", line: 1, body: "Inline high", severity: "high" }],
    annotationFindings: [
      {
        path: "src/caller.ts",
        line: 7,
        body: "Broken caller",
        severity: "medium",
        title: "Caller",
      },
      { path: "src/other.ts", line: 3, body: "Minor note", severity: "low" },
    ],
    partial: false,
    usage: null,
  });
  expect(outcome.annotations).toEqual([
    {
      path: "src/caller.ts",
      start_line: 7,
      end_line: 7,
      annotation_level: "warning",
      message: "Broken caller",
      title: "Caller",
    },
    {
      path: "src/other.ts",
      start_line: 3,
      end_line: 3,
      annotation_level: "notice",
      message: "Minor note",
    },
    {
      path: "src/a.ts",
      start_line: 1,
      end_line: 1,
      annotation_level: "failure",
      message: "Inline high",
    },
  ]);
});

test("generation publishes tool-verified out-of-diff findings as annotations", async () => {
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
    files,
    partial: false,
    trustedInstructions: "",
    impactSummary: "- `callBroken` (src/caller.ts) | callers: src/caller.ts",
    repoTools: {
      readFile: vi.fn(async (path, ref): Promise<RepoReadResult> => {
        if (path === "src/caller.ts" && ref === "head") {
          return {
            ok: true,
            path: "src/caller.ts",
            ref: "head",
            refSha: "head",
            snapshotId: "head:head",
            totalLines: 10,
            startLine: 1,
            endLine: 10,
            rows: [{ line: 7, text: "callBroken(input.value);" }],
            truncated: false,
          };
        }
        return {
          ok: false,
          code: "not_found",
          message: "missing",
          retryable: false,
        };
      }),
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
  let call = 0;
  const complete = vi.fn(async () => {
    call++;
    if (call === 1) {
      return {
        role: "assistant",
        api: "openai-completions",
        provider: "custom",
        model: "fixture-model",
        responseModel: "fixture-model",
        content: [
          {
            type: "toolCall",
            id: "read-caller-1",
            name: "read_file",
            arguments: { path: "src/caller.ts", ref: "head", startLine: 1, endLine: 10 },
          },
        ],
        stopReason: "toolUse",
        timestamp: Date.now(),
        usage: undefined,
      } as unknown as AssistantMessage;
    }
    const text =
      call === 2
        ? JSON.stringify({
            summary: "Summary",
            findings: [
              {
                path: "src/caller.ts",
                line: 7,
                body: "callBroken now receives undefined",
                severity: "high",
              },
            ],
          })
        : JSON.stringify({
            decisions: [
              {
                index: 0,
                keep: true,
                evidence_status: "confirmed",
                trigger_condition: "callBroken invoked with undefined",
                confidence: "high",
              },
            ],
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
    AbortSignal.timeout(2_000),
  );
  expect(output.findings).toEqual([]);
  expect(output.annotationFindings).toHaveLength(1);
  expect(output.annotationFindings?.[0]).toMatchObject({
    path: "src/caller.ts",
    line: 7,
    anchorScope: "file",
    confidence: "high",
  });
});
