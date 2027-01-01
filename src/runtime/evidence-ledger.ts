import type { Finding, SnapshotFile } from "../execution/contracts.ts";
import { MAX_EVIDENCE_LINE_CHARS } from "./tools/lines.ts";
import type { ToolOutcome } from "./tools/registry.ts";

export type EvidenceGapReason = "no_evidence" | "range_gap" | "clamped_line";
export type FindingRejectionReason = EvidenceGapReason | "uncited_prose_ref";

export type CoverageResult =
  | { ok: true }
  | { ok: false; reason: EvidenceGapReason; missingRange?: [number, number] };

export type EvidenceAssertionResult = {
  verified: Finding[];
  rejected: Array<{
    finding: Finding;
    reason: FindingRejectionReason;
    detail: string;
  }>;
};

type Interval = [number, number];

const MAX_SUMMARY_PATHS = 60;
const MAX_SUMMARY_CHARS = 4_000;

const PROSE_CODE_EXTENSIONS = [
  "ts",
  "tsx",
  "mts",
  "cts",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "py",
  "go",
  "rs",
  "java",
  "kt",
  "kts",
  "rb",
  "php",
  "c",
  "cc",
  "cpp",
  "cxx",
  "h",
  "hh",
  "hpp",
  "cs",
  "swift",
  "scala",
  "sh",
  "bash",
  "zsh",
  "sql",
  "json",
  "yaml",
  "yml",
  "toml",
  "xml",
  "html",
  "css",
  "scss",
  "less",
  "md",
  "mdx",
  "graphql",
  "gql",
  "proto",
  "tf",
  "tfvars",
  "vue",
  "svelte",
  "astro",
  "lua",
  "ex",
  "exs",
  "erl",
  "hrl",
  "zig",
  "nim",
  "dart",
  "sol",
  "prisma",
  "ini",
  "conf",
].join("|");

const PROSE_FILE_REF_RE = new RegExp(
  `(?<![\\w/.:])(?:\\./)?([A-Za-z0-9._-]+(?:/[A-Za-z0-9._-]+)*\\.(?:${PROSE_CODE_EXTENSIONS})):(\\d+)(?:[-–](\\d+))?(?!\\d)`,
  "g",
);

