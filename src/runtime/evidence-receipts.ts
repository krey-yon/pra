import { createHash } from "node:crypto";
import type {
  Finding,
  RepoPolicy,
  Snapshot,
  SnapshotFile,
} from "../execution/contracts.ts";
import { classifyIgnoredPath } from "./diff-context.ts";
import { EvidenceLedger, normalizeEvidencePath, segmentsExcluding } from "./evidence-ledger.ts";
import { MAX_EVIDENCE_LINE_CHARS } from "./tools/lines.ts";
import type { ToolOutcome } from "./tools/registry.ts";

export const REVIEW_PROMPT_VERSION = "v1";

export type ReviewRole = "review" | "repair" | "judge" | "join";
export type SpanOrigin = "patch" | "head-read" | "expanded";

export type ReviewScope = Readonly<{
  runId: string;
  headSha: string;
  bundleKey: string;
  pass: number;
  role: ReviewRole;
  attempt: number;
}>;

export type EvidenceSpan = Readonly<{
  path: string;
  start: number;
  end: number;
  origin: SpanOrigin;
  contentId: string;
}>;

export type ClampedLineGroup = Readonly<{
  path: string;
  lines: readonly number[];
}>;

export type EvidenceReceipt = Readonly<{
  scope: ReviewScope;
  callId: string;
  turn: number;
  spans: readonly EvidenceSpan[];
  clampedLines?: readonly ClampedLineGroup[];
  completed: boolean;
}>;

export type PromptSidecar = Readonly<{
  headSha: string;
  spans: readonly EvidenceSpan[];
  clampedLines: readonly ClampedLineGroup[];
}>;

export type ToolOutcomeSidecar = Readonly<{
  headSha: string;
  spans: readonly EvidenceSpan[];
  clampedLines: readonly ClampedLineGroup[];
}>;

export type CandidateProvenance = Readonly<{
  candidateId: string;
  path: string;
  line: number;
  receiptIds: readonly string[];
}>;

export type CheckpointReceiptMeta = Readonly<{
  callId: string;
  turn: number;
  completed: boolean;
}>;

export type CheckpointEvidenceManifest = Readonly<{
  version: 1;
  scope: ReviewScope;
  planIdentity: string;
  policyHash: string;
  modelRoute: string;
  promptVersion: string;
  snapshotContentId: string;
  spans: readonly EvidenceSpan[];
  clampedLines?: readonly ClampedLineGroup[];
  receipts: readonly CheckpointReceiptMeta[];
  acceptedCandidateIds: readonly string[];
}>;

export type CheckpointBindingExpectation = Readonly<{
  headSha: string;
  bundleKey: string;
  planIdentity: string;
  policyHash: string;
  modelRoute: string;
  promptVersion: string;
  snapshotContentId: string;
}>;

const VALID_ROLES = new Set<string>(["review", "repair", "judge", "join"]);
const VALID_ORIGINS = new Set<string>(["patch", "head-read", "expanded"]);

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function canonicalizeJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeJson);
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry !== undefined) {
        out[key] = canonicalizeJson(entry);
      }
    }
    return out;
  }
  return value;
}

function sha256Prefix24(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex").slice(0, 24);
}

/**
 * Computes a deterministic content digest bound to `headSha`, normalized `path`,
 * and exact line-numbered source text. Identical text at another path or head
 * produces a different contentId.
 */
export function computeSpanContentId(
  path: string,
  headSha: string,
  lines: readonly { line: number; text: string }[],
): string {
  const normalized = normalizeEvidencePath(path);
  const sorted = [...lines].sort((a, b) => a.line - b.line);
  const hash = createHash("sha256");
  hash.update(`${headSha}\0${normalized}\0`, "utf8");
  for (const row of sorted) {
    hash.update(`${row.line}:${row.text}\n`, "utf8");
  }
  return hash.digest("hex").slice(0, 24);
}

/** Deterministic identity for a review finding used in checkpoint manifests and provenance. */
export function computeCandidateId(
  finding: Pick<Finding, "path" | "line" | "startLine" | "body">,
): string {
  const normalized = normalizeEvidencePath(finding.path);
  const startLine = finding.startLine ?? finding.line;
  return sha256Prefix24(`${normalized}\0${startLine}\0${finding.line}\0${finding.body.trim()}`);
}

/** Deterministic hash of the effective repository policy. */
export function computePolicyHash(policy: RepoPolicy): string {
  return sha256Prefix24(JSON.stringify(canonicalizeJson(policy)));
}

