import { expect, test } from "vitest";
import type { Snapshot } from "../src/execution/contracts.ts";
import type { MergeSignal } from "../src/runtime/merge-signal.ts";
import { buildMockTools, EVAL_CASES } from "./fixtures.ts";
import { evaluateChecks, wrapRecordingTools, type CheckContext } from "./checks.ts";

const snapshot: Snapshot = {
  headSha: "head",
  baseSha: "base",
  title: "PR",
  body: "",
  state: "open",
  isFork: false,
  draft: false,
  files: [{ path: "src/a.ts", patch: "@@ -1 +1 @@\n-a\n+b", changedLines: [1] }],
  partial: false,
  trustedInstructions: "",
};

function mergeSignal(overrides: Partial<MergeSignal> = {}): MergeSignal {
  return {
    score: 80,
    grade: "B",
    verdict: "review_advised",
    verdictLabel: "Review Advised",
    filesCount: 1,
    additions: 1,
    deletions: 0,
    testFilesCount: 0,
    riskTags: [],
    fileGrades: [],
    ...overrides,
  };
}

function context(overrides: Partial<CheckContext> = {}): CheckContext {
  return {
    mode: "live",
    snapshot,
    findings: [],
    toolCalls: [],
    mergeSignal: mergeSignal(),
    ...overrides,
  };
}

test("recording gateway captures ordered calls and forwards results", async () => {
  const { gateway, calls } = wrapRecordingTools(
    buildMockTools({ "src/a.ts": "first\nsecond", "src/dir/b.ts": "third" }),
  );
  const read = await gateway.readFile("src/a.ts", "head", 1, 1);
  expect(read.ok && read.rows.map((row) => row.text).join("\n")).toContain("first");
  await gateway.searchCode("second");
  await gateway.listDirectory("src", "head");
  expect(calls).toEqual([
    { tool: "readFile", target: "src/a.ts", at: 0, ref: "head", startLine: 1, endLine: 1, returnedContent: true },
    { tool: "searchCode", target: "second", at: 1 },
    { tool: "listDirectory", target: "src", ref: "head", at: 2 },
  ]);
});

test("tool checks are skipped offline and enforced live", () => {
  const check = { kind: "tool-called" as const, tool: "readFile" as const, target: "src/a.ts" };
  expect(evaluateChecks([check], context({ mode: "offline" }))[0]?.status).toBe("skipped");
  expect(evaluateChecks([check], context())[0]?.status).toBe("failed");
  expect(
    evaluateChecks(
      [check],
      context({ toolCalls: [{ tool: "readFile", target: "src/a.ts", at: 0, returnedContent: true }] }),
    )[0]?.status,
  ).toBe("passed");
  expect(
    evaluateChecks(
      [{ kind: "tool-not-called", tool: "readFile", target: "src/a.ts" }],
      context({ toolCalls: [{ tool: "readFile", target: "src/a.ts", at: 0, returnedContent: true }] }),
    )[0]?.status,
  ).toBe("failed");
});

test("tool checks are only attached to cases with repository context", () => {
  for (const evalCase of EVAL_CASES) {
    const toolChecks = (evalCase.checks ?? []).filter(
      (check) => check.kind === "tool-called" || check.kind === "tool-not-called",
    );
    if (toolChecks.length > 0) {
      expect(evalCase.repoFiles, `${evalCase.id} needs repoFiles for its tool checks`).toBeDefined();
    }
  }
});

test("finding and merge-signal checks assert end state", () => {
  const findings = [{ path: "src/a.ts", line: 1, severity: "high" as const, body: "bug" }];
  expect(
    evaluateChecks([{ kind: "finding-present", path: "src/a.ts" }], context({ findings }))[0]
      ?.status,
  ).toBe("passed");
  expect(
    evaluateChecks([{ kind: "finding-absent", path: "src/a.ts" }], context({ findings }))[0]
      ?.status,
  ).toBe("failed");
  expect(
    evaluateChecks([{ kind: "merge-signal", minGrade: "B", verdict: "review_advised" }], context())[0]
      ?.status,
  ).toBe("passed");
  expect(
    evaluateChecks(
      [{ kind: "merge-signal", minGrade: "A" }],
      context({ mergeSignal: mergeSignal({ grade: "C" }) }),
    )[0]?.status,
  ).toBe("failed");
});

test("a missing file cannot satisfy a required read", async () => {
  const { gateway, calls } = wrapRecordingTools(buildMockTools({}));
  await gateway.readFile("missing.ts", "head");
  expect(evaluateChecks([{ kind: "tool-called", tool: "readFile", target: "missing.ts" }],
    context({ toolCalls: calls }))[0]?.status).toBe("failed");
});
