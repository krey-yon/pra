import { expect, test, vi } from "vitest";
import type {
  RepoListResult,
  RepoReadResult,
  RepoSearchResult,
  RepoToolGateway,
  SnapshotFile,
} from "../execution/contracts.ts";
import { areCausallyEquivalentFindings, deriveStableIssueKey } from "./causal-dedupe.ts";
import { evaluateIssueRecheck } from "./recheck.ts";
import { discoverReviewLinks } from "./review-links.ts";

type CorpusPair = {
  name: string;
  symbol: string;
  predicate: string;
  positiveProducer: string;
  positiveConsumer: string;
  cleanControlConsumer: string;
  positivePatch: string;
  trigger: string;
  decoyPath: string;
};

const CORPUS: CorpusPair[] = [
  {
    name: "cursor",
    symbol: "nextPage",
    predicate: "cursor_zero",
    positiveProducer: "export function nextPage(cursor: number) { return cursor === 0 ? 0 : cursor + 1; }",
    positiveConsumer:
      'import { nextPage } from "../pkg/cursor";\nexport function drain(c: number) { const n = nextPage(c); if (!n) return []; return [n]; }',
    cleanControlConsumer:
      'import { nextPage } from "../pkg/cursor";\nexport function drain(c: number) { const n = nextPage(c); if (n === null) return []; return [n]; }',
    positivePatch: "@@ -1,1 +1,1 @@\n-export function nextPage(cursor: number) { return cursor === 0 ? null : cursor + 1; }\n+export function nextPage(cursor: number) { return cursor === 0 ? 0 : cursor + 1; }",
    trigger: "cursor=0",
    decoyPath: "pkg/decoy_cursor.ts",
  },
  {
    name: "units",
    symbol: "retryDelay",
    predicate: "seconds_millis",
    positiveProducer: "export function retryDelay(attempts: number) { return attempts * 2; } // seconds",
    positiveConsumer:
      'import { retryDelay } from "../pkg/units";\nexport function schedule(a: number) { return setTimeout(() => {}, retryDelay(a)); }',
    cleanControlConsumer:
      'import { retryDelay } from "../pkg/units";\nexport function schedule(a: number) { return setTimeout(() => {}, retryDelay(a) * 1000); }',
    positivePatch: "@@ -1,1 +1,1 @@\n-export function retryDelay(attempts: number) { return attempts * 2000; }\n+export function retryDelay(attempts: number) { return attempts * 2; }",
    trigger: "attempts=1",
    decoyPath: "pkg/decoy_units.ts",
  },
  {
    name: "range",
    symbol: "getWindow",
    predicate: "inclusive_exclusive",
    positiveProducer: "export function getWindow(end: number) { return { start: 1, end }; }",
    positiveConsumer:
      'import { getWindow } from "../pkg/range";\nexport function loop(n: number) { const w = getWindow(n); for (let i = w.start; i < w.end; i++) emit(i); }',
    cleanControlConsumer:
      'import { getWindow } from "../pkg/range";\nexport function loop(n: number) { const w = getWindow(n); for (let i = w.start; i <= w.end; i++) emit(i); }',
    positivePatch: "@@ -1,1 +1,1 @@\n-export function getWindow(end: number) { return { start: 1, end: end + 1 }; }\n+export function getWindow(end: number) { return { start: 1, end }; }",
    trigger: "end=31",
    decoyPath: "pkg/decoy_range.ts",
  },
  {
    name: "ordering",
    symbol: "listItems",
    predicate: "order_reverse",
    positiveProducer: "export function listItems(items: number[]) { return [...items].reverse(); }",
    positiveConsumer:
      'import { listItems } from "../pkg/ordering";\nexport function firstItem(xs: number[]) { return listItems(xs)[0]; }',
    cleanControlConsumer:
      'import { listItems } from "../pkg/ordering";\nexport function firstItem(xs: number[]) { return [...listItems(xs)].sort((a, b) => a - b)[0]; }',
    positivePatch: "@@ -1,1 +1,1 @@\n-export function listItems(items: number[]) { return [...items]; }\n+export function listItems(items: number[]) { return [...items].reverse(); }",
    trigger: "items=[1,2,3]",
    decoyPath: "pkg/decoy_ordering.ts",
  },
  {
    name: "empty",
    symbol: "fetchRows",
    predicate: "empty_stale",
    positiveProducer: "export function fetchRows(ok: boolean) { return ok ? [1] : []; }",
    positiveConsumer:
      'import { fetchRows } from "../pkg/empty";\nexport function sync(ok: boolean, prev: number[]) { const r = fetchRows(ok); if (r.length) return r; return prev; }',
    cleanControlConsumer:
      'import { fetchRows } from "../pkg/empty";\nexport function sync(ok: boolean) { return fetchRows(ok); }',
    positivePatch: "@@ -1,1 +1,1 @@\n-export function fetchRows(ok: boolean) { return ok ? [1] : null; }\n+export function fetchRows(ok: boolean) { return ok ? [1] : []; }",
    trigger: "ok=false",
    decoyPath: "pkg/decoy_empty.ts",
  },
  {
    name: "fallback",
    symbol: "readConfig",
    predicate: "removed_fallback",
    positiveProducer: "export function readConfig(env: Record<string, string>) { return env.TIMEOUT; }",
    positiveConsumer:
      'import { readConfig } from "../pkg/fallback";\nexport function run(env: Record<string, string>) { return Number(readConfig(env)); }',
    cleanControlConsumer:
      'import { readConfig } from "../pkg/fallback";\nexport function run(env: Record<string, string>) { return Number(readConfig(env) ?? "30"); }',
    positivePatch: '@@ -1,1 +1,1 @@\n-export function readConfig(env: Record<string, string>) { return env.TIMEOUT ?? "30"; }\n+export function readConfig(env: Record<string, string>) { return env.TIMEOUT; }',
    trigger: "env={}",
    decoyPath: "pkg/decoy_fallback.ts",
  },
];

