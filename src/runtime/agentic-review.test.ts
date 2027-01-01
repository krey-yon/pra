import type { AssistantMessage } from "@earendil-works/pi-ai";
import { expect, test, vi } from "vitest";
import type { RepoToolGateway, Run, Snapshot } from "../execution/contracts.ts";
import { compactMessages, runBoundedAgentLoop } from "./agent-loop.ts";
import {
  classifyIgnoredPath,
  formatNumberedPatch,
  groupFilesForReview,
  parsePatchHunks,
  prioritizeFiles,
} from "./diff-context.ts";
import { createGeneration } from "./generation.ts";
import { parseAndAnchorReview } from "./line-anchor.ts";
import { fingerprintFinding, parseLearningIntent } from "./memory.ts";
import { reviewBudget } from "./model-budget.ts";
import { formatContextPrompt } from "./prompts.ts";
import { matchGlob, parseRepoPolicyYaml } from "./repo-policy.ts";
import {
  filterFindings,
  hasInlineSuppression,
  parsePatchRightLineText,
  reflectOnFindings,
  selectPublications,
} from "./verifier.ts";

function msg(
  content: AssistantMessage["content"],
  stopReason: AssistantMessage["stopReason"] = "stop",
  tokens = { input: 50, output: 20 },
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
      input: tokens.input,
      output: tokens.output,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: tokens.input + tokens.output,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  } as AssistantMessage;
}

const baseRun: Run = {
  id: "run-1",
  sourceHost: "github.com",
  installationId: 1,
  owner: "acme",
  repository: "app",
  prNumber: 7,
  command: "review",
  requestedHead: "head-sha",
  headSha: "head-sha",
  actor: null,
  question: null,
  dedupeKey: "auto:review:head-sha",
  status: "running",
  output: null,
  attempts: 1,
};

test("reviewBudget scales with large context windows instead of capping at 100 KB", () => {
  const small = reviewBudget(32_000, 4096);
  const large = reviewBudget(200_000, 8192);
  expect(small.inputBytes).toBeLessThan(100_000);
  expect(small.workingInputBytes).toBe(small.inputBytes);
  expect(large.inputBytes).toBeGreaterThan(300_000);
  expect(large.inputBytes).toBeLessThanOrEqual(480_000);
  expect(large.workingInputBytes).toBe(140_000);
  expect(large.workingInputBytes).toBeLessThan(large.inputBytes);
});

test("repo policy parser and glob matcher handle .strivon.yml rules safely", () => {
  const policy = parseRepoPolicyYaml(`
# Repo review policy
ignore:
  - "**/generated/**"
  - docs/*.md
min_severity: medium
fail_on: high
max_findings: 8
verify_findings: true
enable_suggestions: false
fix_links: false
trigger_buttons: false
extra_instructions: |
  Always enforce org_id tenant checks on queries.
  Flag any unvalidated external URL fetches.
`);
  expect(policy.minSeverity).toBe("medium");
  expect(policy.failOnSeverity).toBe("high");
  expect(policy.maxFindings).toBe(8);
  expect(policy.verifyFindings).toBe(true);
  expect(policy.enableSuggestions).toBe(false);
  expect(policy.enableFixLinks).toBe(false);
  expect(policy.enableTriggerButtons).toBe(false);
  expect(policy.ignorePatterns).toEqual(["**/generated/**", "docs/*.md"]);
  expect(policy.extraInstructions).toContain("org_id tenant checks");
  expect(matchGlob("**/generated/**", "src/generated/client.ts")).toBe(true);
  expect(matchGlob("docs/*.md", "docs/guide.md")).toBe(true);
  expect(matchGlob("docs/*.md", "src/index.ts")).toBe(false);
});

test("diff context filters lockfiles/assets, numbers hunks, prioritizes, and groups large PRs", () => {
  expect(classifyIgnoredPath("package-lock.json")).toBe("lockfile");
  expect(classifyIgnoredPath("dist/bundle.min.js")).toBe("generated/build artifact");
  expect(classifyIgnoredPath("assets/logo.png")).toBe("binary/media asset");
  expect(classifyIgnoredPath("src/app.ts")).toBeNull();

  const patch =
    "@@ -10,3 +10,4 @@ function check()\n const a = 1;\n-const b = 2;\n+const b = 3;\n+const c = 4;\n return a;";
  const hunks = parsePatchHunks(patch);
  expect(hunks.changedLines).toEqual([11, 12]);
  expect(hunks.hunkRightLines).toEqual([10, 11, 12, 13]);
  expect(hunks.deletedLines).toEqual([11]);

  const numbered = formatNumberedPatch(patch);
  expect(numbered).toContain("+  11 | const b = 3;");
  expect(numbered).toContain("+  12 | const c = 4;");
  expect(numbered).toContain("   13 | return a;");

  const prioritized = prioritizeFiles([
    { path: "README.md", patch: "a", changedLines: [1] },
    { path: "src/auth/verify.ts", patch: "a", changedLines: [1] },
    { path: "src/app.test.ts", patch: "a", changedLines: [1] },
  ]);
  expect(prioritized[0]?.path).toBe("src/auth/verify.ts");

  const largeFiles = Array.from({ length: 14 }, (_, i) => ({
    path: `src/mod${i % 3}/file${i}.ts`,
    patch: "x".repeat(400),
    changedLines: [1],
  }));
  const bundles = groupFilesForReview(largeFiles, 2_000, 6);
  expect(bundles.length).toBeGreaterThanOrEqual(3);
  expect(bundles.flat()).toHaveLength(14);
});

