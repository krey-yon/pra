import type {
  ExpandedContextLine,
  ExpandedHunkContext,
  RepoToolGateway,
  SnapshotFile,
} from "../execution/contracts.ts";
import { matchGlob } from "./repo-policy.ts";
import { resolveToolAllowlist } from "./tools/registry.ts";

const lockfileNames = new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lockb",
  "bun.lock",
  "cargo.lock",
  "go.sum",
  "poetry.lock",
  "uv.lock",
  "pdm.lock",
  "flake.lock",
  "mix.lock",
  "gemfile.lock",
  "composer.lock",
  "pipfile.lock",
  "shrinkwrap.yaml",
]);

const generatedDirPrefixes = [
  "dist/",
  "build/",
  ".next/",
  "out/",
  "coverage/",
  "node_modules/",
  "vendor/",
  "__snapshots__/",
];

const generatedSuffixes = [
  ".min.js",
  ".min.mjs",
  ".min.css",
  ".bundle.js",
  ".js.map",
  ".d.ts.map",
  ".css.map",
  ".snap",
  ".tsbuildinfo",
  ".pb.go",
  "_pb2.py",
  ".g.dart",
  ".freezed.dart",
  ".generated.ts",
  ".generated.js",
  ".designer.cs",
];

const binaryExtensions = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".svg",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".pdf",
  ".zip",
  ".tar",
  ".gz",
  ".wasm",
  ".bin",
]);

export function classifyIgnoredPath(
  filePath: string,
  ignorePatterns: readonly string[] = [],
): string | null {
  const lower = filePath.toLowerCase();
  const base = lower.split("/").pop() ?? lower;
  if (lockfileNames.has(base)) return "lockfile";
  if (generatedDirPrefixes.some((p) => lower.startsWith(p) || lower.includes(`/${p}`))) {
    return "generated/build artifact";
  }
  if (generatedSuffixes.some((ext) => lower.endsWith(ext))) {
    return "generated/minified asset";
  }
  const dot = base.lastIndexOf(".");
  if (dot !== -1 && binaryExtensions.has(base.slice(dot))) {
    return "binary/media asset";
  }
  if (ignorePatterns.some((pattern) => matchGlob(pattern, filePath))) {
    return "repo ignore policy";
  }
  return null;
}

export type ParsedHunks = {
  changedLines: number[];
  hunkRightLines: number[];
  deletedLines: number[];
};

/**
 * Extracts added line numbers, all valid right-side lines within diff hunks
 * (additions + unchanged context lines), and old-side deleted line numbers.
 */
export function parsePatchHunks(patch: string): ParsedHunks {
  const changedLines: number[] = [];
  const hunkRightLines: number[] = [];
  const deletedLines: number[] = [];
  let newLine: number | undefined;
  let oldLine: number | undefined;

  for (const text of patch.split("\n")) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      continue;
    }
    if (newLine === undefined || oldLine === undefined || text.startsWith("\\")) continue;
    if (text.startsWith("+")) {
      changedLines.push(newLine);
      hunkRightLines.push(newLine);
      newLine++;
    } else if (text.startsWith("-")) {
      deletedLines.push(oldLine);
      oldLine++;
    } else {
      hunkRightLines.push(newLine);
      oldLine++;
      newLine++;
    }
  }
  return { changedLines, hunkRightLines, deletedLines };
}

function formatContextLine(entry: ExpandedContextLine): string {
  return `~${String(entry.line).padStart(4)} [ctx] | ${entry.text}`;
}

/**
 * Returns whitespace-normalized content for every right-side line (added + context)
 * in the patch, keyed by its new-file line number. Used for content-anchored identity.
 */
export function extractRightLineContents(patch: string): Map<number, string> {
  const contents = new Map<number, string>();
  let newLine: number | undefined;
  let oldLine: number | undefined;
  for (const text of patch.split("\n")) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      continue;
    }
    if (newLine === undefined || oldLine === undefined || text.startsWith("\\")) continue;
    if (text.startsWith("+")) {
      contents.set(newLine, normalizeContentLine(text.slice(1)));
      newLine++;
    } else if (text.startsWith("-")) {
      oldLine++;
    } else {
      contents.set(newLine, normalizeContentLine(text.startsWith(" ") ? text.slice(1) : text));
      oldLine++;
      newLine++;
    }
  }
  return contents;
}

