import { expect, test, vi } from "vitest";
import type {
  RepoListResult,
  RepoReadResult,
  RepoSearchResult,
  RepoToolGateway,
  SnapshotFile,
} from "../execution/contracts.ts";
import {
  buildDeclarationId,
  DEFAULT_JOINT_SCORE_THRESHOLD,
  discoverReviewLinks,
  MAX_CANDIDATE_LINKS_PER_RUN,
  MAX_LINKS_PER_PRODUCER,
} from "./review-links.ts";

function makeFile(filePath: string, patch: string, changedLines: number[]): SnapshotFile {
  return { path: filePath, patch, changedLines };
}

function makeGateway(sources: Record<string, string | null>): RepoToolGateway {
  return {
    readFile: vi.fn(async (filePath): Promise<RepoReadResult> => {
      const content = sources[filePath];
      if (content === undefined || content === null) {
        return { ok: false, code: "not_found", message: "missing", retryable: false };
      }
      const rows = content.split("\n").map((text, idx) => ({ line: idx + 1, text }));
      return {
        ok: true,
        path: filePath,
        ref: "head",
        refSha: "head-sha",
        snapshotId: "head:head-sha",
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
      refSha: "head-sha",
      snapshotId: "head:head-sha",
      entries: [],
      completeness: { status: "complete" },
    })),
  };
}

test("direct cross-bundle import and call scores >= threshold and is eligible", async () => {
  const producerSrc = [
    "export function getMonthWindow(daysInMonth: number) {",
    "  return { first: 1, last: daysInMonth };",
    "}",
  ].join("\n");
  const consumerSrc = [
    'import { getMonthWindow } from "../../packages/calendar/window";',
    "export function renderDays(days: number) {",
    "  const range = getMonthWindow(days);",
    "  for (let day = range.first; day < range.last; day++) emit(day);",
    "}",
  ].join("\n");

  const files = [
    makeFile(
      "packages/calendar/window.ts",
      "@@ -1,3 +1,3 @@\n export function getMonthWindow(daysInMonth: number) {\n-  return { first: 1, last: daysInMonth + 1 };\n+  return { first: 1, last: daysInMonth };\n }",
      [2],
    ),
    makeFile(
      "apps/reports/days.ts",
      "@@ -1,5 +1,5 @@\n import { getMonthWindow } from \"../../packages/calendar/window\";\n export function renderDays(days: number) {\n   const range = getMonthWindow(days);\n+  for (let day = range.first; day < range.last; day++) emit(day);\n }",
      [4],
    ),
  ];

  const index = await discoverReviewLinks({
    headSha: "head-sha",
    files,
    fileToBundleKey: new Map([
      ["packages/calendar/window.ts", "b0"],
      ["apps/reports/days.ts", "b1"],
    ]),
    repoTools: makeGateway({
      "packages/calendar/window.ts": producerSrc,
      "apps/reports/days.ts": consumerSrc,
    }),
    signal: AbortSignal.timeout(2_000),
  });

  expect(index.links).toHaveLength(1);
  expect(index.eligibleLinks).toHaveLength(1);
  expect(index.links[0]!.score).toBeGreaterThanOrEqual(DEFAULT_JOINT_SCORE_THRESHOLD);
  expect(index.links[0]!.producerPath).toBe("packages/calendar/window.ts");
  expect(index.links[0]!.consumerPath).toBe("apps/reports/days.ts");
  expect(index.links[0]!.ambiguity).toBe("resolved");
  expect(index.links[0]!.producer).toBe(
    buildDeclarationId("head-sha", "packages/calendar/window.ts", "getMonthWindow", 1, 3),
  );
});