test("parseAndAnchorReview parses fenced JSON and allows hunk context lines while rejecting unanchored lines", () => {
  const files = [
    {
      path: "src/auth.ts",
      patch: "@@ -10,3 +10,4 @@\n context()\n+added()\n tail()",
      changedLines: [11],
      hunkRightLines: [10, 11, 12],
    },
  ];
  const fenced = [
    "Here is the review:",
    "```json",
    JSON.stringify({
      summary: "Found issue<!-- strip-me -->",
      findings: [
        {
          path: "./src/auth.ts",
          line: 10,
          body: "Missing auth guard before call",
          severity: "high",
        },
      ],
    }),
    "```",
  ].join("\n");
  const parsed = parseAndAnchorReview(fenced, files);
  expect(parsed.body).toBe("Found issue");
  expect(parsed.findings).toEqual([
    { path: "src/auth.ts", line: 10, body: "Missing auth guard before call", severity: "high" },
  ]);

  expect(() =>
    parseAndAnchorReview(
      JSON.stringify({
        summary: "Bad anchor",
        findings: [{ path: "src/auth.ts", line: 99, body: "Wrong line", severity: "low" }],
      }),
      files,
    ),
  ).toThrow(/anchored/);
});

test("agent loop executes repo tools across multiple turns, compacts stale outputs, and wraps up on budget", async () => {
  const repoTools: RepoToolGateway = {
    readFile: vi.fn(async (path) => ({
      ok: true as const,
      path,
      ref: "head" as const,
      refSha: "head-sha",
      snapshotId: "head:head-sha",
      totalLines: 2,
      startLine: 1,
      endLine: 2,
      rows: [
        { line: 1, text: "export function checkTenant(id: string) {" },
        { line: 2, text: "x".repeat(500) },
      ],
      truncated: false,
    })),
    searchCode: vi.fn(async () => ({
      ok: true as const,
      items: [{ path: "src/caller.ts", fragment: "checkTenant(input.id)" }],
      completeness: { status: "unknown" as const, reason: "gateway_does_not_report_completeness" },
    })),
    listDirectory: vi.fn(async () => ({
      ok: true as const,
      path: "",
      ref: "head" as const,
      refSha: "head-sha",
      snapshotId: "head:head-sha",
      entries: [{ name: "auth.ts", path: "src/auth.ts", type: "file" as const }],
      completeness: { status: "unknown" as const, reason: "gateway_does_not_report_completeness" },
    })),
  };

  let callCount = 0;
  const complete = vi.fn(async () => {
    callCount++;
    if (callCount === 1) {
      return msg(
        [
          { type: "toolCall", id: "tc-1", name: "read_file", arguments: { path: "src/auth.ts" } },
          {
            type: "toolCall",
            id: "tc-2",
            name: "search_code",
            arguments: { query: "checkTenant" },
          },
        ],
        "toolUse",
        { input: 100, output: 30 },
      );
    }
    return msg(
      [
        {
          type: "text",
          text: JSON.stringify({
            summary: "Verified with full context",
            findings: [
              {
                path: "src/caller.ts",
                line: 2,
                body: "Missing tenant validation verified in caller.ts",
                severity: "high",
              },
            ],
          }),
        },
      ],
      "stop",
      { input: 180, output: 40 },
    );
  });

  const result = await runBoundedAgentLoop({
    model: {
      id: "fixture-model",
      name: "fixture-model",
      provider: "custom",
      api: "openai-completions" as const,
      baseUrl: "http://127.0.0.1:8000/v1",
      reasoning: false,
      input: ["text"] as ("text" | "image")[],
      contextWindow: 32_000,
      maxTokens: 4096,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    },
    complete,
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 2048,
    compactionThresholdBytes: 50_000,
    maxTurns: 4,
    provider: "custom",
    modelId: "fixture-model",
    repoTools,
    signal: AbortSignal.timeout(2_000),
  });

  expect(callCount).toBe(2);
  expect(repoTools.readFile).toHaveBeenCalledTimes(1);
  expect(repoTools.searchCode).toHaveBeenCalledTimes(1);
  expect(result.usage?.inputTokens).toBe(280);
  expect(result.usage?.outputTokens).toBe(70);

  // Verify message compaction trims older bulky tool outputs cleanly while preserving last 2 turns.
  const longHistory = [
    { role: "user" as const, content: "initial prompt", timestamp: 1 },
    msg([{ type: "toolCall", id: "1", name: "read_file", arguments: {} }], "toolUse"),
    {
      role: "toolResult" as const,
      toolCallId: "1",
      toolName: "read_file",
      content: [{ type: "text" as const, text: "line\n" + "a".repeat(1200) }],
      isError: false,
      timestamp: 2,
    },
    msg([{ type: "toolCall", id: "2", name: "read_file", arguments: {} }], "toolUse"),
    {
      role: "toolResult" as const,
      toolCallId: "2",
      toolName: "read_file",
      content: [{ type: "text" as const, text: "middle read" }],
      isError: false,
      timestamp: 3,
    },
    msg([{ type: "toolCall", id: "3", name: "read_file", arguments: {} }], "toolUse"),
    {
      role: "toolResult" as const,
      toolCallId: "3",
      toolName: "read_file",
      content: [{ type: "text" as const, text: "latest short read" }],
      isError: false,
      timestamp: 4,
    },
    msg([{ type: "text", text: "ok" }], "stop"),
  ];
  const compacted = compactMessages(longHistory, 200);
  const oldTool = compacted[2] as Extract<(typeof compacted)[number], { role: "toolResult" }>;
  expect((oldTool.content[0] as { text: string }).text).toContain('"compacted":true');
});

