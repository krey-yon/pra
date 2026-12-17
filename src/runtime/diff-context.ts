import type { SnapshotFile } from "../execution/contracts.ts";
import { matchGlob } from "./repo-policy.ts";

const lockfileNames = new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lockb",
  "bun.lock",
  "cargo.lock",
  "go.sum",
  "poetry.lock",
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
  ".min.css",
  ".bundle.js",
  ".js.map",
  ".css.map",
  ".snap",
  ".tsbuildinfo",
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
 * to mentally count lines from `@@` headers.
 */
export function formatNumberedPatch(patch: string): string {
  const out: string[] = [];
  let newLine: number | undefined;
  let oldLine: number | undefined;

  for (const text of patch.split("\n")) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(text);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      out.push(`@@ -${hunk[1]} +${hunk[2]} @@${hunk[3] ?? ""}`);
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
  return out.join("\n");
}

function filePriorityScore(file: SnapshotFile): number {
  const lower = file.path.toLowerCase();
  const isDoc =
    lower.endsWith(".md") ||
    lower.endsWith(".txt") ||
    lower.startsWith("docs/") ||
    lower.includes("/docs/");
  const isTest =
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(lower) ||
    /_test\.(go|py|rs)$/.test(lower) ||
    lower.includes("/__tests__/") ||
    lower.startsWith("tests/");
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
  const totalBytes = files.reduce((sum, f) => sum + Buffer.byteLength(f.patch, "utf8"), 0);
  if (files.length <= maxFilesPerBundle && totalBytes <= maxBundleBytes) {
    return [[...files]];
  }

  // Group by 2-segment module key (e.g. `src/runtime`, `site/src`) while pairing test/impl if adjacent.
  const buckets = new Map<string, SnapshotFile[]>();
  for (const file of files) {
    const parts = file.path.split("/");
    const key = parts.length >= 2 ? `${parts[0]}/${parts[1]}` : (parts[0] ?? "root");
    const list = buckets.get(key) ?? [];
    list.push(file);
    buckets.set(key, list);
  }

  const bundles: SnapshotFile[][] = [];
  let current: SnapshotFile[] = [];
  let currentBytes = 0;

  for (const group of buckets.values()) {
    for (const file of group) {
      const size = Math.max(512, Buffer.byteLength(file.patch, "utf8"));
      const wouldExceed =
        current.length >= maxFilesPerBundle ||
        (current.length > 0 && currentBytes + size > maxBundleBytes);
      if (wouldExceed) {
        bundles.push(current);
        current = [];
        currentBytes = 0;
      }
      current.push(file);
      currentBytes += size;
    }
  }
  if (current.length > 0) bundles.push(current);
  return bundles;
}