/** Deterministic content-bound identity over `headSha` and snapshot files. */
export function computeSnapshotContentId(
  headSha: string,
  files: readonly SnapshotFile[],
): string {
  const normalized = files
    .map((file) => ({
      path: normalizeEvidencePath(file.path),
      status: file.status ?? "",
      patch: file.patch,
      expandedContext: file.expandedContext ?? [],
    }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return sha256Prefix24(JSON.stringify({ headSha, files: canonicalizeJson(normalized) }));
}

function parsePatchRightLineEntries(patch: string): Map<number, string> {
  const lines = new Map<number, string>();
  let newLine: number | undefined;
  for (const raw of patch.split(/\r?\n/)) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      newLine = Number(hunk[1]);
      continue;
    }
    if (newLine === undefined || raw.startsWith("\\")) continue;
    if (raw.startsWith("+")) {
      lines.set(newLine, raw.slice(1));
      newLine++;
    } else if (raw.startsWith("-")) {
      continue;
    } else {
      lines.set(newLine, raw.startsWith(" ") ? raw.slice(1) : raw);
      newLine++;
    }
  }
  return lines;
}

function buildContiguousSpans(
  path: string,
  headSha: string,
  origin: SpanOrigin,
  lineMap: ReadonlyMap<number, string>,
  excludedLines: ReadonlySet<number>,
): EvidenceSpan[] {
  const lineNumbers = [...lineMap.keys()]
    .filter((line) => isPositiveInt(line) && !excludedLines.has(line))
    .sort((a, b) => a - b);
  if (lineNumbers.length === 0) return [];

  const normalized = normalizeEvidencePath(path);
  const spans: EvidenceSpan[] = [];
  let start = lineNumbers[0]!;
  let end = start;
  let bucket: Array<{ line: number; text: string }> = [
    { line: start, text: lineMap.get(start) ?? "" },
  ];

  const flush = () => {
    spans.push({
      path: normalized,
      start,
      end,
      origin,
      contentId: computeSpanContentId(normalized, headSha, bucket),
    });
  };

  for (let i = 1; i < lineNumbers.length; i++) {
    const line = lineNumbers[i]!;
    if (line === end + 1) {
      end = line;
      bucket.push({ line, text: lineMap.get(line) ?? "" });
    } else {
      flush();
      start = line;
      end = line;
      bucket = [{ line, text: lineMap.get(line) ?? "" }];
    }
  }
  flush();
  return spans;
}

/**
 * Extracts exact delivered evidence spans and clamped lines for a prompt file block.
 * When `useExpanded` is false, zero `"expanded"` spans are emitted.
 */
export function extractPromptFileSpans(
  file: SnapshotFile,
  headSha: string,
  useExpanded: boolean,
): { spans: EvidenceSpan[]; clampedLines: number[] } {
  const patchLines = parsePatchRightLineEntries(file.patch);
  const clampedSet = new Set<number>();
  for (const [line, text] of patchLines) {
    if (text.length > MAX_EVIDENCE_LINE_CHARS) clampedSet.add(line);
  }

  const spans = buildContiguousSpans(file.path, headSha, "patch", patchLines, clampedSet);

  if (useExpanded && file.expandedContext?.length) {
    const expandedLines = new Map<number, string>();
    for (const ctx of file.expandedContext) {
      for (const entry of ctx.beforeLines) {
        if (!isPositiveInt(entry.line) || patchLines.has(entry.line)) continue;
        if (!expandedLines.has(entry.line)) expandedLines.set(entry.line, entry.text);
      }
      for (const entry of ctx.afterLines ?? []) {
        if (!isPositiveInt(entry.line) || patchLines.has(entry.line)) continue;
        if (!expandedLines.has(entry.line)) expandedLines.set(entry.line, entry.text);
      }
    }
    for (const [line, text] of expandedLines) {
      if (text.length > MAX_EVIDENCE_LINE_CHARS) clampedSet.add(line);
    }
    spans.push(
      ...buildContiguousSpans(file.path, headSha, "expanded", expandedLines, clampedSet),
    );
  }

  const clampedLines = [...clampedSet].sort((a, b) => a - b);
  return { spans, clampedLines };
}

/**
 * Extracts a sidecar from a post-byte-limit `read_file` outcome at `ref === "head"`.
 * Search, references, list, base reads, and failures return null.
 */