test("filterFindings deduplicates prior memory/bot comments and reflectOnFindings drops false positives", async () => {
  const repeatedFp = fingerprintFinding("src/db.ts", "SQL query concatenates userId on line 14");
  const snapshot: Snapshot = {
    headSha: "head",
    baseSha: "base",
    title: "Update DB",
    body: "",
    state: "open",
    isFork: false,
    draft: false,
    files: [
      { path: "src/db.ts", patch: "@@ -1 +1 @@\n+query()", changedLines: [1] },
      { path: "src/auth.ts", patch: "@@ -1 +1 @@\n+verify()", changedLines: [1] },
    ],
    partial: false,
    trustedInstructions: "",
    memory: {
      prFindings: [
        {
          fingerprint: repeatedFp,
          path: "src/db.ts",
          line: 14,
          severity: "high",
          body: "SQL query concatenates userId",
          status: "open",
          headSha: "old",
        },
      ],
      repoRules: [],
    },
    priorReviewComments: [
      {
        id: 101,
        author: "strivon[bot]",
        isBot: true,
        path: "src/auth.ts",
        line: 1,
        body: "**medium** — Token signature check skips expiry verification",
      },
    ],
  };

  const candidates = [
    {
      path: "src/db.ts",
      line: 16,
      body: "SQL query concatenates userId on line 16",
      severity: "high" as const,
    },
    {
      path: "src/auth.ts",
      line: 1,
      body: "Token signature check skips expiry verification",
      severity: "medium" as const,
    },
    {
      path: "src/auth.ts",
      line: 5,
      body: "Unchecked redirect allows SSRF to internal metadata",
      severity: "high" as const,
    },
    {
      path: "src/auth.ts",
      line: 8,
      body: "Minor variable naming inconsistency",
      severity: "low" as const,
    },
  ];

  const { findings, suppressedCount } = filterFindings(candidates, snapshot, {
    ignorePatterns: [],
    extraInstructions: "",
    maxFindings: 10,
    minSeverity: "medium",
    verifyFindings: true,
    enableSuggestions: true,
  });

  // Only the below-threshold candidate is ineligible; memory/bot repeats stay as observations.
  expect(suppressedCount).toBe(1);
  expect(findings).toHaveLength(3);
  const selected = selectPublications(findings, snapshot);
  expect(selected.publications).toHaveLength(1);
  expect(selected.publications[0]?.path).toBe("src/auth.ts");
  expect(selected.suppressed.map((s) => s.reason).sort()).toEqual([
    "existing_bot_comment",
    "existing_memory",
  ]);

  const reflected = await reflectOnFindings({
    findings: [
      ...selected.publications,
      { path: "src/db.ts", line: 1, body: "Speculative claim", severity: "medium" },
    ],
    snapshot,
    model: {
      id: "fixture-model",
      name: "fixture-model",
      provider: "custom",
      api: "openai-completions" as const,
      baseUrl: "http://127.0.0.1:8000/v1",
      reasoning: false,
      input: ["text"] as ("text" | "image")[],
      contextWindow: 32_000,
      maxTokens: 4096,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    },
    complete: async () =>
      msg([
        {
          type: "text",
          text: JSON.stringify({
            decisions: [
              { index: 0, keep: true, severity: "high", reason: "Verified SSRF" },
              { index: 1, keep: false, reason: "False positive" },
            ],
          }),
        },
      ]),
    signal: AbortSignal.timeout(1_000),
  });
  expect(reflected.droppedCount).toBe(1);
  expect(reflected.findings).toHaveLength(1);
  expect(reflected.findings[0]?.severity).toBe("high");
});

test("parseLearningIntent detects /remember, /forget, and dismissal feedback", () => {
  expect(parseLearningIntent("/remember Never log raw session tokens")).toEqual({
    kind: "remember",
    ruleText: "Never log raw session tokens",
  });
  expect(parseLearningIntent("/forget session tokens")).toEqual({
    kind: "forget",
    patternText: "session tokens",
  });
  expect(
    parseLearningIntent("/dismiss false_positive this endpoint is public by design"),
  ).toMatchObject({
    kind: "dismiss",
    disposition: "false_positive",
    reason: "this endpoint is public by design",
    findingId: null,
  });
  expect(parseLearningIntent("False positive — this endpoint is public by design")).toEqual({
    kind: "none",
  });
  expect(parseLearningIntent("Why does this function return null?")).toEqual({ kind: "none" });
});