export function normalizeContentLine(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

/**
 * Annotates every diff hunk line with explicit line numbers so LLMs do not have
 * to mentally count lines from `@@` headers. When `expandedContext` is provided,
 * read-only enclosing context lines are rendered with `[ctx]` markers.
 */
export function formatNumberedPatch(
  patch: string,
  expandedContext?: readonly ExpandedHunkContext[],
): string {
  const byStartLine = new Map<number, ExpandedHunkContext>();
  if (expandedContext?.length) {
    for (const ctx of expandedContext) {
      byStartLine.set(ctx.hunkStartLine, ctx);
    }
  }

  const out: string[] = [];
  let newLine: number | undefined;
  let oldLine: number | undefined;
  let activeExpanded: ExpandedHunkContext | undefined;

  const flushAfterLines = () => {
    if (activeExpanded?.afterLines?.length) {
      for (const entry of activeExpanded.afterLines) {
        out.push(formatContextLine(entry));
      }
    }
    activeExpanded = undefined;
  };

  for (const text of patch.split("\n")) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(text);
    if (hunk) {
      flushAfterLines();
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      out.push(`@@ -${hunk[1]} +${hunk[2]} @@${hunk[3] ?? ""}`);
      activeExpanded = byStartLine.get(newLine);
      if (activeExpanded?.beforeLines.length) {
        for (const entry of activeExpanded.beforeLines) {
          out.push(formatContextLine(entry));
        }
      }
      continue;
    }
    if (newLine === undefined || oldLine === undefined || text.startsWith("\\")) {
      out.push(text);
      continue;
    }
    if (text.startsWith("+")) {
      out.push(`+${String(newLine).padStart(4)} | ${text.slice(1)}`);
      newLine++;
    } else if (text.startsWith("-")) {
      out.push(`-${String(oldLine).padStart(4)} | ${text.slice(1)}`);
      oldLine++;
    } else {
      out.push(` ${String(newLine).padStart(4)} | ${text.startsWith(" ") ? text.slice(1) : text}`);
      oldLine++;
      newLine++;
    }
  }
  flushAfterLines();
  return out.join("\n");
}

export function isTestFilePath(path: string): boolean {
  const lower = path.toLowerCase();
  return (
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(lower) ||
    /_test\.(go|py|rs)$/.test(lower) ||
    lower.includes("/__tests__/") ||
    lower.startsWith("tests/") ||
    /(^|\/)test_[^/]+\.[a-z0-9]+$/.test(lower)
  );
}

/** Normalized basename stem used to pair source and test files (foo.ts <-> foo.test.ts/test_foo.py). */
export function testStem(path: string): string {
  const base = (path.split("/").pop() ?? path).toLowerCase();
  const dot = base.lastIndexOf(".");
  let name = dot > 0 ? base.slice(0, dot) : base;
  name = name
    .replace(/^test_/, "")
    .replace(/\.(test|spec)$/, "")
    .replace(/_test$/, "")
    .replace(/^test_/, "");
  return name;
}

function moduleKeyFor(path: string): string {
  const parts = path.split("/");
  return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : (parts[0] ?? "root");
}

/** Groups a changed source file and its matching changed test file into one atomic unit. */
function buildPairUnits(files: readonly SnapshotFile[]): SnapshotFile[][] {
  const groups = new Map<string, SnapshotFile[]>();
  for (const file of files) {
    const stem = testStem(file.path);
    const list = groups.get(stem) ?? [];
    list.push(file);
    groups.set(stem, list);
  }
  const consumed = new Set<SnapshotFile>();
  const units: SnapshotFile[][] = [];
  for (const file of files) {
    if (consumed.has(file)) continue;
    const group = groups.get(testStem(file.path)) ?? [file];
    const source = group.find((candidate) => !isTestFilePath(candidate.path));
    const tests = group.filter((candidate) => isTestFilePath(candidate.path));
    if (source && tests.length > 0) {
      const unit = [source, ...tests];
      for (const member of unit) consumed.add(member);
      units.push(unit);
    } else {
      consumed.add(file);
      units.push([file]);
    }
  }
  return units;
}