const URL_SPAN_RE = /\bhttps?:\/\/[^\s<>"'`)]+/gi;

export function normalizeEvidencePath(path: string): string {
  return path.trim().replace(/^\.\//, "");
}

function normalizePath(path: string): string {
  return normalizeEvidencePath(path);
}

function isValidLine(line: number): boolean {
  return Number.isSafeInteger(line) && line >= 1;
}

/**
 * Splits `[start, end]` into sorted, disjoint segments excluding every line
 * number present in `excluded`.
 */
export function segmentsExcluding(
  start: number,
  end: number,
  excluded: ReadonlySet<number>,
): Array<[number, number]> {
  if (!isValidLine(start) || !isValidLine(end) || end < start) return [];
  if (excluded.size === 0) return [[start, end]];
  const cuts: number[] = [];
  for (const line of excluded) {
    if (isValidLine(line) && line >= start && line <= end) {
      cuts.push(line);
    }
  }
  if (cuts.length === 0) return [[start, end]];
  cuts.sort((a, b) => a - b);
  const segments: Array<[number, number]> = [];
  let cursor = start;
  for (const cut of cuts) {
    if (cut > cursor) segments.push([cursor, cut - 1]);
    cursor = cut + 1;
  }
  if (cursor <= end) segments.push([cursor, end]);
  return segments;
}

function numbersToIntervals(lines: readonly number[]): Interval[] {
  const unique = [...new Set(lines.filter(isValidLine))].sort((a, b) => a - b);
  if (unique.length === 0) return [];
  const intervals: Interval[] = [];
  let start = unique[0]!;
  let end = start;
  for (let i = 1; i < unique.length; i++) {
    const line = unique[i]!;
    if (line === end + 1) {
      end = line;
    } else {
      intervals.push([start, end]);
      start = line;
      end = line;
    }
  }
  intervals.push([start, end]);
  return intervals;
}

function mergeInterval(intervals: Interval[], start: number, end: number): void {
  const next: Interval[] = [];
  let mergedStart = start;
  let mergedEnd = end;
  let inserted = false;

  for (const [ivStart, ivEnd] of intervals) {
    if (ivEnd + 1 < mergedStart) {
      next.push([ivStart, ivEnd]);
      continue;
    }
    if (ivStart > mergedEnd + 1) {
      if (!inserted) {
        next.push([mergedStart, mergedEnd]);
        inserted = true;
      }
      next.push([ivStart, ivEnd]);
      continue;
    }
    mergedStart = Math.min(mergedStart, ivStart);
    mergedEnd = Math.max(mergedEnd, ivEnd);
  }
  if (!inserted) next.push([mergedStart, mergedEnd]);

  intervals.length = 0;
  intervals.push(...next);
}

function detectClampedPatchRightLines(patch: string): number[] {
  const clamped: number[] = [];
  let newLine: number | undefined;
  for (const raw of patch.split(/\r?\n/)) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      newLine = Number(hunk[1]);
      continue;
    }
    if (newLine === undefined || raw.startsWith("\\")) continue;
    if (raw.startsWith("+")) {
      if (raw.slice(1).length > MAX_EVIDENCE_LINE_CHARS) clamped.push(newLine);
      newLine++;
    } else if (raw.startsWith("-")) {
      continue;
    } else {
      const text = raw.startsWith(" ") ? raw.slice(1) : raw;
      if (text.length > MAX_EVIDENCE_LINE_CHARS) clamped.push(newLine);
      newLine++;
    }
  }
  return clamped;
}

function formatIntervals(intervals: readonly Interval[]): string {
  return `[${intervals
    .map(([start, end]) => (start === end ? `${start}` : `${start}-${end}`))
    .join(", ")}]`;
}

function formatRange(start: number, end: number): string {
  return start === end ? `${start}` : `${start}-${end}`;
}

function extractProseFileRefs(
  body: string,
): Array<{ path: string; startLine: number; endLine: number }> {
  const urlSpans: Array<[number, number]> = [];
  for (const urlMatch of body.matchAll(URL_SPAN_RE)) {
    const index = urlMatch.index;
    if (index !== undefined) urlSpans.push([index, index + urlMatch[0].length]);
  }

  const refs: Array<{ path: string; startLine: number; endLine: number }> = [];
  for (const match of body.matchAll(PROSE_FILE_REF_RE)) {
    const index = match.index;
    if (index === undefined) continue;
    if (urlSpans.some(([start, end]) => index >= start && index < end)) continue;
    const rawPath = match[1];
    if (!rawPath) continue;
    if (rawPath.split("/").some((segment) => segment === ".." || segment === ".")) continue;
    const startLine = Number(match[2]);
    const endLine = match[3] !== undefined ? Number(match[3]) : startLine;
    if (!Number.isSafeInteger(startLine) || !Number.isSafeInteger(endLine)) continue;
    refs.push({ path: normalizePath(rawPath), startLine, endLine });
  }
  return refs;
}

/**
 * Tracks verified head-ref line intervals actually delivered to the reviewer
 * (from diff hunks and successful `read_file` outcomes), excluding lines whose
 * text exceeded `MAX_EVIDENCE_LINE_CHARS`.
 */
export class EvidenceLedger {
  readonly headSha: string;
  private readonly intervalsByPath = new Map<string, Interval[]>();
  private readonly clampedByPath = new Map<string, Set<number>>();

  constructor(headSha: string) {
    this.headSha = headSha;
  }