test("createGeneration runs ReAct + reflection cleanly when repoTools are supplied", async () => {
  const repoTools: RepoToolGateway = {
    readFile: vi.fn(async () => ({
      ok: true as const,
      path: "src/a.ts",
      ref: "head" as const,
      refSha: "head-sha",
      snapshotId: "head:head-sha",
      totalLines: 1,
      startLine: 1,
      endLine: 1,
      rows: [{ line: 1, text: "after" }],
      truncated: false,
    })),
    searchCode: vi.fn(async () => ({
      ok: true as const,
      items: [],
      completeness: { status: "unknown" as const, reason: "gateway_does_not_report_completeness" },
    })),
    listDirectory: vi.fn(async () => ({
      ok: true as const,
      path: "",
      ref: "head" as const,
      refSha: "head-sha",
      snapshotId: "head:head-sha",
      entries: [],
      completeness: { status: "unknown" as const, reason: "gateway_does_not_report_completeness" },
    })),
  };
  let turn = 0;
  const complete = vi.fn(async () => {
    turn++;
    if (turn === 1) {
      return msg(
        [{ type: "toolCall", id: "t1", name: "read_file", arguments: { path: "src/a.ts" } }],
        "toolUse",
      );
    }
    if (turn === 2) {
      return msg([
        {
          type: "text",
          text: JSON.stringify({
            summary: "Verified agentic review",
            findings: [
              { path: "src/a.ts", line: 1, body: "Missing validation", severity: "medium" },
              { path: "src/a.ts", line: 2, body: "Nitpick style", severity: "low" },
            ],
          }),
        },
      ]);
    }
    return msg([
      {
        type: "text",
        text: JSON.stringify({
          decisions: [
            { index: 0, keep: true, severity: "high", reason: "Verified in full file" },
            { index: 1, keep: false, reason: "Style nit" },
          ],
        }),
      },
    ]);
  });

  const gateway = createGeneration(
    {
      provider: "custom",
      modelId: "fixture-model",
      apiKey: "key",
      api: "openai-completions",
      baseUrl: "http://127.0.0.1:8000/v1",
      contextWindow: 64_000,
      maxTokens: 4096,
    },
    complete,
  );
  const out = await gateway.generate(
    baseRun,
    {
      headSha: "head",
      baseSha: "base",
      title: "Fix auth",
      body: "",
      state: "open",
      isFork: false,
      draft: false,
      files: [
        {
          path: "src/a.ts",
          patch: "@@ -1,2 +1,2 @@\n-before\n+after\n tail",
          changedLines: [1],
          hunkRightLines: [1, 2],
        },
      ],
      partial: false,
      trustedInstructions: "",
      repoTools,
    },
    AbortSignal.timeout(2_000),
  );
  expect(turn).toBe(3);
  expect(out.body).toBe("Verified agentic review");
  expect(out.findings).toMatchObject([
    {
      path: "src/a.ts",
      line: 1,
      body: "Missing validation",
      severity: "high",
      origin: "model",
      verificationDecision: "confirmed",
    },
  ]);
});

test("risk profiler activates domain passes matching changed paths and APIs", async () => {
  const { buildRiskProfile } = await import("./risk-profile.ts");
  const risk = buildRiskProfile([
    {
      path: "src/auth/session.ts",
      patch:
        "@@ -1 +1 @@\n+export async function verifySession(token: string) { await Promise.all([]); }",
      changedLines: [1],
    },
    {
      path: "src/api/routes.ts",
      patch: "@@ -1 +1 @@\n+export interface UserPayload { id: string }",
      changedLines: [1],
    },
  ]);

  expect(risk.categories).toContain("security_auth");
  expect(risk.categories).toContain("concurrency_state");
  expect(risk.categories).toContain("api_contract");
  expect(risk.categories).toContain("test_gaps");
  expect(risk.guidance.some((g) => g.includes("SECURITY PASS"))).toBe(true);
});

