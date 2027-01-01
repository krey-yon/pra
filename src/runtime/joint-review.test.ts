import type { AssistantMessage, Context } from "@earendil-works/pi-ai";
import { expect, test, vi } from "vitest";
import type {
  RepoListResult,
  RepoReadResult,
  RepoSearchResult,
  RepoToolGateway,
  Run,
  Snapshot,
  SnapshotFile,
} from "../execution/contracts.ts";
import { createGeneration } from "./generation.ts";
import {
  buildJointSourcePacket,
  decideJointOutcome,
  runJointReview,
  validateJointDecisionOutput,
} from "./joint-review.ts";
import { discoverReviewLinks } from "./review-links.ts";

const modelConfig = {
  provider: "custom",
  modelId: "fixture-model",
  apiKey: "fixture-key",
  api: "openai-completions",
  baseUrl: "http://127.0.0.1:8000/v1",
  contextWindow: 32_000,
  maxTokens: 4096,
};

const modelObj = {
  id: "fixture-model",
  name: "fixture-model",
  provider: "custom",
  api: "openai-completions" as const,
  baseUrl: "http://127.0.0.1:8000/v1",
  reasoning: false,
  input: ["text"] as ("text" | "image")[],
  contextWindow: 32_000,
  maxTokens: 4096,
  cost: { input: 2, output: 8, cacheRead: 0.5, cacheWrite: 0 },
};

