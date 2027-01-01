import { extractToolReadSidecar, type ToolOutcomeSidecar } from "../evidence-receipts.ts";
import type { ToolData, ToolFailure, ToolOutcome, ToolSuccess } from "./registry.ts";
import { toolFailure } from "./registry.ts";

const OPEN_TAG = '<tool_output trust="untrusted">';
const CLOSE_TAG = "</tool_output>";

/**
 * Encodes a JSON record for the untrusted envelope. `<`, `>` and `&` become
 * unicode escapes so repository text can never forge the closing tag, a trust
 * header or a wrapper; JSON already escapes newlines inside strings.
 */
export function encodeEnvelopeJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function envelope(record: Record<string, unknown>): string {
  return `${OPEN_TAG}\n${encodeEnvelopeJson(record)}\n${CLOSE_TAG}`;
}

function envelopeBytes(record: Record<string, unknown>): number {
  return Buffer.byteLength(envelope(record), "utf8");
}

export type RenderedToolOutcome = {
  text: string;
  /** Outcome after byte-limit adjustments (completeness, continuation or too_large). */
  outcome: ToolOutcome;
  /** Source spans surviving byte-limit truncation for head-ref reads only. */
  sidecar?: ToolOutcomeSidecar;
};

function sourceMeta(data: ToolData): Record<string, unknown> {
  if (data.kind === "read") {
    return {
      path: data.path,
      ref: data.ref,
      refSha: data.refSha,
      snapshotId: data.snapshotId,
    };
  }
  if (data.kind === "list") {
    return { path: data.path, ref: data.ref, refSha: data.refSha, snapshotId: data.snapshotId };
  }
  return { scope: data.pathPrefix ?? "repository" };
}

function baseRecord(outcome: ToolSuccess): Record<string, unknown> {
  return {
    tool: outcome.tool,
    source: sourceMeta(outcome.data),
    completeness: outcome.completeness,
    ...(outcome.continuation ? { continuation: outcome.continuation } : {}),
    payload: {},
  };
}

function emptyPayload(data: ToolData): Record<string, unknown> {
  if (data.kind === "read") {
    return {
      kind: "read",
      totalLines: data.totalLines,
      startLine: data.startLine,
      endLine: data.startLine - 1,
      lines: [],
    };
  }
  if (data.kind === "search") {
    return { kind: "search", query: data.query, matches: [] };
  }
  if (data.kind === "references") {
    return { kind: "references", symbol: data.symbol, references: [] };
  }
  return { kind: "list", entries: [] };
}

function rowText(row: { line: number; text: string }): string {
  return `${String(row.line).padStart(4)} | ${row.text}`;
}

function renderFailure(failure: ToolFailure, maxBytes: number): string {
  let message = failure.message;
  for (;;) {
    const text = envelope({
      tool: "error",
      source: {},
      completeness: { status: "unknown", reason: "call_failed" },
      payload: {
        ok: false,
        code: failure.code,
        message,
        ...(failure.field ? { field: failure.field } : {}),
        retryable: failure.retryable,
      },
    });
    if (Buffer.byteLength(text, "utf8") <= maxBytes || message.length === 0) return text;
    // Shorten by code points so a surrogate pair is never split.
    message = Array.from(message).slice(0, Math.floor(Array.from(message).length * 0.8)).join("");
  }
}

/**
 * Finds the largest delivered prefix whose FINAL envelope (including the
 * truncation metadata that prefix implies) fits. Returns null when even the
 * metadata-only record does not fit.
 */
function packItems(
  count: number,
  maxBytes: number,
  build: (delivered: number, truncated: boolean) => Record<string, unknown>,
): { record: Record<string, unknown>; delivered: number } | null {
  let best: { record: Record<string, unknown>; delivered: number } | null = null;
  for (let delivered = 0; delivered <= count; delivered++) {
    const truncated = delivered < count;
    const record = build(delivered, truncated);
    // Sizes are not strictly monotonic (truncation metadata can disappear on
    // the full record), so every candidate is checked instead of breaking.
    if (envelopeBytes(record) <= maxBytes) best = { record, delivered };
  }
  return best;
}