test("symbol impact pre-pass resolves callers and test files into <change_impact_summary>", async () => {
  const { buildSymbolImpactSummary, extractChangedSymbols } = await import("./symbol-impact.ts");
  const files = [
    {
      path: "src/billing/charge.ts",
      patch:
        "@@ -10,2 +10,3 @@\n+export async function chargeCustomer(id: string) {\n+  return id;\n+}",
      changedLines: [10, 11, 12],
    },
  ];
  expect(extractChangedSymbols(files).map((s) => s.name)).toContain("chargeCustomer");

  const summary = await buildSymbolImpactSummary({
    files,
    signal: AbortSignal.timeout(1000),
    repoTools: {
      readFile: async () => ({
        ok: false as const,
        code: "not_found" as const,
        message: "missing",
        retryable: false,
      }),
      listDirectory: async () => ({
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
      }),
      searchCode: async (q) => ({
        ok: true as const,
        items:
          q === "chargeCustomer"
            ? [
                { path: "src/billing/charge.ts", fragment: "def" },
                { path: "src/api/checkout.ts", fragment: "await chargeCustomer(id)" },
                { path: "src/billing/charge.test.ts", fragment: "expect(chargeCustomer" },
              ]
            : [],
        completeness: {
          status: "unknown" as const,
          reason: "gateway_does_not_report_completeness",
        },
      }),
    },
  });

  expect(summary).toContain("chargeCustomer");
  expect(summary).toContain("src/api/checkout.ts");
  expect(summary).toContain("src/billing/charge.test.ts");

  const prompt = formatContextPrompt({
    run: baseRun,
    snapshot: {
      headSha: "h1",
      baseSha: "b1",
      title: "Billing",
      body: "",
      state: "open",
      isFork: false,
      draft: false,
      files,
      partial: false,
      trustedInstructions: "",
      impactSummary: summary,
    },
    files,
    budgetBytes: 20_000,
  });
  expect(prompt.text).toContain("<change_impact_summary>");
  expect(prompt.text).toContain("src/api/checkout.ts");
});

test("evidence verification drops refuted and unverified findings lacking trigger condition", async () => {
  const res = await reflectOnFindings({
    findings: [
      { path: "src/a.ts", line: 1, body: "Confirmed bug", severity: "medium" },
      { path: "src/a.ts", line: 2, body: "Speculative guess", severity: "low" },
      { path: "src/a.ts", line: 3, body: "False claim", severity: "high" },
    ],
    snapshot: {
      headSha: "h1",
      baseSha: "b1",
      title: "Test",
      body: "",
      state: "open",
      isFork: false,
      draft: false,
      files: [{ path: "src/a.ts", patch: "@@ -1 +1 @@\n+x", changedLines: [1] }],
      partial: false,
      trustedInstructions: "",
    },
    model: {
      id: "fixture-model",
      name: "fixture-model",
      provider: "custom",
      api: "openai-completions" as const,
      baseUrl: "http://127.0.0.1:8000/v1",
      reasoning: false,
      input: ["text"] as ("text" | "image")[],
      contextWindow: 32_000,
      maxTokens: 4096,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    },
    signal: AbortSignal.timeout(1000),
    complete: async () =>
      msg([
        {
          type: "text",
          text: JSON.stringify({
            decisions: [
              {
                index: 0,
                keep: true,
                evidence_status: "confirmed",
                trigger_condition: "Empty payload throws TypeError",
                severity: "high",
              },
              {
                index: 1,
                keep: true,
                evidence_status: "unverified",
                trigger_condition: "",
              },
              {
                index: 2,
                keep: true,
                evidence_status: "refuted",
                trigger_condition: "Guarded above",
              },
            ],
          }),
        },
      ]),
  });

  expect(res.droppedCount).toBe(2);
  expect(res.findings).toMatchObject([
    {
      path: "src/a.ts",
      line: 1,
      body: "Confirmed bug",
      severity: "high",
      origin: "model",
      verificationDecision: "confirmed",
    },
  ]);
});

test("semantic reference check excludes comments/strings and verifies real code usage", async () => {
  const { verifySymbolReferenceInCode } = await import("./symbol-impact.ts");
  expect(
    verifySymbolReferenceInCode(
      `// chargeCustomer is deprecated\nconst s = "chargeCustomer()";`,
      "chargeCustomer",
    ),
  ).toBe(false);
  expect(
    verifySymbolReferenceInCode(`import { chargeCustomer } from "./charge";`, "chargeCustomer"),
  ).toBe(true);
  expect(
    verifySymbolReferenceInCode(`await billing.chargeCustomer(req.id);`, "chargeCustomer"),
  ).toBe(true);
});

test("deterministic citation verifier drops phantom symbols and broken suggestion fences", async () => {
  const { verifyCitationsDeterministically } = await import("./verifier.ts");
  const snap: Snapshot = {
    headSha: "h1",
    baseSha: "b1",
    title: "PR",
    body: "",
    state: "open",
    isFork: false,
    draft: false,
    files: [
      {
        path: "src/a.ts",
        patch: "@@ -1 +1 @@\n+const valid = settingsMap.get(id);",
        changedLines: [1],
      },
    ],
    partial: false,
    trustedInstructions: "",
  };

  const res = verifyCitationsDeterministically(
    [
      {
        path: "src/a.ts",
        line: 1,
        severity: "medium",
        body: "Missing guard around `settingsMap` before `get()` lookup.",
      },
      {
        path: "src/a.ts",
        line: 1,
        severity: "high",
        body: "Hallucinated breach referencing non-existent file `src/imaginary/ghost.ts`.",
      },
      {
        path: "src/a.ts",
        line: 1,
        severity: "low",
        body: "Try fix:\n```suggestion\nconst x = 1;",
      },
    ],
    snap,
    [],
  );

  expect(res.droppedCount).toBe(2);
  expect(res.findings).toHaveLength(1);
  expect(res.findings[0]?.body).toContain("settingsMap");
});