test("aliased import, 1-hop re-export, and 1-hop adapter are resolved while symbol collision is rejected", async () => {
  const producerSrc = [
    "export function getWindow(days: number) {",
    "  return { first: 1, last: days };",
    "}",
  ].join("\n");
  const barrelSrc = 'export { getWindow as fetchWindow } from "./window";';
  const adapterSrc = [
    'import { getWindow } from "./window";',
    "export function adaptWindow(days: number) {",
    "  const w = getWindow(days);",
    "  return { first: w.first, last: w.last + 1 };",
    "}",
  ].join("\n");
  const aliasConsumer = [
    'import { getWindow as calcWindow } from "../packages/calendar/window";',
    "export function a(d: number) { return calcWindow(d); }",
  ].join("\n");
  const barrelConsumer = [
    'import { fetchWindow } from "../packages/calendar/index";',
    "export function b(d: number) { return fetchWindow(d); }",
  ].join("\n");
  const adapterConsumer = [
    'import { adaptWindow } from "../packages/calendar/adapter";',
    "export function c(d: number) { return adaptWindow(d); }",
  ].join("\n");
  const collisionConsumer = [
    'import { getWindow } from "unrelated-external-pkg";',
    "export function d(d: number) { return getWindow(d); }",
  ].join("\n");

  const files = [
    makeFile(
      "packages/calendar/window.ts",
      "@@ -1,3 +1,3 @@\n export function getWindow(days: number) {\n-  return { first: 1, last: days + 1 };\n+  return { first: 1, last: days };\n }",
      [2],
    ),
    makeFile("packages/calendar/index.ts", `@@ -1 +1 @@\n+${barrelSrc}`, [1]),
    makeFile("packages/calendar/adapter.ts", `@@ -1,5 +1,5 @@\n+${adapterSrc.replace(/\n/g, "\n+")}`, [4]),
    makeFile("apps/a.ts", `@@ -1,2 +1,2 @@\n+${aliasConsumer.replace(/\n/g, "\n+")}`, [2]),
    makeFile("apps/b.ts", `@@ -1,2 +1,2 @@\n+${barrelConsumer.replace(/\n/g, "\n+")}`, [2]),
    makeFile("apps/c.ts", `@@ -1,2 +1,2 @@\n+${adapterConsumer.replace(/\n/g, "\n+")}`, [2]),
    makeFile("apps/d.ts", `@@ -1,2 +1,2 @@\n+${collisionConsumer.replace(/\n/g, "\n+")}`, [2]),
  ];

  const index = await discoverReviewLinks({
    headSha: "h1",
    files,
    fileToBundleKey: new Map([
      ["packages/calendar/window.ts", "b0"],
      ["packages/calendar/index.ts", "b0"],
      ["packages/calendar/adapter.ts", "b0"],
      ["apps/a.ts", "b1"],
      ["apps/b.ts", "b2"],
      ["apps/c.ts", "b3"],
      ["apps/d.ts", "b4"],
    ]),
    repoTools: makeGateway({
      "packages/calendar/window.ts": producerSrc,
      "packages/calendar/index.ts": barrelSrc,
      "packages/calendar/adapter.ts": adapterSrc,
      "apps/a.ts": aliasConsumer,
      "apps/b.ts": barrelConsumer,
      "apps/c.ts": adapterConsumer,
      "apps/d.ts": collisionConsumer,
    }),
    signal: AbortSignal.timeout(2_000),
  });

  const consumers = index.links.map((l) => l.consumerPath);
  expect(consumers).toContain("apps/a.ts");
  expect(consumers).toContain("apps/b.ts");
  expect(consumers).toContain("apps/c.ts");
  expect(consumers).not.toContain("apps/d.ts");
  expect(index.rejectedNameOnly).toBeGreaterThanOrEqual(1);
  for (const link of index.links) {
    expect(link.ambiguity).toBe("resolved");
  }

  const reexportLink = index.links.find(
    (l) => l.producerPath === "packages/calendar/window.ts" && l.consumerPath === "apps/b.ts",
  )!;
  expect(reexportLink.adapterPaths).toEqual(["packages/calendar/index.ts"]);
  const adapterLink = index.links.find(
    (l) => l.producerPath === "packages/calendar/window.ts" && l.consumerPath === "apps/c.ts",
  )!;
  expect(adapterLink.adapterPaths).toEqual(["packages/calendar/adapter.ts"]);
  expect(adapterLink.counterexampleIds).toEqual(["h1:packages/calendar/adapter.ts"]);
});