function filePriorityScore(file: SnapshotFile): number {
  const lower = file.path.toLowerCase();
  const isDoc =
    lower.endsWith(".md") ||
    lower.endsWith(".txt") ||
    lower.startsWith("docs/") ||
    lower.includes("/docs/");
  const isTest = isTestFilePath(lower);
  const isSecurityOrMigration =
    lower.includes("auth") ||
    lower.includes("security") ||
    lower.includes("crypto") ||
    lower.includes("permission") ||
    lower.includes("sql") ||
    lower.startsWith("migrations/");
  let score = 50;
  if (isSecurityOrMigration) score += 30;
  if (isTest) score -= 10;
  if (isDoc) score -= 25;
  if (lower.endsWith(".json") || lower.endsWith(".yml") || lower.endsWith(".yaml")) score -= 5;
  return score;
}

export function prioritizeFiles(files: readonly SnapshotFile[]): SnapshotFile[] {
  return [...files].sort((a, b) => filePriorityScore(b) - filePriorityScore(a));
}

function estimatedExpandedContextBytes(file: SnapshotFile): number {
  if (!file.expandedContext?.length) return 0;
  let bytes = 0;
  for (const ctx of file.expandedContext) {
    for (const entry of ctx.beforeLines) {
      bytes += Buffer.byteLength(formatContextLine(entry), "utf8") + 1;
    }
    if (ctx.afterLines) {
      for (const entry of ctx.afterLines) {
        bytes += Buffer.byteLength(formatContextLine(entry), "utf8") + 1;
      }
    }
  }
  return bytes;
}

function estimatedFileBytes(file: SnapshotFile): number {
  return Buffer.byteLength(file.patch, "utf8") + estimatedExpandedContextBytes(file);
}

/**
 * Splits a large PR into cohesive module/directory bundles for divide-and-conquer
 * agentic review so tail files are not silently starved.
 */
export function groupFilesForReview(
  files: readonly SnapshotFile[],
  maxBundleBytes: number,
  maxFilesPerBundle = 10,
): SnapshotFile[][] {
  if (files.length === 0) return [];
  const totalBytes = files.reduce((sum, f) => sum + estimatedFileBytes(f), 0);
  if (files.length <= maxFilesPerBundle && totalBytes <= maxBundleBytes) {
    return [[...files]];
  }

  // Group by 2-segment module key (e.g. `src/runtime`, `site/src`) while keeping paired test/impl together.
  const buckets = new Map<string, SnapshotFile[][]>();
  for (const unit of buildPairUnits(files)) {
    const key = moduleKeyFor(unit[0]!.path);
    const list = buckets.get(key) ?? [];
    list.push(unit);
    buckets.set(key, list);
  }

  // Order module buckets by their highest filePriorityScore so security/auth/migration
  // modules always claim the leading bundle slots ahead of docs/config/low-priority modules.
  const orderedBuckets = [...buckets.values()]
    .map((units) => ({
      units,
      maxScore: Math.max(...units.flatMap((unit) => unit.map(filePriorityScore))),
    }))
    .sort((a, b) => b.maxScore - a.maxScore);

  const bundles: SnapshotFile[][] = [];
  let current: SnapshotFile[] = [];
  let currentBytes = 0;

  for (const { units } of orderedBuckets) {
    for (const unit of units) {
      const unitBytes = unit.reduce(
        (sum, file) => sum + Math.max(512, estimatedFileBytes(file)),
        0,
      );
      const wouldExceed =
        current.length + unit.length > maxFilesPerBundle ||
        (current.length > 0 && currentBytes + unitBytes > maxBundleBytes);
      if (wouldExceed) {
        if (current.length > 0) bundles.push(current);
        current = [];
        currentBytes = 0;
      }
      if (unit.length > maxFilesPerBundle || unitBytes > maxBundleBytes) {
        // Never split a paired source/test unit even if it alone exceeds bundle budgets.
        if (current.length > 0) {
          bundles.push(current);
          current = [];
          currentBytes = 0;
        }
        bundles.push(unit);
        continue;
      }
      current.push(...unit);
      currentBytes += unitBytes;
    }
  }
  if (current.length > 0) bundles.push(current);
  return bundles;
}