test("compactMessages preserves structural code highlights and skips already-compacted tool results", () => {
  const longRead = [
    "File: src/auth/session.ts (ref=head, totalLines=120)",
    "  1 | // Tenant session validation helpers",
    "  2 | // Copyright header line",
    " 15 | export async function verifySession(token: string) {",
    ` 16 |   const padding = "${"x".repeat(400)}";`,
    " 42 |   return { ok: true, padding };",
    " 43 | }",
  ].join("\n");

  const history = [
    { role: "user" as const, content: "initial prompt", timestamp: 1 },
    msg(
      [
        {
          type: "toolCall",
          id: "1",
          name: "read_file",
          arguments: { path: "src/auth/session.ts" },
        },
      ],
      "toolUse",
    ),
    {
      role: "toolResult" as const,
      toolCallId: "1",
      toolName: "read_file",
      content: [{ type: "text" as const, text: longRead }],
      isError: false,
      timestamp: 2,
    },
    msg([{ type: "toolCall", id: "2", name: "read_file", arguments: {} }], "toolUse"),
    {
      role: "toolResult" as const,
      toolCallId: "2",
      toolName: "read_file",
      content: [{ type: "text" as const, text: "middle read" }],
      isError: false,
      timestamp: 3,
    },
    msg([{ type: "toolCall", id: "3", name: "read_file", arguments: {} }], "toolUse"),
    {
      role: "toolResult" as const,
      toolCallId: "3",
      toolName: "read_file",
      content: [{ type: "text" as const, text: "latest read" }],
      isError: false,
      timestamp: 4,
    },
    msg([{ type: "text", text: "ok" }], "stop"),
  ];

  const compacted = compactMessages(history, 200);
  const firstCompacted = compacted[2] as Extract<
    (typeof compacted)[number],
    { role: "toolResult" }
  >;
  const summaryText = (firstCompacted.content[0] as { text: string }).text;
  expect(summaryText).toContain('"compacted":true');
  expect(summaryText).toContain("File: src/auth/session.ts");
  expect(summaryText).toContain("verifySession");
  const summaryRecord = JSON.parse(
    summaryText.slice(summaryText.indexOf("\n") + 1, summaryText.lastIndexOf("\n")),
  ) as { payload: { summary: string } };
  expect(summaryRecord.payload.summary.length).toBeLessThanOrEqual(320);

  // Re-running compaction must leave already-compacted messages untouched (no re-wrapping or mutation).
  const compactedTwice = compactMessages(compacted, 50);
  expect(compactedTwice[2]).toBe(firstCompacted);
  expect(((compactedTwice[2] as typeof firstCompacted).content[0] as { text: string }).text).toBe(
    summaryText,
  );
});

test("runBoundedAgentLoop batches compaction to avoid single-turn prefix churn and forwards cache options", async () => {
  const seenContexts: Array<{ messages: unknown[] }> = [];
  const seenOptions: Array<Record<string, unknown>> = [];

  const repoTools: RepoToolGateway = {
    readFile: vi.fn(async (path) => ({
      ok: true as const,
      path,
      ref: "head" as const,
      refSha: "head-sha",
      snapshotId: "head:head-sha",
      totalLines: 4,
      startLine: 1,
      endLine: 4,
      rows: [
        { line: 1, text: "export function inspectTarget() {" },
        { line: 2, text: `  const filler = "${"y".repeat(420)}";` },
        { line: 3, text: "  return filler;" },
        { line: 4, text: "}" },
      ],
      truncated: false,
    })),
    searchCode: vi.fn(async () => ({
      ok: true as const,
      items: [],
      completeness: { status: "unknown" as const, reason: "gateway_does_not_report_completeness" },
    })),
    listDirectory: vi.fn(async () => ({
      ok: true as const,
      path: "",
      ref: "head" as const,
      refSha: "head-sha",
      snapshotId: "head:head-sha",
      entries: [],
      completeness: { status: "unknown" as const, reason: "gateway_does_not_report_completeness" },
    })),
  };

  let turn = 0;
  const complete = vi.fn(async (_m: unknown, ctx: unknown, opts: unknown) => {
    seenContexts.push(structuredClone(ctx) as { messages: unknown[] });
    seenOptions.push({ ...(opts as Record<string, unknown>) });
    turn++;
    if (turn <= 5) {
      return msg(
        [
          {
            type: "toolCall",
            id: `tc-${turn}`,
            name: "read_file",
            arguments: { path: `src/f${turn}.ts` },
          },
        ],
        "toolUse",
      );
    }
    return msg([{ type: "text", text: "done" }], "stop");
  });

  const loopOptions = {
    model: {
      id: "fixture-model",
      name: "fixture-model",
      provider: "custom",
      api: "openai-completions" as const,
      baseUrl: "http://127.0.0.1:8000/v1",
      reasoning: false,
      input: ["text"] as ("text" | "image")[],
      contextWindow: 32_000,
      maxTokens: 4096,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    },
    complete,
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 1024,
    compactionThresholdBytes: 900,
    maxTurns: 7,
    provider: "custom",
    modelId: "fixture-model",
    repoTools,
    sessionId: "acme/app#7:head-sha",
    cacheRetention: "long" as const,
    signal: AbortSignal.timeout(2_000),
  };

  await runBoundedAgentLoop(loopOptions);

  expect(turn).toBe(6);
  // Turn 3 (index 3) has only 1 oversized toolResult outside the 4-message tail, so prefix from turn 2 stays unmutated.
  expect(seenContexts[3]!.messages.slice(0, 5)).toEqual(seenContexts[2]!.messages.slice(0, 5));

  // Turn 4 (index 4) has 2 oversized toolResults outside the tail and compacts them in one batch.
  const turn4Tool1 = JSON.stringify(seenContexts[4]!.messages[2]);
  const turn4Tool2 = JSON.stringify(seenContexts[4]!.messages[4]);
  expect(turn4Tool1).toContain('\\"compacted\\":true');
  expect(turn4Tool2).toContain('\\"compacted\\":true');

  // Turn 5 (index 5) has only 1 new uncompacted oversized result outside the tail, so turn 4 prefix stays stable.
  expect(seenContexts[5]!.messages.slice(0, 9)).toEqual(seenContexts[4]!.messages.slice(0, 9));

  // Cache options forwarded to every complete() call.
  for (const opts of seenOptions) {
    expect(opts.sessionId).toBe("acme/app#7:head-sha");
    expect(opts.cacheRetention).toBe("long");
  }
});

