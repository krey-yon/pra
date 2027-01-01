import { expect, test } from "vitest";
import type { Run } from "../execution/contracts.ts";
import { renderInlineFindingComment, renderPrComment } from "./comment-renderer.ts";

const marker = "<!-- strivon:run:11111111-1111-4111-8111-111111111111 -->";

const baseRun: Run = {
  id: "11111111-1111-4111-8111-111111111111",
  sourceHost: "github.com",
  installationId: 7,
  owner: "acme",
  repository: "widget",
  prNumber: 12,
  command: "review",
  requestedHead: "abcdef1",
  headSha: "abcdef1",
  actor: null,
  question: null,
  dedupeKey: "auto:review:abcdef1",
  status: "running",
  output: null,
  attempts: 1,
};

test("renderPrComment renders Merge Signal, file grades, and signed triggers on public host without dual verdict banners", () => {
  const body = renderPrComment({
    run: baseRun,
    headSha: "abcdef1",
    headBranch: "feat/security",
    marker,
    publicBaseUrl: "https://strivon.example.com",
    triggerSecret: "secret-key",
    files: [
      { path: "src/auth.ts", patch: "", changedLines: [10], additions: 50, deletions: 4 },
      { path: "src/a.ts", patch: "", changedLines: [1], additions: 5, deletions: 1 },
      { path: "src/b.ts", patch: "", changedLines: [1], additions: 5, deletions: 1 },
    ],
    output: {
      body: "Auth check lacks tenant boundary verification.",
      findings: [{ path: "src/auth.ts", line: 10, severity: "high", body: "Missing org check." }],
      partial: false,
      usage: null,
      riskCategories: ["security_auth"],
    },
  });

  expect(body).toContain("Merge Signal `Grade F`");
  expect(body).toContain("/visuals/verdict.svg?");
  expect(body).not.toContain("[ MERGE SIGNAL ]"); // Never emit both SVG card and ASCII meter.
  expect(body).toContain("/actions/trigger?token=");
  expect(body).toContain("Important Files Changed");
  expect(body).not.toContain("### PR Hygiene Gates");
  expect(body.endsWith(marker)).toBe(true);
});

test("renderPrComment renders compact PR Hygiene Gates table when checks exist and omits when empty", () => {
  const withChecks = renderPrComment({
    run: baseRun,
    headSha: "abcdef1",
    marker,
    output: {
      body: "Summary body.",
      findings: [],
      partial: false,
      usage: null,
      hygiene: {
        checks: [
          { id: "diff_files", label: "Changed files", status: "pass", detail: "2 / 10 max files" },
          {
            id: "lockfile_sync",
            label: "Lockfile sync",
            status: "fail",
            detail: "Missing lockfile update for: package.json",
          },
        ],
        failedCount: 1,
        warnCount: 0,
        bypassed: false,
      },
    },
  });

  expect(withChecks).toContain("### PR Hygiene Gates");
  expect(withChecks).toContain("| Gate | Status | Details |");
  expect(withChecks).toContain("| Changed files | ✅ Pass | 2 / 10 max files |");
  expect(withChecks).toContain(
    "| Lockfile sync | ❌ Fail | Missing lockfile update for: package.json |",
  );
  expect(withChecks.endsWith(marker)).toBe(true);

  const withEmptyChecks = renderPrComment({
    run: baseRun,
    headSha: "abcdef1",
    marker,
    output: {
      body: "Summary body.",
      findings: [],
      partial: false,
      usage: null,
      hygiene: { checks: [], failedCount: 0, warnCount: 0, bypassed: false },
    },
  });
  expect(withEmptyChecks).not.toContain("### PR Hygiene Gates");
});

test("renderInlineFindingComment omits broken img URLs locally and keeps Prompt To Fix + Claude/Codex links", () => {
  const inline = renderInlineFindingComment({
    run: baseRun,
    headBranch: "feat/security",
    publicBaseUrl: "http://localhost:7224",
    useSvgBadges: false,
    finding: {
      path: "src/auth.ts",
      line: 10,
      severity: "high",
      category: "security",
      title: "Missing tenant filter",
      body: "Query ignores org_id.",
    },
  });

  expect(inline).toContain("🔴 **P0** · `security` **Missing tenant filter**");
  expect(inline).toContain("<summary>Prompt To Fix With AI</summary>");
  expect(inline).toContain("https://claude.ai/code?");
  expect(inline).toContain("https://chatgpt.com/codex?");
  expect(inline).not.toContain("<img");
});