export function extractToolReadSidecar(outcome: ToolOutcome): ToolOutcomeSidecar | null {
  if (!outcome.ok || outcome.data.kind !== "read" || outcome.data.ref !== "head") {
    return null;
  }
  const normalized = normalizeEvidencePath(outcome.data.path);
  const headSha = outcome.data.refSha;
  const clampedSet = new Set<number>();
  const rowMap = new Map<number, string>();

  for (const row of outcome.data.rows) {
    if (!isPositiveInt(row.line)) continue;
    rowMap.set(row.line, row.text);
    if (row.text.length > MAX_EVIDENCE_LINE_CHARS) clampedSet.add(row.line);
  }
  for (const line of outcome.data.clampedLines ?? []) {
    if (isPositiveInt(line) && rowMap.has(line)) clampedSet.add(line);
  }

  // Split around clamped lines explicitly so no clamped line ever enters a span.
  const excluded = new Set<number>(clampedSet);
  const validLines = [...rowMap.keys()].filter((line) => !excluded.has(line)).sort((a, b) => a - b);
  const spans: EvidenceSpan[] = [];
  if (validLines.length > 0) {
    const first = validLines[0]!;
    const last = validLines[validLines.length - 1]!;
    for (const [segStart, segEnd] of segmentsExcluding(first, last, excluded)) {
      let runStart: number | null = null;
      let runEnd = 0;
      let bucket: Array<{ line: number; text: string }> = [];
      const flush = () => {
        if (runStart === null) return;
        spans.push({
          path: normalized,
          start: runStart,
          end: runEnd,
          origin: "head-read",
          contentId: computeSpanContentId(normalized, headSha, bucket),
        });
        runStart = null;
        bucket = [];
      };
      for (let line = segStart; line <= segEnd; line++) {
        const text = rowMap.get(line);
        if (text === undefined) {
          flush();
          continue;
        }
        if (runStart === null) runStart = line;
        runEnd = line;
        bucket.push({ line, text });
      }
      flush();
    }
  }

  const clampedList = [...clampedSet].sort((a, b) => a - b);
  return {
    headSha,
    spans,
    clampedLines: clampedList.length > 0 ? [{ path: normalized, lines: clampedList }] : [],
  };
}