function makeGateway(sources: Record<string, string>): RepoToolGateway {
  return {
    readFile: vi.fn(async (filePath): Promise<RepoReadResult> => {
      const text = sources[filePath];
      if (!text) return { ok: false, code: "not_found", message: "missing", retryable: false };
      const rows = text.split("\n").map((t, i) => ({ line: i + 1, text: t }));
      return {
        ok: true,
        path: filePath,
        ref: "head",
        refSha: "h-corpus",
        snapshotId: "head:h-corpus",
        totalLines: rows.length,
        startLine: 1,
        endLine: rows.length,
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
      refSha: "h-corpus",
      snapshotId: "head:h-corpus",
      entries: [],
      completeness: { status: "complete" },
    })),
  };
}

test.each(CORPUS)(
  "6-pair corpus ($name): resolves true causal path, rejects decoy, and preserves identity across shift/rename",
  async (pair) => {
    const producerPath = `pkg/${pair.name}.ts`;
    const consumerPath = `app/${pair.name}_use.ts`;
    const files: SnapshotFile[] = [
      { path: producerPath, patch: pair.positivePatch, changedLines: [1] },
      {
        path: consumerPath,
        patch: `@@ -1,2 +1,2 @@\n+${pair.positiveConsumer.replace(/\n/g, "\n+")}`,
        changedLines: [2],
      },
      {
        path: pair.decoyPath,
        patch: `@@ -1,1 +1,1 @@\n+export const decoy = "${pair.symbol}";`,
        changedLines: [1],
      },
    ];

    const index = await discoverReviewLinks({
      headSha: "h-corpus",
      files,
      fileToBundleKey: new Map([
        [producerPath, "b0"],
        [consumerPath, "b1"],
        [pair.decoyPath, "b2"],
      ]),
      repoTools: makeGateway({
        [producerPath]: pair.positiveProducer,
        [consumerPath]: pair.positiveConsumer,
        [pair.decoyPath]: `export const decoy = "${pair.symbol}";`,
      }),
      signal: AbortSignal.timeout(2_000),
    });

    expect(index.eligibleLinks.length).toBeGreaterThanOrEqual(1);
    expect(index.eligibleLinks.some((l) => l.consumerPath === consumerPath)).toBe(true);
    expect(index.links.some((l) => l.consumerPath === pair.decoyPath)).toBe(false);
    expect(index.rejectedNameOnly).toBeGreaterThanOrEqual(1);

    // Line shift + corroborated rename preserves causal equivalence and stable issue key.
    const orig = {
      path: consumerPath,
      line: 2,
      category: "contract" as const,
      body: `Trigger ${pair.trigger} fails for ${pair.symbol} (${pair.predicate})`,
    };
    const shiftedRenamed = {
      ...orig,
      path: `app/renamed_${pair.name}_use.ts`,
      line: 4,
    };
    expect(
      areCausallyEquivalentFindings(orig, shiftedRenamed, {
        lineProximity: 2,
        renameAliases: new Map([[consumerPath, shiftedRenamed.path]]),
      }),
    ).toBe("equivalent");

    const key = deriveStableIssueKey({
      repository: "acme/corpus",
      scopedSymbol: pair.symbol,
      operation: pair.name,
      predicate: pair.predicate,
      failureType: "contract",
    });

    // Partial fix (one caller only -> incomplete coverage) stays unknown.
    const partialFix = evaluateIssueRecheck({
      issueId: key,
      evaluatedHead: "h-partial",
      originalTrigger: pair.trigger,
      currentDependencyVersionIds: [`${producerPath}@v2`],
      supportingReceiptIds: ["r-1"],
      verificationPolicy: "strict",
      historyIntact: true,
      dependencyCoverageComplete: false,
    });
    expect(partialFix.result).toBe("unknown");

    // Complete fix -> fix_verified with auto-resolve disabled.
    const fullFix = evaluateIssueRecheck({
      issueId: key,
      evaluatedHead: "h-fixed",
      originalTrigger: pair.trigger,
      currentDependencyVersionIds: [`${producerPath}@v3`],
      supportingReceiptIds: ["r-2"],
      verificationPolicy: "strict",
      historyIntact: true,
      dependencyCoverageComplete: true,
      triggerFailedBeforeAndSucceededAfter: true,
    });
    expect(fullFix.result).toBe("fix_verified");
    expect(fullFix.autoExternalResolutionAllowed).toBe(false);

    // Later regression -> regressed, notify once.
    const regression = evaluateIssueRecheck({
      issueId: key,
      evaluatedHead: "h-regressed",
      originalTrigger: pair.trigger,
      currentDependencyVersionIds: [`${producerPath}@v4`],
      verificationPolicy: "strict",
      historyIntact: true,
      dependencyCoverageComplete: true,
      priorFixVerified: true,
      triggerReproduced: true,
    });
    expect(regression.result).toBe("regressed");
    expect(regression.publicationAction).toBe("notify_once_regression");
  },
);