test("same-bundle links are skipped, circular imports terminate, and dynamic dispatch is penalized", async () => {
  const aSrc = [
    'import { helperB } from "./b";',
    "export function helperA(x: number) { return x > 0 ? helperB(x) : 0; }",
  ].join("\n");
  const bSrc = [
    'import { helperA } from "./a";',
    "export function helperB(x: number) { return handlers[key](helperA(x)); }",
  ].join("\n");

  const sameBundle = await discoverReviewLinks({
    headSha: "h2",
    files: [
      makeFile("pkg/a.ts", "@@ -1,2 +1,2 @@\n+export function helperA(x: number) { return x > 0 ? helperB(x) : 0; }", [2]),
      makeFile("pkg/b.ts", "@@ -1,2 +1,2 @@\n+export function helperB(x: number) { return handlers[key](helperA(x)); }", [2]),
    ],
    fileToBundleKey: new Map([
      ["pkg/a.ts", "b0"],
      ["pkg/b.ts", "b0"],
    ]),
    repoTools: makeGateway({ "pkg/a.ts": aSrc, "pkg/b.ts": bSrc }),
    signal: AbortSignal.timeout(2_000),
  });
  expect(sameBundle.links).toHaveLength(0);
  expect(sameBundle.skippedSameBundle).toBeGreaterThanOrEqual(1);

  const crossBundle = await discoverReviewLinks({
    headSha: "h2",
    files: [
      makeFile("pkg/a.ts", "@@ -1,2 +1,2 @@\n+export function helperA(x: number) { return x > 0 ? helperB(x) : 0; }", [2]),
      makeFile("pkg/b.ts", "@@ -1,2 +1,2 @@\n+export function helperB(x: number) { return handlers[key](helperA(x)); }", [2]),
    ],
    fileToBundleKey: new Map([
      ["pkg/a.ts", "b0"],
      ["pkg/b.ts", "b1"],
    ]),
    repoTools: makeGateway({ "pkg/a.ts": aSrc, "pkg/b.ts": bSrc }),
    signal: AbortSignal.timeout(2_000),
  });
  const dynLink = crossBundle.links.find((l) => l.consumerPath === "pkg/b.ts")!;
  expect(dynLink.ambiguity).toBe("dynamic_dispatch");
  expect(dynLink.score).toBe(6);
  expect(crossBundle.eligibleLinks.find((l) => l.consumerPath === "pkg/b.ts")).toBeUndefined();
});

test("missing unreadable intermediate helper sets ambiguity missing_intermediate", async () => {
  const files = [
    makeFile(
      "packages/calendar/window.ts",
      "@@ -1,3 +1,3 @@\n export function getRange(n: number) {\n-  return n + 1;\n+  return n;\n }",
      [2],
    ),
    makeFile(
      "apps/reports/view.ts",
      '@@ -1,2 +1,2 @@\n+import { getRange } from "../missing/bridge";\n+export const out = getRange(31);',
      [2],
    ),
  ];
  const index = await discoverReviewLinks({
    headSha: "h3",
    files,
    fileToBundleKey: new Map([
      ["packages/calendar/window.ts", "b0"],
      ["apps/reports/view.ts", "b1"],
    ]),
    repoTools: makeGateway({
      "packages/calendar/window.ts": "export function getRange(n: number) { return n; }",
      "apps/reports/view.ts": 'import { getRange } from "../missing/bridge";\nexport const out = getRange(31);',
      "apps/missing/bridge.ts": null,
    }),
    signal: AbortSignal.timeout(2_000),
  });
  expect(index.links).toHaveLength(1);
  expect(index.links[0]!.ambiguity).toBe("missing_intermediate");
  expect(index.links[0]!.adapterPaths).toContain("apps/missing/bridge.ts");
});

test("bounds enforce MAX_LINKS_PER_PRODUCER and MAX_CANDIDATE_LINKS_PER_RUN with stable tie-break", async () => {
  const files: SnapshotFile[] = [
    makeFile(
      "packages/core/fn.ts",
      "@@ -1,2 +1,2 @@\n+export function compute(x: number) { return x > 0 ? x : 0; }",
      [1],
    ),
  ];
  const sources: Record<string, string> = {
    "packages/core/fn.ts": "export function compute(x: number) { return x > 0 ? x : 0; }",
  };
  const bundleMap = new Map<string, string>([["packages/core/fn.ts", "b0"]]);

  for (let i = 0; i < MAX_LINKS_PER_PRODUCER + 5; i++) {
    const p = `apps/c${String(i).padStart(2, "0")}.ts`;
    const src = `import { compute } from "../packages/core/fn";\nexport const v${i} = compute(${i});`;
    files.push(makeFile(p, `@@ -1,2 +1,2 @@\n+${src.replace(/\n/g, "\n+")}`, [2]));
    sources[p] = src;
    bundleMap.set(p, `b${i + 1}`);
  }

  const index = await discoverReviewLinks({
    headSha: "h4",
    files,
    fileToBundleKey: bundleMap,
    repoTools: makeGateway(sources),
    signal: AbortSignal.timeout(2_000),
  });

  expect(index.links.length).toBeLessThanOrEqual(MAX_LINKS_PER_PRODUCER);
  expect(index.links.length).toBeLessThanOrEqual(MAX_CANDIDATE_LINKS_PER_RUN);
  expect(index.truncated).toBe(true);
  for (let i = 1; i < index.links.length; i++) {
    const prev = index.links[i - 1]!;
    const curr = index.links[i]!;
    expect(prev.score > curr.score || (prev.score === curr.score && prev.key < curr.key)).toBe(
      true,
    );
  }
});