test("renderPrComment renders /diagram with Mermaid, mdxcn tree, and Source Links table", () => {
  const body = renderPrComment({
    run: { ...baseRun, command: "diagram" },
    headSha: "abcdef1",
    marker,
    output: {
      body: "Diagram",
      findings: [],
      partial: false,
      usage: null,
      diagram: {
        explanation: "Routes webhooks to pg-boss.",
        mermaid: 'flowchart LR\n  a["Web"] --> b["Worker"]',
        tree: "+--- [ MODULE TREE ] ---+\n| repo/ |\n+-----------------------+",
        sourceLinks: [{ label: "Web", path: "src/app/index.ts", description: "HTTP server" }],
      },
    },
  });

  expect(body).toContain("```mermaid");
  expect(body).toContain("Source Links");
  expect(body).toContain("https://github.com/acme/widget/blob/abcdef1/src/app/index.ts");
  expect(body.endsWith(marker)).toBe(true);
});

test("renderPrComment uses observations when findings is empty on follow-up push", () => {
  const observation = {
    path: "src/auth.ts",
    line: 10,
    severity: "high" as const,
    body: "Missing org check.",
  };

  const withPublicCard = renderPrComment({
    run: baseRun,
    headSha: "abcdef2",
    marker,
    publicBaseUrl: "https://strivon.example.com",
    files: [{ path: "src/auth.ts", patch: "", changedLines: [10], additions: 5, deletions: 1 }],
    output: {
      body: "Follow-up push summary.",
      findings: [],
      observations: [observation],
      partial: false,
      usage: null,
    },
  });

  expect(withPublicCard).toContain("findings=1");
  expect(withPublicCard).toContain("Merge Signal `Grade F`");
  expect(withPublicCard).toContain(
    "> [!CAUTION]\n> **1 open finding** remains active from earlier review comments.",
  );
  expect(withPublicCard).not.toContain("inline finding** posted");

  const withMultiplePlain = renderPrComment({
    run: baseRun,
    headSha: "abcdef2",
    marker,
    files: [{ path: "src/auth.ts", patch: "", changedLines: [10], additions: 5, deletions: 1 }],
    output: {
      body: "Follow-up push summary.",
      findings: [],
      observations: [
        { path: "src/a.ts", line: 1, severity: "medium", body: "Issue 1" },
        { path: "src/b.ts", line: 2, severity: "low", body: "Issue 2" },
      ],
      partial: false,
      usage: null,
    },
  });

  expect(withMultiplePlain).toContain("2 findings");
  expect(withMultiplePlain).toContain(
    "> [!WARNING]\n> **2 open findings** remain active from earlier review comments.",
  );
});

test("renderPrComment renders concise static analysis adjudication summary when alerts exist and omits when zero", () => {
  const withAdjudication = renderPrComment({
    run: baseRun,
    headSha: "abcdef1",
    marker,
    output: {
      body: "Summary body.",
      findings: [],
      partial: false,
      usage: null,
      sarifAdjudication: {
        totalAlerts: 3,
        confirmedCount: 1,
        uncorroboratedCount: 2,
        items: [
          {
            tool: "semgrep",
            ruleId: "rule.a",
            path: "src/a.ts",
            line: 10,
            severity: "high",
            status: "confirmed",
            matchedFindingLine: 10,
          },
          {
            tool: "codeql",
            ruleId: "rule.b",
            path: "src/b.ts",
            line: 20,
            severity: "medium",
            status: "uncorroborated",
          },
          {
            tool: "codeql",
            ruleId: "rule.c",
            path: "src/c.ts",
            line: 30,
            severity: "low",
            status: "uncorroborated",
          },
        ],
      },
    },
  });

  expect(withAdjudication).toContain(
    "Static analysis adjudication: **1** confirmed, **2** uncorroborated of **3** external alerts.",
  );
  expect(withAdjudication).not.toContain("rule.a");
  expect(withAdjudication).not.toContain("rule.b");

  const withZero = renderPrComment({
    run: baseRun,
    headSha: "abcdef1",
    marker,
    output: {
      body: "Summary body.",
      findings: [],
      partial: false,
      usage: null,
      sarifAdjudication: {
        totalAlerts: 0,
        confirmedCount: 0,
        uncorroboratedCount: 0,
        items: [],
      },
    },
  });
  expect(withZero).not.toContain("Static analysis adjudication:");
});