function assistantText(text: string): AssistantMessage {
  return {
    role: "assistant",
    api: "openai-completions",
    provider: "custom",
    model: "fixture-model",
    responseModel: "fixture-model",
    content: [{ type: "text", text }],
    stopReason: "stop",
    timestamp: Date.now(),
    usage: {
      input: 100,
      output: 30,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 130,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  } as AssistantMessage;
}

function makeGateway(
  sources: Record<string, string | null>,
  refShaOverride?: Record<string, string>,
): RepoToolGateway {
  return {
    readFile: vi.fn(async (filePath, ref, startLine = 1, endLine = 400): Promise<RepoReadResult> => {
      const content = sources[filePath];
      if (content === undefined || content === null) {
        return { ok: false, code: "not_found", message: "missing", retryable: false };
      }
      const allRows = content.split("\n").map((text, idx) => ({ line: idx + 1, text }));
      const rows = allRows.filter((row) => row.line >= startLine && row.line <= endLine);
      const refSha = refShaOverride?.[filePath] ?? "head-sha";
      return {
        ok: true,
        path: filePath,
        ref,
        refSha,
        snapshotId: `${ref}:${refSha}`,
        totalLines: allRows.length,
        startLine: rows[0]?.line ?? startLine,
        endLine: rows[rows.length - 1]?.line ?? endLine,
        rows,
        truncated: false,
      };
    }),
    searchCode: vi.fn(async (): Promise<RepoSearchResult> => ({
      ok: true,
      items: [],
      completeness: { status: "complete" },
    })),
    listDirectory: vi.fn(async (): Promise<RepoListResult> => ({
      ok: true,
      path: "",
      ref: "head",
      refSha: "head-sha",
      snapshotId: "head:head-sha",
      entries: [],
      completeness: { status: "complete" },
    })),
  };
}

test("decideJointOutcome matches Plan 05 examples/joint.mjs boundary gate", () => {
  const emitDays = (last: number) => Array.from({ length: last - 1 }, (_, i) => i + 1);
  expect(emitDays(31).at(-1)).toBe(30);
  expect(emitDays(31 + 1).at(-1)).toBe(31);

  const link = {
    key: "L",
    headSha: "h",
    anchorId: "B44",
    producerId: "A18",
    consumerId: "B44",
    adapterIds: ["C7"],
  };
  const receipt = {
    role: "join",
    callId: "r",
    headSha: "h",
    seenIds: ["A18", "B44", "C7"],
    completed: true,
  };
  const reply = {
    linkKey: "L",
    callId: "r",
    evidenceIds: receipt.seenIds,
    verdict: "confirmed" as const,
    trigger: "31-day month",
    expected: "1..31",
    observed: "1..30",
  };
  expect(decideJointOutcome({ link, reply, receipt })).toBe("send-to-verifier");
  expect(decideJointOutcome({ link, reply, receipt: { ...receipt, headSha: "old" } })).toBe("hold");
  expect(
    decideJointOutcome({ link, reply, receipt: { ...receipt, seenIds: ["A18", "B44"] } }),
  ).toBe("hold");
  expect(
    decideJointOutcome({ link, reply: { ...reply, verdict: "dismissed" }, receipt }),
  ).toBe("drop-hypothesis");
  expect(decideJointOutcome({ link, reply, receipt: { ...receipt, role: "review" } })).toBe("hold");
});

test("validateJointDecisionOutput rejects malformed, mismatched, unknown-ref, and incomplete confirmations", () => {
  const supplied = new Set(["E1", "E2"]);
  expect(validateJointDecisionOutput("", "L", "c1", supplied)).toEqual({
    ok: false,
    reason: "empty",
  });
  expect(
    validateJointDecisionOutput(
      JSON.stringify({ linkKey: "OTHER", verdict: "dismissed", evidenceIds: ["E1", "E2"], reason: "ok" }),
      "L",
      "c1",
      supplied,
    ),
  ).toEqual({ ok: false, reason: "mismatched_link_key" });
  expect(
    validateJointDecisionOutput(
      JSON.stringify({ linkKey: "L", verdict: "dismissed", evidenceIds: ["E9"], reason: "ok" }),
      "L",
      "c1",
      supplied,
    ),
  ).toEqual({ ok: false, reason: "unknown_evidence_id" });
  expect(
    validateJointDecisionOutput(
      JSON.stringify({ linkKey: "L", verdict: "confirmed", evidenceIds: ["E1", "E2"], reason: "bug" }),
      "L",
      "c1",
      supplied,
    ),
  ).toEqual({ ok: false, reason: "incomplete_confirmation" });
  expect(
    validateJointDecisionOutput(
      JSON.stringify({
        linkKey: "L",
        verdict: "confirmed",
        trigger: "31-day month",
        expected: "31 days",
        observed: "30 days",
        evidenceIds: ["E1", "E2"],
        reason: "exclusive bound drops last day",
      }),
      "L",
      "c1",
      supplied,
    ).ok,
  ).toBe(true);
});

test.each([
  {
    family: "calendar",
    producerFile: "packages/calendar/window.ts",
    producerSrc: "export function monthWindow(days: number) {\n  return { first: 1, last: days };\n}",
    consumerFile: "apps/reports/days.ts",
    consumerSrc:
      'import { monthWindow } from "../../packages/calendar/window";\nexport function emitAll(d: number) {\n  const range = monthWindow(d);\n  for (let day = range.first; day < range.last; day++) emit(day);\n}',
    adapterFile: "packages/calendar/adapter.ts",
    adapterSrc:
      'import { monthWindow } from "./window";\nexport function exclusiveWindow(d: number) {\n  const w = monthWindow(d);\n  return { first: w.first, last: w.last + 1 };\n}',
    adapterConsumerSrc:
      'import { exclusiveWindow } from "../../packages/calendar/adapter";\nexport function emitAll(d: number) {\n  const range = exclusiveWindow(d);\n  for (let day = range.first; day < range.last; day++) emit(day);\n}',
    trigger: "31-day month",
  },
  {
    family: "duration",
    producerFile: "packages/time/ttl.ts",
    producerSrc: "export function retryDelay(sec: number) {\n  return sec;\n}",
    consumerFile: "apps/worker/wait.ts",
    consumerSrc:
      'import { retryDelay } from "../../packages/time/ttl";\nexport function sleepRetry(sec: number) {\n  return setTimeout(run, retryDelay(sec));\n}',
    adapterFile: "packages/time/adapter.ts",
    adapterSrc:
      'import { retryDelay } from "./ttl";\nexport function retryDelayMs(sec: number) {\n  return retryDelay(sec) * 1000;\n}',
    adapterConsumerSrc:
      'import { retryDelayMs } from "../../packages/time/adapter";\nexport function sleepRetry(sec: number) {\n  return setTimeout(run, retryDelayMs(sec));\n}',
    trigger: "sec=5 waits 5ms instead of 5000ms",
  },
  {
    family: "schema",
    producerFile: "packages/api/user.ts",
    producerSrc: "export function formatUser(id: string) {\n  return { userId: id };\n}",
    consumerFile: "apps/web/profile.ts",
    consumerSrc:
      'import { formatUser } from "../../packages/api/user";\nexport function readId(id: string) {\n  return formatUser(id).id;\n}',
    adapterFile: "packages/api/adapter.ts",
    adapterSrc:
      'import { formatUser } from "./user";\nexport function legacyUser(id: string) {\n  const u = formatUser(id);\n  return { id: u.userId, userId: u.userId };\n}',
    adapterConsumerSrc:
      'import { legacyUser } from "../../packages/api/adapter";\nexport function readId(id: string) {\n  return legacyUser(id).id;\n}',
    trigger: "formatUser('u1').id is undefined",
  },
  {
    family: "pagination",
    producerFile: "packages/db/page.ts",
    producerSrc: "export function nextPage(cursor: string) {\n  return { items: [], continuation: cursor };\n}",
    consumerFile: "apps/sync/loop.ts",
    consumerSrc:
      'import { nextPage } from "../../packages/db/page";\nexport function drain(c: string) {\n  const p = nextPage(c);\n  if (p.items.length === 0) return [];\n  return p.items;\n}',
    adapterFile: "packages/db/adapter.ts",
    adapterSrc:
      'import { nextPage } from "./page";\nexport function terminalPage(c: string) {\n  const p = nextPage(c);\n  return { items: p.items, done: p.continuation === "" };\n}',
    adapterConsumerSrc:
      'import { terminalPage } from "../../packages/db/adapter";\nexport function drain(c: string) {\n  const p = terminalPage(c);\n  if (p.done) return [];\n  return p.items;\n}',
    trigger: "empty page with non-empty continuation stops sync",
  },
  {
    family: "ordering",
    producerFile: "packages/events/list.ts",
    producerSrc: "export function listEvents(rows: number[]) {\n  return [...rows].sort((a, b) => b - a);\n}",
    consumerFile: "apps/audit/oldest.ts",
    consumerSrc:
      'import { listEvents } from "../../packages/events/list";\nexport function firstOldest(rows: number[]) {\n  return listEvents(rows)[0];\n}',
    adapterFile: "packages/events/adapter.ts",
    adapterSrc:
      'import { listEvents } from "./list";\nexport function oldestFirst(rows: number[]) {\n  return [...listEvents(rows)].sort((a, b) => a - b);\n}',
    adapterConsumerSrc:
      'import { oldestFirst } from "../../packages/events/adapter";\nexport function firstOldest(rows: number[]) {\n  return oldestFirst(rows)[0];\n}',
    trigger: "rows=[1,2,3] returns 3 instead of 1",
  },
  {
    family: "error-handling",
    producerFile: "packages/http/call.ts",
    producerSrc: 'export function sendReq() {\n  return { status: "retry" };\n}',
    consumerFile: "apps/job/run.ts",
    consumerSrc:
      'import { sendReq } from "../../packages/http/call";\nexport function finishJob() {\n  const res = sendReq();\n  return res.status !== "failed";\n}',
    adapterFile: "packages/http/adapter.ts",
    adapterSrc:
      'import { sendReq } from "./call";\nexport function sendFinal() {\n  const res = sendReq();\n  if (res.status === "retry") return { status: "failed" };\n  return res;\n}',
    adapterConsumerSrc:
      'import { sendFinal } from "../../packages/http/adapter";\nexport function finishJob() {\n  const res = sendFinal();\n  return res.status !== "failed";\n}',
    trigger: "status=retry treated as success",
  },
])("matched defect vs clean control family: $family", async (fx) => {
  const mkSnap = (sources: Record<string, string>, files: SnapshotFile[]): Snapshot => ({
    headSha: "head-sha",
    baseSha: "base-sha",
    title: fx.family,
    body: "",
    state: "open",
    isFork: false,
    draft: false,
    files,
    partial: false,
    trustedInstructions: "",
    repoTools: makeGateway(sources),
  });

  // Defect variant
  const defectFiles: SnapshotFile[] = [
    { path: fx.producerFile, patch: `@@ -1,3 +1,3 @@\n+${fx.producerSrc.replace(/\n/g, "\n+")}`, changedLines: [2] },
    { path: fx.consumerFile, patch: `@@ -1,4 +1,4 @@\n+${fx.consumerSrc.replace(/\n/g, "\n+")}`, changedLines: [3] },
  ];
  const defectIdx = await discoverReviewLinks({
    headSha: "head-sha",
    files: defectFiles,
    fileToBundleKey: new Map([
      [fx.producerFile, "0"],
      [fx.consumerFile, "1"],
    ]),
    repoTools: makeGateway({ [fx.producerFile]: fx.producerSrc, [fx.consumerFile]: fx.consumerSrc }),
    signal: AbortSignal.timeout(2_000),
  });
  expect(defectIdx.eligibleLinks.length).toBeGreaterThanOrEqual(1);
  const defectOut = await runJointReview({
    link: defectIdx.eligibleLinks[0]!,
    snapshot: mkSnap({ [fx.producerFile]: fx.producerSrc, [fx.consumerFile]: fx.consumerSrc }, defectFiles),
    model: modelObj,
    complete: async () =>
      assistantText(
        JSON.stringify({
          linkKey: defectIdx.eligibleLinks[0]!.key,
          verdict: "confirmed",
          trigger: fx.trigger,
          expected: "matching contract",
          observed: "mismatch",
          evidenceIds: ["E1", "E2"],
          reason: `${fx.family} mismatch confirmed`,
        }),
      ),
    provider: "custom",
    modelId: "fixture-model",
    runId: `run-${fx.family}-defect`,
    attempt: 1,
    maxInputBytes: 24_000,
    signal: AbortSignal.timeout(2_000),
  });
  expect(defectOut.status).toBe("confirmed");
  expect(defectOut.gateAction).toBe("send-to-verifier");

  // Clean control with adapter
  const cleanFiles: SnapshotFile[] = [
    { path: fx.producerFile, patch: `@@ -1,3 +1,3 @@\n+${fx.producerSrc.replace(/\n/g, "\n+")}`, changedLines: [2] },
    { path: fx.adapterFile, patch: `@@ -1,4 +1,4 @@\n+${fx.adapterSrc.replace(/\n/g, "\n+")}`, changedLines: [3] },
    { path: fx.consumerFile, patch: `@@ -1,4 +1,4 @@\n+${fx.adapterConsumerSrc.replace(/\n/g, "\n+")}`, changedLines: [3] },
  ];
  const cleanSources = {
    [fx.producerFile]: fx.producerSrc,
    [fx.adapterFile]: fx.adapterSrc,
    [fx.consumerFile]: fx.adapterConsumerSrc,
  };
  const cleanIdx = await discoverReviewLinks({
    headSha: "head-sha",
    files: cleanFiles,
    fileToBundleKey: new Map([
      [fx.producerFile, "0"],
      [fx.adapterFile, "0"],
      [fx.consumerFile, "1"],
    ]),
    repoTools: makeGateway(cleanSources),
    signal: AbortSignal.timeout(2_000),
  });
  const adapterLink = cleanIdx.links.find((l) => l.adapterPaths.includes(fx.adapterFile))!;
  expect(adapterLink).toBeDefined();
  const cleanOut = await runJointReview({
    link: adapterLink,
    snapshot: mkSnap(cleanSources, cleanFiles),
    model: modelObj,
    complete: async () =>
      assistantText(
        JSON.stringify({
          linkKey: adapterLink.key,
          verdict: "dismissed",
          evidenceIds: ["E1", "E2", "E3"],
          reason: "Adapter reconciles contract before consumer",
        }),
      ),
    provider: "custom",
    modelId: "fixture-model",
    runId: `run-${fx.family}-clean`,
    attempt: 1,
    maxInputBytes: 24_000,
    signal: AbortSignal.timeout(2_000),
  });
  expect(cleanOut.status).toBe("dismissed");
  expect(cleanOut.gateAction).toBe("drop-hypothesis");
});

test("missing unreadable helper abstains with zero model calls and stale head fails closed", async () => {
  const link = {
    key: "k1",
    headSha: "head-sha",
    producer: "p1",
    consumer: "c1",
    producerPath: "packages/a.ts",
    producerLine: 1,
    consumerPath: "apps/b.ts",
    consumerLine: 1,
    symbol: "fn",
    relation: "caller" as const,
    anchorId: "c1",
    anchorPath: "apps/b.ts",
    anchorLine: 1,
    producerBundleKey: "0",
    consumerBundleKey: "1",
    sourceIds: [],
    adapterPaths: ["packages/missing-helper.ts"],
    counterexampleIds: [],
    testPaths: [],
    score: 8,
    ambiguity: "resolved" as const,
    required: false,
    reason: "test",
  };
  const missingPacket = await buildJointSourcePacket({
    link,
    snapshot: {
      headSha: "head-sha",
      baseSha: "base-sha",
      title: "missing",
      body: "",
      state: "open",
      isFork: false,
      draft: false,
      files: [],
      partial: false,
      trustedInstructions: "",
      repoTools: makeGateway({
        "packages/a.ts": "export function fn() { return 1; }",
        "apps/b.ts": "fn();",
        "packages/missing-helper.ts": null,
      }),
    },
    maxInputBytes: 24_000,
    signal: AbortSignal.timeout(2_000),
  });
  expect(missingPacket).toMatchObject({ ok: false, reason: "missing_required_source" });

  const stalePacket = await buildJointSourcePacket({
    link: { ...link, adapterPaths: [] },
    snapshot: {
      headSha: "head-sha",
      baseSha: "base-sha",
      title: "stale",
      body: "",
      state: "open",
      isFork: false,
      draft: false,
      files: [],
      partial: false,
      trustedInstructions: "",
      repoTools: makeGateway(
        {
          "packages/a.ts": "export function fn() { return 1; }",
          "apps/b.ts": "fn();",
        },
        { "packages/a.ts": "old-sha" },
      ),
    },
    maxInputBytes: 24_000,
    signal: AbortSignal.timeout(2_000),
  });
  expect(stalePacket).toMatchObject({ ok: false, reason: "stale_head" });
});

test("createGeneration end-to-end: 2 clean local bundles discover defect in enforce, skip in observe, hide in shadow, and skip 1-bundle PRs", async () => {
  const bigPad = `// ${"x".repeat(9_000)}`;
  const producerSrc = `export function getWindow(d: number) {\n  return { first: 1, last: d };\n}`;
  const consumerSrc = `import { getWindow } from "../../packages/calendar/window";\nexport function report(d: number) {\n  const range = getWindow(d);\n  for (let day = range.first; day < range.last; day++) emit(day);\n}`;

  const files: SnapshotFile[] = [
    {
      path: "packages/calendar/window.ts",
      patch: `@@ -1,4 +1,4 @@\n export function getWindow(d: number) {\n-  return { first: 1, last: d + 1 };\n+  return { first: 1, last: d };\n }\n ${bigPad}`,
      changedLines: [2],
    },
    {
      path: "apps/reports/days.ts",
      patch: `@@ -1,5 +1,5 @@\n import { getWindow } from "../../packages/calendar/window";\n export function report(d: number) {\n   const range = getWindow(d);\n+  for (let day = range.first; day < range.last; day++) emit(day);\n }\n ${bigPad}`,
      changedLines: [4],
    },
  ];
  const run: Run = {
    id: "run-joint",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "app",
    prNumber: 12,
    command: "review",
    requestedHead: "head-sha",
    headSha: "head-sha",
    actor: null,
    question: null,
    dedupeKey: "k",
    status: "running",
    output: null,
    attempts: 1,
  };

  const runMode = async (
    jointReviewMode: "observe" | "shadow" | "enforce",
    prFiles: SnapshotFile[],
    joinReply?: () => Promise<AssistantMessage>,
  ) => {
    const traces: Array<{ event: string; payload: Record<string, unknown> }> = [];
    let verifierSawBothSides = false;
    const complete = vi.fn(async (_m: unknown, ctx: Context) => {
      const sys = ctx.systemPrompt ?? "";
      if (sys.includes("independent cross-module contract checker")) {
        if (joinReply) return joinReply();
        const userText = typeof ctx.messages[0]?.content === "string" ? ctx.messages[0].content : "";
        const match = /Link key: ([^\n]+)/.exec(userText);
        return assistantText(
          JSON.stringify({
            linkKey: match?.[1] ?? "",
            verdict: "confirmed",
            trigger: "31-day month",
            expected: "days 1..31",
            observed: "days 1..30",
            severity: "high",
            category: "contract",
            title: "Inclusive end consumed exclusively",
            evidenceIds: ["E1", "E2"],
            reason: "Loop uses < range.last after range.last became inclusive",
          }),
        );
      }
      if (sys.includes("decisions")) {
        const userText = typeof ctx.messages[0]?.content === "string" ? ctx.messages[0].content : "";
        verifierSawBothSides =
          userText.includes("packages/calendar/window.ts") &&
          userText.includes("apps/reports/days.ts");
        return assistantText(
          JSON.stringify({
            decisions: [
              {
                index: 0,
                keep: true,
                evidence_status: "verified",
                trigger_condition: "31-day month",
                confidence: "high",
                confidence_score: 92,
                reason: "Verified across producer and consumer",
              },
            ],
          }),
        );
      }
      return assistantText(JSON.stringify({ summary: "Looks fine locally.", findings: [] }));
    });

    const snapshot: Snapshot = {
      headSha: "head-sha",
      baseSha: "base-sha",
      title: "Calendar range change",
      body: "",
      state: "open",
      isFork: false,
      draft: false,
      files: prFiles,
      partial: false,
      trustedInstructions: "",
      repoPolicy: {
        verifyFindings: true,
        maxFindings: 5,
        minSeverity: "low",
        enableSuggestions: false,
        ignorePatterns: [],
        extraInstructions: "",
      },
      repoTools: makeGateway({
        "packages/calendar/window.ts": producerSrc,
        "apps/reports/days.ts": consumerSrc,
      }),
      trace: (event, payload) => traces.push({ event, payload }),
    };

    const output = await createGeneration(
      { ...modelConfig, contextWindow: 12_000, maxTokens: 1_000 },
      complete,
      { jointReviewMode, maxJointChecks: 1 },
    ).generate(run, snapshot, AbortSignal.timeout(5_000));
    return { output, traces, verifierSawBothSides };
  };

  // Observe (default): discovers link, 0 join calls, 0 findings.
  const obs = await runMode("observe", files);
  expect(obs.traces.some((e) => e.payload.stage === "joint_links")).toBe(true);
  expect(obs.traces.filter((e) => e.payload.phase === "join")).toHaveLength(0);
  expect(obs.output.findings).toHaveLength(0);

  // Shadow: makes 1 billed join call, publishes 0 findings.
  const sh = await runMode("shadow", files);
  expect(sh.traces.filter((e) => e.payload.phase === "join")).toHaveLength(1);
  expect(sh.output.findings).toHaveLength(0);

  // Enforce: discovers defect even though BOTH local bundles returned findings: [], hydrates both sides into verifier, publishes 1 finding!
  const enf = await runMode("enforce", files);
  expect(enf.traces.filter((e) => e.payload.phase === "join")).toHaveLength(1);
  expect(enf.verifierSawBothSides).toBe(true);
  expect(enf.output.findings).toHaveLength(1);
  expect(enf.output.findings[0]!.body).toContain("packages/calendar/window.ts");

  // Single-bundle PR: 0 join calls and 0 joint trace events even in enforce mode.
  const oneBundle = await runMode("enforce", [files[0]!]);
  expect(oneBundle.traces.filter((e) => e.payload.phase === "join")).toHaveLength(0);
  expect(oneBundle.traces.some((e) => e.payload.stage === "joint_links")).toBe(false);

  // Optional joint check timeout still finishes cleanly without throwing.
  const timeoutRun = await runMode("enforce", files, async () => {
    throw new Error("ETIMEDOUT");
  });
  expect(timeoutRun.traces.some((e) => e.payload.stage === "joint_review" && e.payload.status === "failed")).toBe(
    true,
  );
  expect(timeoutRun.output.findings).toHaveLength(0);
});

test("buildJointSourcePacket includes base-diff block B1 and preexisting confirmations are dropped", async () => {
  const producerSrc = "export function getWindow(n: number) {\n  return n;\n}";
  const consumerSrc = 'import { getWindow } from "../pkg/win";\nexport const v = getWindow(3);';
  const files: SnapshotFile[] = [
    {
      path: "pkg/win.ts",
      patch: "@@ -1,3 +1,3 @@\n export function getWindow(n: number) {\n-  return n + 1;\n+  return n;\n }",
      changedLines: [2],
    },
    {
      path: "app/use.ts",
      patch: '@@ -1,2 +1,2 @@\n import { getWindow } from "../pkg/win";\n+export const v = getWindow(3);',
      changedLines: [2],
    },
  ];
  const index = await discoverReviewLinks({
    headSha: "head-sha",
    files,
    fileToBundleKey: new Map([
      ["pkg/win.ts", "b0"],
      ["app/use.ts", "b1"],
    ]),
    repoTools: makeGateway({ "pkg/win.ts": producerSrc, "app/use.ts": consumerSrc }),
    signal: AbortSignal.timeout(2_000),
  });
  const link = index.eligibleLinks[0]!;
  const snapshot: Snapshot = {
    headSha: "head-sha",
    baseSha: "base-sha",
    title: "Window change",
    body: "",
    state: "open",
    isFork: false,
    draft: false,
    files,
    partial: false,
    trustedInstructions: "",
    repoTools: makeGateway({ "pkg/win.ts": producerSrc, "app/use.ts": consumerSrc }),
  };

  const packet = await buildJointSourcePacket({
    link,
    snapshot,
    maxInputBytes: 24_000,
    signal: AbortSignal.timeout(2_000),
  });
  expect(packet.ok).toBe(true);
  if (!packet.ok) return;
  expect(packet.blocks.some((b) => b.id === "B1" && b.role === "base-diff")).toBe(true);
  expect(packet.sidecar.spans.every((s) => s.path !== "B1")).toBe(true);

  const outcome = await runJointReview({
    link,
    snapshot,
    model: modelObj,
    complete: async () =>
      assistantText(
        JSON.stringify({
          linkKey: link.key,
          verdict: "confirmed",
          preexisting: true,
          trigger: "n = 3",
          expected: "4",
          observed: "3",
          evidenceIds: [packet.producerId, packet.consumerId],
          reason: "Same behavior existed before this PR",
        }),
      ),
    provider: "custom",
    modelId: "fixture-model",
    runId: "r-pre",
    attempt: 1,
    maxInputBytes: 24_000,
    signal: AbortSignal.timeout(2_000),
  });
  expect(outcome.status).toBe("dismissed");
  expect(outcome.gateAction).toBe("drop-hypothesis");
  expect(outcome.reason).toBe("preexisting_defect");
});
