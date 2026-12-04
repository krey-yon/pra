import { expect, test } from "vitest";
import type { Run, Snapshot } from "../execution/contracts.ts";
import { formatContextPrompt } from "./prompts.ts";

const baseRun: Run = {
  id: "run-1",
  sourceHost: "github.com",
  installationId: 1,
  owner: "acme",
  repository: "app",
  prNumber: 42,
  command: "ask",
  requestedHead: "head-sha-1",
  headSha: "head-sha-1",
  actor: "dev",
  question: "Why does this bypass tenant check?",
  commentPath: "src/auth.ts",
  commentLine: 12,
  replyToCommentId: 100,
  dedupeKey: "ask:100:head-sha-1",
  status: "running",
  output: null,
  attempts: 1,
};

function makeRichSnapshot(headSha = "head-sha-1"): Snapshot {
  return {
    headSha,
    baseSha: "base-sha-0",
    title: "Enforce tenant isolation",
    body: "Adds org_id check to billing queries.",
    state: "open",
    isFork: false,
    draft: false,
    partial: false,
    trustedInstructions: "Always enforce org_id tenant isolation on database queries.",
    impactSummary: "chargeCustomer called by src/api/checkout.ts",
    skippedFiles: [{ path: "package-lock.json", reason: "lockfile" }],
    commitMessages: ["fix: add tenant check"],
    priorReviewComments: [
      {
        id: 201,
        author: "strivon[bot]",
        isBot: true,
        path: "src/auth.ts",
        line: 10,
        body: "Verify session expiry.",
      },
    ],
    checkRuns: [{ name: "ci/test", status: "completed", conclusion: "success", title: "All pass" }],
    memory: {
      repoRules: [
        {
          kind: "convention",
          patternKey: "tenant-check",
          ruleText: "Queries must filter by org_id",
          hitCount: 3,
        },
      ],
      prFindings: [
        {
          fingerprint: "fp-1",
          path: "src/auth.ts",
          line: 8,
          severity: "high",
          body: "Missing org_id filter",
          status: "open",
          headSha: "prev-sha",
        },
      ],
    },
    files: [
      {
        path: "src/auth.ts",
        status: "modified",
        patch: "@@ -10,1 +10,2 @@\n+checkTenant();",
        changedLines: [10],
      },
    ],
  };
}

test("formatContextPrompt orders static repo context ahead of volatile PR metadata and review_batch tail", () => {
  const packed = formatContextPrompt({
    run: baseRun,
    snapshot: makeRichSnapshot(),
    files: makeRichSnapshot().files,
    budgetBytes: 50_000,
    bundleLabel: "Batch 1 of 2",
  });

  const expectedOrder = [
    "<trusted_repo_conventions>",
    "<learned_repo_memory>",
    "<pr_metadata>",
    "<change_impact_summary>",
    "<skipped_files>",
    "<prior_pr_findings>",
    "<prior_review_comments>",
    "<ci_checks>",
    "<thread_context>",
    "<review_batch>",
    "<changed_files>",
  ];

  let prevIdx = -1;
  for (const tag of expectedOrder) {
    const idx = packed.text.indexOf(tag);
    expect(idx, `expected ${tag} in prompt`).toBeGreaterThan(prevIdx);
    prevIdx = idx;
  }

  expect(packed.text).toContain("<review_batch>Batch 1 of 2</review_batch>");
  expect(packed.text).not.toContain("review_bundle:");
});

test("multi-bundle reviews share a byte-identical prefix right up to <review_batch>", () => {
  const snapshot = makeRichSnapshot();
  const fileA = {
    path: "src/a.ts",
    status: "modified",
    patch: "@@ -1,1 +1,2 @@\n+const a = 1;",
    changedLines: [1],
  };
  const fileB = {
    path: "src/b.ts",
    status: "modified",
    patch: "@@ -1,1 +1,2 @@\n+const b = 2;",
    changedLines: [1],
  };

  const bundle1 = formatContextPrompt({
    run: { ...baseRun, command: "review" },
    snapshot,
    files: [fileA],
    budgetBytes: 50_000,
    bundleLabel: "Batch 1 of 2",
  });
  const bundle2 = formatContextPrompt({
    run: { ...baseRun, command: "review" },
    snapshot,
    files: [fileB],
    budgetBytes: 50_000,
    bundleLabel: "Batch 2 of 2",
  });

  const batch1Idx = bundle1.text.indexOf("<review_batch>");
  const batch2Idx = bundle2.text.indexOf("<review_batch>");
  expect(batch1Idx).toBeGreaterThan(0);
  expect(batch1Idx).toBe(batch2Idx);
  expect(bundle1.text.slice(0, batch1Idx)).toBe(bundle2.text.slice(0, batch2Idx));
  expect(bundle1.text.slice(batch1Idx)).toContain("<review_batch>Batch 1 of 2</review_batch>");
  expect(bundle2.text.slice(batch2Idx)).toContain("<review_batch>Batch 2 of 2</review_batch>");
});

test("changing headSha keeps <trusted_repo_conventions> and <learned_repo_memory> byte-identical at the top", () => {
  const snap1 = makeRichSnapshot("head-sha-1");
  const snap2 = makeRichSnapshot("head-sha-2");

  const prompt1 = formatContextPrompt({
    run: { ...baseRun, command: "review", headSha: "head-sha-1" },
    snapshot: snap1,
    files: snap1.files,
    budgetBytes: 50_000,
  });
  const prompt2 = formatContextPrompt({
    run: { ...baseRun, command: "review", headSha: "head-sha-2" },
    snapshot: snap2,
    files: snap2.files,
    budgetBytes: 50_000,
  });

  const metaIdx1 = prompt1.text.indexOf("<pr_metadata>");
  const metaIdx2 = prompt2.text.indexOf("<pr_metadata>");
  expect(metaIdx1).toBeGreaterThan(0);
  expect(metaIdx1).toBe(metaIdx2);
  expect(prompt1.text.slice(0, metaIdx1)).toBe(prompt2.text.slice(0, metaIdx2));
  expect(prompt1.text.slice(0, metaIdx1)).toContain("<trusted_repo_conventions>");
  expect(prompt1.text.slice(0, metaIdx1)).toContain("<learned_repo_memory>");
  expect(prompt1.text).not.toContain("<review_batch>");
});
