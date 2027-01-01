import { TOOL_LIMITS } from "./limits.ts";

export const MAX_EVIDENCE_LINE_CHARS = 2_000;

export type LineWindow = {
  totalLines: number;
  /** Actual first delivered line (requested start when rows exist). */
  startLine: number;
  /** Actual last delivered line; equals startLine when no rows exist. */
  endLine: number;
  /** Structured numbered rows, in file order. */
  rows: Array<{ line: number; text: string }>;
  /** 1-based line numbers whose text exceeded MAX_EVIDENCE_LINE_CHARS and was clamped. */
  clampedLines: number[];
  /** True when lines after endLine exist in the file. */
  truncated: boolean;
  /** True when the requested start is past the last line; rows is empty. */
  beyondEof: boolean;
};

/** Clamps text to at most maxChars UTF-16 units without splitting a surrogate pair. */
function clampLineText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  let out = "";
  for (const ch of text) {
    if (out.length + ch.length > maxChars) break;
    out += ch;
  }
  return out;
}

/**
 * Splits file text into logical lines without inventing a final empty line for
 * a trailing newline. CRLF and lone CR terminators are normalized away so line
 * numbers match what an editor shows.
 */
export function splitFileLines(content: string): string[] {
  if (content === "") return [];
  const lines = content.split(/\r\n|\r|\n/);
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/**
 * One line-window implementation shared by every gateway. It never clamps a
 * nonexistent requested line to another line, never returns rows beyond EOF,
 * and numbers blank lines like any other line.
 */
export function windowLines(
  content: string,
  startLine = 1,
  endLine?: number,
  maxSpan: number = TOOL_LIMITS.maxReadLines,
): LineWindow {
  const lines = splitFileLines(content);
  const totalLines = lines.length;
  const requestedStart = Number.isFinite(startLine) ? Math.max(1, Math.floor(startLine)) : 1;

  if (requestedStart > totalLines) {
    return {
      totalLines,
      startLine: requestedStart,
      endLine: requestedStart,
      rows: [],
      clampedLines: [],
      truncated: false,
      // An empty file has no last line to be past: reading it is a successful
      // empty window, never a clamp and never an error.
      beyondEof: totalLines > 0,
    };
  }

  const spanEnd = Math.min(requestedStart + Math.max(1, maxSpan) - 1, totalLines);
  const requestedEnd = endLine !== undefined && Number.isFinite(endLine) ? Math.floor(endLine) : spanEnd;
  const end = Math.max(requestedStart, Math.min(spanEnd, requestedEnd));
  const clampedLines: number[] = [];
  const rows = lines.slice(requestedStart - 1, end).map((text, index) => {
    const line = requestedStart + index;
    if (text.length > MAX_EVIDENCE_LINE_CHARS) {
      clampedLines.push(line);
      return { line, text: clampLineText(text, MAX_EVIDENCE_LINE_CHARS) };
    }
    return { line, text };
  });

  return {
    totalLines,
    startLine: requestedStart,
    endLine: end,
    rows,
    clampedLines,
    truncated: totalLines > end,
    beyondEof: false,
  };
}