export type RelatedTestEntry = { path: string; headers: string[]; changed: boolean };

function extractTestHeaders(text: string): string[] {
  const headers: string[] = [];
  for (const rawLine of text.split("\n")) {
    const line = rawLine
      .replace(/^\s*\d+\s*\|\s?/, "")
      .replace(/^[+-]\s?/, "")
      .trim();
    const match = /^(?:describe|it|test)(?:\.(?:only|skip|each))?\s*\(\s*(['"`])(.{2,120}?)\1/.exec(
      line,
    );
    if (match?.[2]) {
      const header = match[2].trim();
      if (!headers.includes(header)) headers.push(header);
      if (headers.length >= 8) break;
    }
  }
  return headers;
}

function testPathCandidates(sourcePath: string): string[] {
  const dir = sourcePath.includes("/") ? sourcePath.slice(0, sourcePath.lastIndexOf("/")) : "";
  const base = (sourcePath.split("/").pop() ?? sourcePath).replace(/\.[^.]+$/, "");
  const prefix = dir ? `${dir}/` : "";
  const stem = testStem(sourcePath);
  return [
    `${prefix}${base}.test.ts`,
    `${prefix}${base}.spec.ts`,
    `${prefix}${base}.test.tsx`,
    `${prefix}${base}.spec.tsx`,
    `${prefix}__tests__/${base}.test.ts`,
    `${prefix}${base}_test.ts`,
    `tests/test_${stem}.py`,
    `tests/${stem}_test.py`,
  ];
}

/**
 * Lightweight PR-time test pairing pass: resolves changed sibling test files and extracts
 * describe/it/test headers into a concise prompt summary.
 */
export async function buildTestContextSummary(options: {
  files: readonly SnapshotFile[];
  repoTools?: RepoToolGateway | undefined;
  allowedTools?: ReadonlySet<string>;
  signal?: AbortSignal;
}): Promise<string> {
  const { files, repoTools, signal } = options;
  const allowlist = options.allowedTools ?? resolveToolAllowlist({ phase: "prefetch" });
  const sourceFiles = files.filter((file) => !isTestFilePath(file.path));
  const changedTests = files.filter((file) => isTestFilePath(file.path));
  if (sourceFiles.length === 0) return "";
  const entries: RelatedTestEntry[] = [];

  for (const source of sourceFiles.slice(0, 6)) {
    const stem = testStem(source.path);
    const pairedChanged = changedTests.filter((test) => testStem(test.path) === stem);
    if (pairedChanged.length > 0) {
      for (const test of pairedChanged.slice(0, 2)) {
        entries.push({
          path: test.path,
          headers: extractTestHeaders(test.patch),
          changed: true,
        });
      }
      continue;
    }
    if (!repoTools || signal?.aborted || !allowlist.has("read_file")) continue;
    const candidates = testPathCandidates(source.path);
    let found = 0;
    for (const candidate of candidates) {
      if (found >= 2 || entries.length >= 12) break;
      if (signal?.aborted) break;
      try {
        const res = await repoTools.readFile(candidate, "head", 1, 140, signal);
        if (!res.ok) continue;
        entries.push({
          path: res.path,
          headers: extractTestHeaders(res.rows.map((row) => row.text).join("\n")),
          changed: false,
        });
        found++;
      } catch {
        // Test context is best-effort; never fail the review run.
      }
    }
  }

  if (entries.length === 0) return "";
  const lines = entries.map((entry) => {
    const headerText = entry.headers.length ? `: ${entry.headers.join("; ")}` : "";
    return `- ${entry.path}${entry.changed ? " (in PR diff)" : ""}${headerText}`;
  });
  return lines.join("\n").slice(0, 2_500);
}