test("runBoundedAgentLoop defaults cacheRetention to short when omitted", async () => {
  let capturedOpts: Record<string, unknown> | undefined;
  await runBoundedAgentLoop({
    model: {
      id: "fixture-model",
      name: "fixture-model",
      provider: "custom",
      api: "openai-completions" as const,
      baseUrl: "http://127.0.0.1:8000/v1",
      reasoning: false,
      input: ["text"] as ("text" | "image")[],
      contextWindow: 32_000,
      maxTokens: 4096,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    },
    complete: async (_m, _ctx, opts) => {
      capturedOpts = opts as Record<string, unknown>;
      return msg([{ type: "text", text: "ok" }], "stop");
    },
    systemPrompt: "sys",
    userPrompt: "diff",
    maxTokens: 512,
    compactionThresholdBytes: 50_000,
    maxTurns: 2,
    provider: "custom",
    modelId: "fixture-model",
    signal: AbortSignal.timeout(2_000),
  });

  expect(capturedOpts?.cacheRetention).toBe("short");
  expect(capturedOpts?.sessionId).toBeUndefined();
});

test("parsePatchRightLineText and hasInlineSuppression handle unscoped and scoped inline directives", () => {
  const patch = [
    "@@ -10,2 +10,9 @@",
    " // nostrivon",
    "+const rawSql = buildQuery(input);",
    "-const deleted = oldCall();",
    "+const safe = runTask(); // strivon-ignore[concurrency]",
    "+# strivon-ignore",
    "+const pythonExec = evalExpr();",
    "+/* nostrivon -- intentional fallback */",
    "+const fallback = true;",
    "+const secOnly = check(); // nostrivon: security, reliability",
  ].join("\n");

  const lineMap = parsePatchRightLineText(patch);
  expect(lineMap.get(10)).toBe("// nostrivon");
  expect(lineMap.get(11)).toBe("const rawSql = buildQuery(input);");
  expect(lineMap.get(12)).toBe("const safe = runTask(); // strivon-ignore[concurrency]");

  // Unscoped directive on preceding line (10 -> 11) and same line (14 -> 14)
  expect(hasInlineSuppression(lineMap, 11, "security")).toBe(true);
  expect(hasInlineSuppression(lineMap, 14, "reliability")).toBe(true);
  expect(hasInlineSuppression(lineMap, 16)).toBe(true);

  // Scoped directives match listed categories case-insensitively and ignore others
  expect(hasInlineSuppression(lineMap, 12, "Concurrency")).toBe(true);
  expect(hasInlineSuppression(lineMap, 12, "security")).toBe(false);
  expect(hasInlineSuppression(lineMap, 17, "reliability")).toBe(true);
  expect(hasInlineSuppression(lineMap, 17, "contract")).toBe(false);
  expect(hasInlineSuppression(lineMap, 17, undefined)).toBe(false);
});