/** Merges clamped line groups by normalized path with sorted unique line numbers. */
export function mergeClampedLineGroups(
  groups: readonly ClampedLineGroup[],
): ClampedLineGroup[] {
  const byPath = new Map<string, Set<number>>();
  for (const group of groups) {
    const normalized = normalizeEvidencePath(group.path);
    if (!normalized || group.lines.length === 0) continue;
    let set = byPath.get(normalized);
    if (!set) {
      set = new Set<number>();
      byPath.set(normalized, set);
    }
    for (const line of group.lines) {
      if (isPositiveInt(line)) set.add(line);
    }
  }
  const merged: ClampedLineGroup[] = [];
  for (const [path, set] of [...byPath.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (set.size > 0) {
      merged.push({ path, lines: [...set].sort((a, b) => a - b) });
    }
  }
  return merged;
}

/** Deduplicates spans while preserving deterministic ordering. */
export function deduplicateSpans(spans: readonly EvidenceSpan[]): EvidenceSpan[] {
  const seen = new Set<string>();
  const out: EvidenceSpan[] = [];
  for (const span of spans) {
    const normalized = normalizeEvidencePath(span.path);
    const key = `${normalized}\0${span.origin}\0${span.start}\0${span.end}\0${span.contentId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      path: normalized,
      start: span.start,
      end: span.end,
      origin: span.origin,
      contentId: span.contentId,
    });
  }
  return out;
}

/**
 * Builds an isolated `EvidenceLedger` populated exclusively from a completed receipt.
 * Uncompleted receipts always yield an empty ledger.
 */
export function createLedgerFromReceipt(receipt: EvidenceReceipt): EvidenceLedger {
  const ledger = new EvidenceLedger(receipt.scope.headSha);
  if (!receipt.completed) return ledger;
  for (const group of receipt.clampedLines ?? []) {
    ledger.recordClampedLines(group.path, receipt.scope.headSha, group.lines);
  }
  for (const span of receipt.spans) {
    ledger.recordInterval(span.path, receipt.scope.headSha, span.start, span.end);
  }
  return ledger;
}

export function sameReviewScope(a: ReviewScope, b: ReviewScope): boolean {
  return (
    a.runId === b.runId &&
    a.headSha === b.headSha &&
    a.bundleKey === b.bundleKey &&
    a.pass === b.pass &&
    a.role === b.role &&
    a.attempt === b.attempt
  );
}

/**
 * Checks whether a single completed receipt matching the exact `scope` and `callId`
 * covers `[query.start, query.end]` on `query.path`.
 */
export function receiptSupportsRange(
  receipts: readonly EvidenceReceipt[],
  query: {
    scope: ReviewScope;
    callId: string;
    path: string;
    start: number;
    end: number;
  },
): boolean {
  if (!isPositiveInt(query.start) || !isPositiveInt(query.end) || query.end < query.start) {
    return false;
  }
  const ledger = new EvidenceLedger(query.scope.headSha);
  let matched = false;
  for (const receipt of receipts) {
    if (
      !receipt.completed ||
      receipt.callId !== query.callId ||
      !sameReviewScope(receipt.scope, query.scope)
    ) {
      continue;
    }
    matched = true;
    for (const group of receipt.clampedLines ?? []) {
      ledger.recordClampedLines(group.path, query.scope.headSha, group.lines);
    }
    for (const span of receipt.spans) {
      ledger.recordInterval(span.path, query.scope.headSha, span.start, span.end);
    }
  }
  if (!matched) return false;
  return ledger.covers(query.path, query.start, query.end).ok;
}

function isValidScope(value: unknown): value is ReviewScope {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const s = value as Record<string, unknown>;
  return (
    typeof s.runId === "string" &&
    isNonEmptyString(s.headSha) &&
    typeof s.bundleKey === "string" &&
    isNonNegativeInt(s.pass) &&
    typeof s.role === "string" &&
    VALID_ROLES.has(s.role) &&
    isNonNegativeInt(s.attempt)
  );
}

function isValidSpan(value: unknown): value is EvidenceSpan {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const span = value as Record<string, unknown>;
  return (
    isNonEmptyString(span.path) &&
    isPositiveInt(span.start) &&
    isPositiveInt(span.end) &&
    span.end >= span.start &&
    typeof span.origin === "string" &&
    VALID_ORIGINS.has(span.origin) &&
    isNonEmptyString(span.contentId)
  );
}

function isValidClampedGroup(value: unknown): value is ClampedLineGroup {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const group = value as Record<string, unknown>;
  return (
    isNonEmptyString(group.path) &&
    Array.isArray(group.lines) &&
    group.lines.every(isPositiveInt)
  );
}

function isValidReceiptMeta(value: unknown): value is CheckpointReceiptMeta {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const meta = value as Record<string, unknown>;
  return (
    isNonEmptyString(meta.callId) &&
    isNonNegativeInt(meta.turn) &&
    typeof meta.completed === "boolean"
  );
}

/**
 * Strictly validates a persisted checkpoint evidence manifest and verifies all
 * binding fields against the current run expectations.
 */
export function validateCheckpointManifest(
  raw: unknown,
  expected: CheckpointBindingExpectation,
): CheckpointEvidenceManifest | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (record.version !== 1) return null;
  if (!isValidScope(record.scope)) return null;
  if (
    record.scope.headSha !== expected.headSha ||
    record.scope.bundleKey !== expected.bundleKey ||
    record.planIdentity !== expected.planIdentity ||
    record.policyHash !== expected.policyHash ||
    record.modelRoute !== expected.modelRoute ||
    record.promptVersion !== expected.promptVersion ||
    record.snapshotContentId !== expected.snapshotContentId
  ) {
    return null;
  }
  if (!Array.isArray(record.spans) || !record.spans.every(isValidSpan)) return null;
  if (
    record.clampedLines !== undefined &&
    (!Array.isArray(record.clampedLines) || !record.clampedLines.every(isValidClampedGroup))
  ) {
    return null;
  }
  if (!Array.isArray(record.receipts) || !record.receipts.every(isValidReceiptMeta)) {
    return null;
  }
  if (
    !Array.isArray(record.acceptedCandidateIds) ||
    !record.acceptedCandidateIds.every(isNonEmptyString)
  ) {
    return null;
  }
  return record as unknown as CheckpointEvidenceManifest;
}

function buildSnapshotFileLineMaps(
  snapshot: Snapshot,
): Map<string, { patch: Map<number, string>; expanded: Map<number, string> }> {
  const out = new Map<string, { patch: Map<number, string>; expanded: Map<number, string> }>();
  for (const file of snapshot.files) {
    const normalized = normalizeEvidencePath(file.path);
    const patch = parsePatchRightLineEntries(file.patch);
    const expanded = new Map<number, string>();
    for (const ctx of file.expandedContext ?? []) {
      for (const entry of ctx.beforeLines) {
        if (!isPositiveInt(entry.line) || patch.has(entry.line)) continue;
        if (!expanded.has(entry.line)) expanded.set(entry.line, entry.text);
      }
      for (const entry of ctx.afterLines ?? []) {
        if (!isPositiveInt(entry.line) || patch.has(entry.line)) continue;
        if (!expanded.has(entry.line)) expanded.set(entry.line, entry.text);
      }
    }
    out.set(normalized, { patch, expanded });
  }
  return out;
}

/**
 * Revalidates every span in a checkpoint manifest against the immutable snapshot,
 * current path restrictions, and (for `"head-read"` spans) `repoTools.readFile`.
 */
export async function rehydrateAndVerifyCheckpointSpans(
  manifest: CheckpointEvidenceManifest,
  snapshot: Snapshot,
  policy?: RepoPolicy,
  signal?: AbortSignal,
): Promise<
  | { ok: true; ledger: EvidenceLedger; spans: readonly EvidenceSpan[] }
  | { ok: false; reason: string }
> {
  const ignorePatterns = policy?.ignorePatterns ?? [];
  const lineMaps = buildSnapshotFileLineMaps(snapshot);
  const ledger = new EvidenceLedger(manifest.scope.headSha);

  for (const group of manifest.clampedLines ?? []) {
    if (classifyIgnoredPath(group.path, ignorePatterns)) {
      return { ok: false, reason: "path_restricted" };
    }
    ledger.recordClampedLines(group.path, manifest.scope.headSha, group.lines);
  }

  for (const span of manifest.spans) {
    const normalized = normalizeEvidencePath(span.path);
    if (classifyIgnoredPath(normalized, ignorePatterns)) {
      return { ok: false, reason: "path_restricted" };
    }
    if (span.origin === "patch" || span.origin === "expanded") {
      const maps = lineMaps.get(normalized);
      const source = span.origin === "patch" ? maps?.patch : maps?.expanded;
      if (!source) return { ok: false, reason: "digest_mismatch" };
      const rows: Array<{ line: number; text: string }> = [];
      for (let line = span.start; line <= span.end; line++) {
        const text = source.get(line);
        if (text === undefined) return { ok: false, reason: "digest_mismatch" };
        rows.push({ line, text });
      }
      const actualId = computeSpanContentId(normalized, manifest.scope.headSha, rows);
      if (actualId !== span.contentId) {
        return { ok: false, reason: "digest_mismatch" };
      }
      ledger.recordInterval(normalized, manifest.scope.headSha, span.start, span.end);
      continue;
    }

    // head-read spans must be re-verified directly against immutable HEAD source.
    if (!snapshot.repoTools) {
      return { ok: false, reason: "digest_mismatch" };
    }
    let readResult;
    try {
      const readSignal = signal
        ? AbortSignal.any([signal, AbortSignal.timeout(5_000)])
        : AbortSignal.timeout(5_000);
      readResult = await snapshot.repoTools.readFile(
        normalized,
        "head",
        span.start,
        span.end,
        readSignal,
      );
    } catch {
      return { ok: false, reason: "digest_mismatch" };
    }
    if (
      !readResult.ok ||
      readResult.ref !== "head" ||
      readResult.refSha !== manifest.scope.headSha
    ) {
      return { ok: false, reason: "digest_mismatch" };
    }
    const clampedSet = new Set(readResult.clampedLines ?? []);
    const rows: Array<{ line: number; text: string }> = [];
    const byLine = new Map(readResult.rows.map((r) => [r.line, r.text]));
    for (let line = span.start; line <= span.end; line++) {
      if (clampedSet.has(line)) return { ok: false, reason: "digest_mismatch" };
      const text = byLine.get(line);
      if (text === undefined) return { ok: false, reason: "digest_mismatch" };
      rows.push({ line, text });
    }
    const actualId = computeSpanContentId(normalized, manifest.scope.headSha, rows);
    if (actualId !== span.contentId) {
      return { ok: false, reason: "digest_mismatch" };
    }
    ledger.recordInterval(normalized, manifest.scope.headSha, span.start, span.end);
  }

  return { ok: true, ledger, spans: manifest.spans };
}