function tooLargeEnvelope(maxBytes: number, field: string): RenderedToolOutcome {
  const failure = toolFailure(
    "too_large",
    "The first record did not fit in the result budget; request a narrower range.",
    false,
    field,
  );
  return { text: renderFailure(failure, maxBytes), outcome: failure };
}

function renderSuccess(outcome: ToolSuccess, maxBytes: number): RenderedToolOutcome {
  const record = baseRecord(outcome);
  const data = outcome.data;
  const basePayload = emptyPayload(data);
  const count =
    data.kind === "read"
      ? data.rows.length
      : data.kind === "search"
        ? data.matches.length
        : data.kind === "references"
          ? data.references.length
          : data.entries.length;

  const packed = packItems(count, maxBytes, (delivered, truncated) => {
    if (data.kind === "read") {
      const rows = data.rows.slice(0, delivered);
      const lastLine = rows.length > 0 ? rows[rows.length - 1]!.line : data.startLine - 1;
      return {
        ...record,
        completeness: truncated
          ? { status: "partial", reason: "result_byte_limit" }
          : record.completeness,
        ...(truncated
          ? { continuation: { kind: "read", nextLine: lastLine + 1 } }
          : outcome.continuation
            ? { continuation: outcome.continuation }
            : {}),
        payload: { ...basePayload, endLine: lastLine, lines: rows.map(rowText) },
      };
    }
    if (data.kind === "search") {
      return {
        ...record,
        completeness: truncated
          ? { status: "partial", reason: "result_byte_limit" }
          : record.completeness,
        payload: { ...basePayload, matches: data.matches.slice(0, delivered) },
      };
    }
    if (data.kind === "references") {
      return {
        ...record,
        completeness: truncated
          ? { status: "partial", reason: "result_byte_limit" }
          : record.completeness,
        payload: { ...basePayload, references: data.references.slice(0, delivered) },
      };
    }
    return {
      ...record,
      completeness: truncated
        ? { status: "partial", reason: "result_byte_limit" }
        : record.completeness,
      payload: { ...basePayload, entries: data.entries.slice(0, delivered) },
    };
  });

  if (!packed || (count > 0 && packed.delivered === 0)) {
    return tooLargeEnvelope(
      maxBytes,
      data.kind === "read" ? "startLine" : data.kind === "references" ? "symbol" : "query",
    );
  }

  const truncated = packed.delivered < count;
  let effective: ToolOutcome = outcome;
  if (truncated) {
    if (data.kind === "read") {
      const deliveredRows = data.rows.slice(0, packed.delivered);
      const lastLine =
        deliveredRows.length > 0 ? deliveredRows[deliveredRows.length - 1]!.line : data.startLine;
      const deliveredLineSet = new Set(deliveredRows.map((row) => row.line));
      const filteredClamped = data.clampedLines?.filter((line) => deliveredLineSet.has(line));
      const { clampedLines: _droppedClamped, ...restData } = data;
      effective = {
        ...outcome,
        data: {
          ...restData,
          rows: deliveredRows,
          endLine: lastLine,
          truncated: true,
          ...(filteredClamped && filteredClamped.length > 0
            ? { clampedLines: filteredClamped }
            : {}),
        },
        completeness: { status: "partial", reason: "result_byte_limit" },
        continuation: {
          kind: "read" as const,
          nextLine: lastLine + 1,
        },
      };
    } else {
      effective = {
        ...outcome,
        completeness: { status: "partial", reason: "result_byte_limit" },
      };
    }
  }

  const sidecar = extractToolReadSidecar(effective);
  return {
    text: envelope(packed.record),
    outcome: effective,
    ...(sidecar ? { sidecar } : {}),
  };
}

/**
 * Single host-created renderer for untrusted repository output. Packs whole
 * records only: the envelope is always valid JSON wrapped in a fixed tag, never
 * truncated mid-record, and an elided record is never counted as delivered.
 */
export function renderToolOutcome(outcome: ToolOutcome, maxBytes: number): RenderedToolOutcome {
  if (!outcome.ok) {
    return { text: renderFailure(outcome, maxBytes), outcome };
  }
  return renderSuccess(outcome, maxBytes);
}