  recordClampedLines(path: string, headSha: string, lines: readonly number[]): boolean {
    if (headSha !== this.headSha) return false;
    const normalized = normalizePath(path);
    if (!normalized || lines.length === 0) return false;
    let clampedSet = this.clampedByPath.get(normalized);
    let recorded = false;
    for (const line of lines) {
      if (!isValidLine(line)) continue;
      if (!clampedSet) {
        clampedSet = new Set<number>();
        this.clampedByPath.set(normalized, clampedSet);
      }
      if (!clampedSet.has(line)) {
        clampedSet.add(line);
        recorded = true;
      }
    }
    if (recorded) {
      const existing = this.intervalsByPath.get(normalized);
      if (existing && existing.length > 0 && clampedSet) {
        const next: Interval[] = [];
        for (const [ivStart, ivEnd] of existing) {
          for (const [segStart, segEnd] of segmentsExcluding(ivStart, ivEnd, clampedSet)) {
            mergeInterval(next, segStart, segEnd);
          }
        }
        this.intervalsByPath.set(normalized, next);
      }
    }
    return recorded;
  }

  recordInterval(
    path: string,
    headSha: string,
    startLine: number,
    endLine: number,
    clampedLines?: readonly number[],
  ): boolean {
    if (headSha !== this.headSha) return false;
    const normalized = normalizePath(path);
    if (!normalized) return false;
    if (!isValidLine(startLine) || !isValidLine(endLine) || endLine < startLine) return false;

    const existingClamped = this.clampedByPath.get(normalized);
    const excluded = new Set<number>();
    if (existingClamped) {
      for (const line of existingClamped) {
        if (line >= startLine && line <= endLine) excluded.add(line);
      }
    }
    if (clampedLines && clampedLines.length > 0) {
      let clampedSet = existingClamped;
      for (const line of clampedLines) {
        if (!isValidLine(line) || line < startLine || line > endLine) continue;
        if (!clampedSet) {
          clampedSet = new Set<number>();
          this.clampedByPath.set(normalized, clampedSet);
        }
        clampedSet.add(line);
        excluded.add(line);
      }
    }

    const segments = segmentsExcluding(startLine, endLine, excluded);
    if (segments.length === 0) return false;

    let intervals = this.intervalsByPath.get(normalized);
    if (!intervals) {
      intervals = [];
      this.intervalsByPath.set(normalized, intervals);
    }
    for (const [segStart, segEnd] of segments) {
      mergeInterval(intervals, segStart, segEnd);
    }
    return true;
  }

  recordDiffFiles(
    files: readonly Pick<SnapshotFile, "path" | "patch" | "hunkRightLines" | "changedLines">[],
    headSha: string,
  ): void {
    if (headSha !== this.headSha) return;
    for (const file of files) {
      const rightLines =
        file.hunkRightLines && file.hunkRightLines.length > 0
          ? file.hunkRightLines
          : file.changedLines;
      if (rightLines.length === 0) continue;
      const clamped = detectClampedPatchRightLines(file.patch);
      for (const [start, end] of numbersToIntervals(rightLines)) {
        this.recordInterval(file.path, headSha, start, end, clamped);
      }
    }
  }

  recordReadOutcome(outcome: ToolOutcome): boolean {
    if (
      !outcome.ok ||
      outcome.data.kind !== "read" ||
      outcome.data.ref !== "head" ||
      outcome.data.refSha !== this.headSha
    ) {
      return false;
    }
    const rowLines = outcome.data.rows.map((row) => row.line);
    const intervals = numbersToIntervals(rowLines);
    if (intervals.length === 0) return false;

    let recorded = false;
    for (const [start, end] of intervals) {
      if (
        this.recordInterval(
          outcome.data.path,
          outcome.data.refSha,
          start,
          end,
          outcome.data.clampedLines,
        )
      ) {
        recorded = true;
      }
    }
    return recorded;
  }