test("progression telemetry tracks unchanged consumers, Python imports, unsupported languages, and drop reasons", async () => {
  const files: SnapshotFile[] = [
    makeFile(
      "services/pricing.py",
      "@@ -1,3 +1,3 @@\n def calc_total(seconds: int):\n-    return seconds * 1000\n+    return seconds",
      [2],
    ),
    makeFile(
      "legacy/billing.rb",
      "@@ -1,2 +1,2 @@\n+def charge(amount)\n+  amount\n+end",
      [1],
    ),
    makeFile(
      "packages/core/orphan.ts",
      "@@ -1,2 +1,2 @@\n+export function unusedHelper(x: number) { return x === 0 ? 1 : x; }",
      [1],
    ),
  ];

  const gateway: RepoToolGateway = {
    readFile: vi.fn(async (filePath): Promise<RepoReadResult> => {
      const map: Record<string, string> = {
        "services/pricing.py": "def calc_total(seconds: int):\n    return seconds\n",
        "apps/worker.py":
          "from services.pricing import calc_total as compute_fee\n\ndef run(s: int):\n    return compute_fee(s)\n",
        "packages/core/orphan.ts":
          "export function unusedHelper(x: number) { return x === 0 ? 1 : x; }\n",
      };
      const text = map[filePath];
      if (!text) return { ok: false, code: "not_found", message: "missing", retryable: false };
      const rows = text.split("\n").map((t, i) => ({ line: i + 1, text: t }));
      return {
        ok: true,
        path: filePath,
        ref: "head",
        refSha: "h5",
        snapshotId: "head:h5",
        totalLines: rows.length,
        startLine: 1,
        endLine: rows.length,
        rows,
        truncated: false,
      };
    }),
    searchCode: vi.fn(async (query): Promise<RepoSearchResult> => {
      if (query === "calc_total") {
        return {
          ok: true,
          items: [{ path: "apps/worker.py", fragment: "compute_fee(s)" }],
          completeness: { status: "complete" },
        };
      }
      return { ok: true, items: [], completeness: { status: "complete" } };
    }),
    listDirectory: vi.fn(async (): Promise<RepoListResult> => ({
      ok: true,
      path: "",
      ref: "head",
      refSha: "h5",
      snapshotId: "head:h5",
      entries: [],
      completeness: { status: "complete" },
    })),
  };

  const index = await discoverReviewLinks({
    headSha: "h5",
    files,
    fileToBundleKey: new Map([
      ["services/pricing.py", "b0"],
      ["packages/core/orphan.ts", "b1"],
    ]),
    impactSummary: "- `calc_total` (services/pricing.py) | callers: apps/missing_caller.py:12 (run)",
    repoTools: gateway,
    signal: AbortSignal.timeout(2_000),
  });

  expect(index.eligibleChangedSymbols).toBeGreaterThanOrEqual(2);
  expect(index.resolvedConsumers).toBe(1);
  expect(index.unchangedConsumersResolved).toBe(1);
  expect(index.droppedByReason.unsupported_language).toBe(1);
  expect(index.droppedByReason.no_relevant_edge).toBeGreaterThanOrEqual(1);
  expect(index.droppedByReason.missing_source).toBe(1);

  const pyLink = index.links.find((l) => l.producerPath === "services/pricing.py")!;
  expect(pyLink).toBeDefined();
  expect(pyLink.consumerPath).toBe("apps/worker.py");
  expect(pyLink.consumerChanged).toBe(false);
  expect(pyLink.language).toBe("python");
  expect(pyLink.anchorPath).toBe("services/pricing.py");
  expect(pyLink.ambiguity).toBe("resolved");
});