const WRAPPER_TAG_NAMES = [
  "pr_metadata",
  "changed_files",
  "trusted_repo_conventions",
  "learned_repo_memory",
  "change_impact_summary",
  "linked_issues",
  "related_tests",
  "skipped_files",
  "prior_pr_findings",
  "prior_review_comments",
  "static_analysis_alerts",
  "ci_checks",
  "ci_failures",
  "thread_context",
  "review_batch",
  "tool_output",
  "candidates",
  "relevant_diffs",
  "untrusted_[a-f0-9]+",
].join("|");

const NEUTRALIZE_TAG_RE = new RegExp(
  `<(?:!--|\\/?(?:${WRAPPER_TAG_NAMES})(?=[\\s/>]|$))`,
  "gi",
);

/**
 * Escapes HTML comment openers (`<!--`) and Strivon prompt/envelope wrapper tags
 * so untrusted diff or candidate text cannot forge a section delimiter or a fake
 * trusted block. Normal generics, JSX tags, and comparisons stay readable.
 */
export function neutralizeTagOpeners(text: string): string {
  return text.replace(NEUTRALIZE_TAG_RE, (match) => `\\u003c${match.slice(1)}`);
}

/** Slices by code points so a surrogate pair is never split. */
export function sliceCodePoints(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  let out = "";
  let count = 0;
  for (const character of text) {
    if (count >= maxChars) break;
    out += character;
    count++;
  }
  return out;
}

/** Extracts readable repository text from an envelope for summaries; never executes it. */
export function readableToolText(text: string): string {
  if (!text.startsWith(OPEN_TAG) || !text.endsWith(CLOSE_TAG)) return text;
  try {
    const record = JSON.parse(text.slice(OPEN_TAG.length + 1, -CLOSE_TAG.length - 1)) as {
      payload?: {
        lines?: unknown;
        matches?: unknown;
        references?: unknown;
        entries?: unknown;
        summary?: unknown;
      };
    };
    const payload = record.payload;
    if (Array.isArray(payload?.lines)) return payload.lines.join("\n");
    if (Array.isArray(payload?.matches)) {
      return payload.matches
        .map((match) => {
          const item = match as { path?: unknown; fragment?: unknown };
          return `- ${String(item.path ?? "")}: ${String(item.fragment ?? "")}`;
        })
        .join("\n");
    }
    if (Array.isArray(payload?.references)) {
      return payload.references
        .map((ref) => {
          const item = ref as {
            path?: unknown;
            line?: unknown;
            kind?: unknown;
            callerSymbol?: unknown;
            snippet?: unknown;
          };
          const caller =
            typeof item.callerSymbol === "string" && item.callerSymbol.length > 0
              ? ` (${item.callerSymbol})`
              : "";
          return `- ${String(item.path ?? "")}:${String(item.line ?? "")} [${String(item.kind ?? "")}]${caller}: ${String(item.snippet ?? "")}`;
        })
        .join("\n");
    }
    if (Array.isArray(payload?.entries)) {
      return payload.entries
        .map((entry) => {
          const item = entry as { type?: unknown; path?: unknown };
          return `${String(item.type ?? "")} ${String(item.path ?? "")}`;
        })
        .join("\n");
    }
    if (typeof payload?.summary === "string") return payload.summary;
  } catch {
    // Malformed envelopes are summarized as raw bounded text.
  }
  return text;
}

/** True when the envelope is already a compaction summary. */
export function isCompactedToolOutput(text: string): boolean {
  if (!text.startsWith(OPEN_TAG) || !text.endsWith(CLOSE_TAG)) return false;
  try {
    const record = JSON.parse(text.slice(OPEN_TAG.length + 1, -CLOSE_TAG.length - 1)) as {
      payload?: { compacted?: unknown };
    };
    return record.payload?.compacted === true;
  } catch {
    return false;
  }
}

/** Compacted output uses the same untrusted envelope, marked as a summary. */
export function renderCompactedToolOutput(
  toolName: string,
  originalText: string,
  summary: string,
): string {
  return envelope({
    tool: toolName,
    completeness: { status: "unknown", reason: "compacted" },
    payload: { compacted: true, originalChars: originalText.length, summary },
  });
}