  covers(path: string, startLine: number, endLine?: number): CoverageResult {
    const normalized = normalizePath(path);
    const start = startLine;
    const end = endLine ?? startLine;
    const intervals = this.intervalsByPath.get(normalized);
    const clamped = this.clampedByPath.get(normalized);

    if ((!intervals || intervals.length === 0) && (!clamped || clamped.size === 0)) {
      return isValidLine(start) && isValidLine(end) && end >= start
        ? { ok: false, reason: "no_evidence", missingRange: [start, end] }
        : { ok: false, reason: "no_evidence" };
    }
    if (!isValidLine(start) || !isValidLine(end) || end < start) {
      return { ok: false, reason: "range_gap" };
    }

    if (clamped && clamped.size > 0) {
      const hitClamped: number[] = [];
      for (const line of clamped) {
        if (line >= start && line <= end) hitClamped.push(line);
      }
      if (hitClamped.length > 0) {
        hitClamped.sort((a, b) => a - b);
        const runStart = hitClamped[0]!;
        let runEnd = runStart;
        for (let i = 1; i < hitClamped.length; i++) {
          if (hitClamped[i] === runEnd + 1) runEnd = hitClamped[i]!;
          else break;
        }
        return { ok: false, reason: "clamped_line", missingRange: [runStart, runEnd] };
      }
    }

    if (!intervals || intervals.length === 0) {
      return { ok: false, reason: "no_evidence", missingRange: [start, end] };
    }

    let cursor = start;
    for (const [ivStart, ivEnd] of intervals) {
      if (ivEnd < cursor) continue;
      if (ivStart > cursor) {
        return {
          ok: false,
          reason: "range_gap",
          missingRange: [cursor, Math.min(end, ivStart - 1)],
        };
      }
      cursor = ivEnd + 1;
      if (cursor > end) return { ok: true };
    }
    return { ok: false, reason: "range_gap", missingRange: [cursor, end] };
  }

  assertFindingsHaveEvidence(findings: readonly Finding[]): EvidenceAssertionResult {
    const verified: Finding[] = [];
    const rejected: EvidenceAssertionResult["rejected"] = [];

    for (const finding of findings) {
      const start = finding.startLine ?? finding.line;
      const end = finding.line;
      const primary = this.covers(finding.path, start, end);
      if (!primary.ok) {
        const missing = primary.missingRange
          ? ` (missing ${formatRange(primary.missingRange[0], primary.missingRange[1])})`
          : "";
        rejected.push({
          finding,
          reason: primary.reason,
          detail: `${finding.path}:${formatRange(start, end)} not verified: ${primary.reason}${missing}`,
        });
        continue;
      }

      const proseRefs = extractProseFileRefs(finding.body);
      let failedRef: { ref: (typeof proseRefs)[number]; coverage: Exclude<CoverageResult, { ok: true }> } | null = null;
      for (const ref of proseRefs) {
        const coverage = this.covers(ref.path, ref.startLine, ref.endLine);
        if (!coverage.ok) {
          failedRef = { ref, coverage };
          break;
        }
      }
      if (failedRef) {
        const { ref, coverage } = failedRef;
        rejected.push({
          finding,
          reason: "uncited_prose_ref",
          detail: `prose ref ${ref.path}:${formatRange(ref.startLine, ref.endLine)} not verified: ${coverage.reason}`,
        });
        continue;
      }

      verified.push(finding);
    }

    return { verified, rejected };
  }

  formatDeliveredSummary(): string {
    const entries = [...this.intervalsByPath.entries()]
      .filter(([, intervals]) => intervals.length > 0)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    if (entries.length === 0) return "(none)";

    const lines: string[] = [];
    let chars = 0;
    let shown = 0;
    for (const [path, intervals] of entries) {
      if (shown >= MAX_SUMMARY_PATHS) break;
      const line = `- ${path}: ${formatIntervals(intervals)}`;
      if (lines.length > 0 && chars + 1 + line.length > MAX_SUMMARY_CHARS) break;
      lines.push(line);
      chars += (lines.length > 1 ? 1 : 0) + line.length;
      shown++;
    }
    const omitted = entries.length - shown;
    if (omitted > 0) {
      lines.push(`- ... (+${omitted} more files)`);
    }
    return lines.join("\n");
  }
}