test("filterFindings honors inline suppressions unless allowInlineSuppressions is false and blocks false_positive/wontfix memory", () => {
  const fpFalsePositive = fingerprintFinding("src/api.ts", "False positive SSRF warning");
  const fpWontfix = fingerprintFinding("src/api.ts", "Intentional synchronous fallback");

  const snapshot: Snapshot = {
    headSha: "head",
    baseSha: "base",
    title: "Inline suppressions",
    body: "",
    state: "open",
    isFork: false,
    draft: false,
    files: [
      {
        path: "src/api.ts",
        patch: [
          "@@ -1,1 +1,6 @@",
          "+// nostrivon",
          "+const a = riskyOne();",
          "+const b = riskyTwo(); // strivon-ignore: security",
          "+const c = normalOne();",
          "+const d = normalTwo();",
          "+const e = normalThree();",
        ].join("\n"),
        changedLines: [1, 2, 3, 4, 5, 6],
      },
    ],
    partial: false,
    trustedInstructions: "",
    memory: {
      prFindings: [
        {
          fingerprint: fpFalsePositive,
          path: "src/api.ts",
          line: 5,
          severity: "high",
          body: "False positive SSRF warning",
          status: "false_positive",
          headSha: "prev",
        },
        {
          fingerprint: fpWontfix,
          path: "src/api.ts",
          line: 6,
          severity: "medium",
          body: "Intentional synchronous fallback",
          status: "wontfix",
          headSha: "prev",
        },
      ],
      repoRules: [],
    },
  };

  const candidates = [
    {
      path: "src/api.ts",
      line: 2,
      category: "reliability",
      body: "Suppressed by preceding line nostrivon",
      severity: "high" as const,
    },
    {
      path: "src/api.ts",
      line: 3,
      category: "security",
      body: "Suppressed by same-line security directive",
      severity: "high" as const,
    },
    {
      path: "src/api.ts",
      line: 3,
      category: "reliability",
      body: "Different category not suppressed by security-scoped directive",
      severity: "medium" as const,
    },
    {
      path: "src/api.ts",
      line: 5,
      body: "False positive SSRF warning",
      severity: "high" as const,
    },
    {
      path: "src/api.ts",
      line: 6,
      body: "Intentional synchronous fallback",
      severity: "medium" as const,
    },
  ];

  const defaultResult = filterFindings(candidates, snapshot, {
    ignorePatterns: [],
    extraInstructions: "",
    maxFindings: 10,
    minSeverity: "low",
    verifyFindings: true,
    enableSuggestions: true,
  });
  expect(defaultResult.suppressedCount).toBe(2);
  expect(defaultResult.findings.map((f) => f.line)).toEqual([5, 3, 6]);
  // false_positive / wontfix memory suppresses the repeat notice, not the observation.
  expect(selectPublications(defaultResult.findings, snapshot).publications).toEqual([
    {
      path: "src/api.ts",
      line: 3,
      category: "reliability",
      body: "Different category not suppressed by security-scoped directive",
      severity: "medium",
    },
  ]);

  const disabledInlineResult = filterFindings(candidates, snapshot, {
    ignorePatterns: [],
    extraInstructions: "",
    maxFindings: 10,
    minSeverity: "low",
    verifyFindings: true,
    enableSuggestions: true,
    allowInlineSuppressions: false,
  });
  // Inline directives bypassed; memory repeats are still observations.
  expect(disabledInlineResult.suppressedCount).toBe(0);
  expect(disabledInlineResult.findings).toHaveLength(5);
  expect(
    selectPublications(disabledInlineResult.findings, snapshot).publications.map((f) => f.line),
  ).toEqual([2, 3, 3]);
});

test("formatNumberedPatch renders [ctx] lines and parseAndAnchorReview rejects findings anchored only in [ctx] scope", () => {
  const patch = "@@ -20,2 +20,2 @@\n-  return save(item);\n+  return saveUnsafe(item);";
  const expanded = [
    {
      hunkStartLine: 20,
      beforeLines: [
        { line: 12, text: "export function updateItem(user: User, item: Item) {" },
        { line: 13, text: "  if (!user.isAdmin) throw new Error('forbidden');" },
      ],
      afterLines: [{ line: 21, text: "}" }],
    },
  ];

  const rendered = formatNumberedPatch(patch, expanded);
  expect(rendered).toContain("~  12 [ctx] | export function updateItem(user: User, item: Item) {");
  expect(rendered).toContain("~  13 [ctx] |   if (!user.isAdmin) throw new Error('forbidden');");
  expect(rendered).toContain("-  20 |   return save(item);");
  expect(rendered).toContain("+  20 |   return saveUnsafe(item);");
  expect(rendered).toContain("~  21 [ctx] | }");

  const files = [
    {
      path: "src/items.ts",
      patch,
      changedLines: [20],
      hunkRightLines: [20],
      expandedContext: expanded,
    },
  ];

  // Line 12 is in [ctx] (> 3 lines outside hunkRightLines=[20]), so anchoring must reject it
  expect(() =>
    parseAndAnchorReview(
      JSON.stringify({
        summary: "Tried to anchor on [ctx] line",
        findings: [
          {
            path: "src/items.ts",
            line: 12,
            body: "Function header check",
            severity: "medium",
          },
        ],
      }),
      files,
    ),
  ).toThrow(/anchored/);

  // Line 20 inside hunkRightLines still anchors cleanly
  const valid = parseAndAnchorReview(
    JSON.stringify({
      summary: "Anchored on changed line",
      findings: [
        {
          path: "src/items.ts",
          line: 20,
          body: "Unsafe save path",
          severity: "high",
        },
      ],
    }),
    files,
  );
  expect(valid.findings).toHaveLength(1);
  expect(valid.findings[0]?.line).toBe(20);
});
