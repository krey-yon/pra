import { createHash } from "node:crypto";
import type { Finding } from "../execution/contracts.ts";
import { normalizeEvidencePath } from "./evidence-ledger.ts";

export type CausalMatchResult = "equivalent" | "uncertain" | "distinct";

export type CausalSignature = Readonly<{
  operation: string;
  predicate: string;
  consequence: string;
  tokens: readonly string[];
}>;

const STOP_WORDS = new Set([
  "the",
  "this",
  "that",
  "with",
  "from",
  "when",
  "where",
  "which",
  "could",
  "should",
  "would",
  "may",
  "might",
  "line",
  "file",
  "code",
  "function",
  "method",
  "value",
  "error",
  "return",
  "returns",
  "check",
  "checks",
  "missing",
  "without",
  "into",
  "before",
  "after",
  "here",
  "there",
  "also",
  "only",
  "does",
  "not",
  "and",
  "for",
  "are",
  "but",
  "can",
  "will",
]);

const PREDICATE_KEYWORDS = new Set([
  "cursor",
  "zero",
  "empty",
  "null",
  "undefined",
  "falsy",
  "seconds",
  "second",
  "millis",
  "milliseconds",
  "millisecond",
  "inclusive",
  "exclusive",
  "order",
  "ordering",
  "sort",
  "sorted",
  "reverse",
  "reversed",
  "fallback",
  "default",
  "timeout",
  "lock",
  "offset",
  "page",
  "range",
  "boundary",
  "limit",
]);

const CONSEQUENCE_KEYWORDS = new Set([
  "skip",
  "skips",
  "skipped",
  "truncate",
  "truncated",
  "early",
  "stale",
  "infinite",
  "loop",
  "leak",
  "leaks",
  "crash",
  "crashes",
  "bypass",
  "wrong",
  "drop",
  "drops",
  "dropped",
  "miss",
  "misses",
  "missed",
  "overwrite",
  "overwrites",
  "reset",
  "hang",
  "fail",
  "fails",
  "terminate",
  "terminates",
]);

function normalizeTextTokens(text: string): string[] {
  const cleaned = text
    .replace(/```suggestion[\s\S]*?```/g, " ")
    .replace(/\bline\s+\d+\b/gi, " ")
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, " ");
  return cleaned
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

function stemVerb(token: string): string {
  if (token.length > 4 && token.endsWith("ing")) return token.slice(0, -3);
  if (token.length > 4 && token.endsWith("ed")) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss")) {
    const base = token.slice(0, -1);
    return base.length > 4 && base.endsWith("e") ? base.slice(0, -1) : base;
  }
  if (token.length > 4 && token.endsWith("e")) return token.slice(0, -1);
  return token;
}

/** Extracts a deterministic causal signature (operation, predicate, consequence) from a finding. */
export function extractCausalSignature(
  finding: Pick<Finding, "path" | "line" | "title" | "body" | "category">,
): CausalSignature {
  const combined = `${finding.title ?? ""} ${finding.body}`.trim();
  const tokens = normalizeTextTokens(combined);
  const predicates = [...new Set(tokens.filter((t) => PREDICATE_KEYWORDS.has(t)).map(stemVerb))].sort();
  const consequences = [...new Set(tokens.filter((t) => CONSEQUENCE_KEYWORDS.has(t)).map(stemVerb))].sort();
  const operation = tokens.find((t) => !PREDICATE_KEYWORDS.has(t) && !CONSEQUENCE_KEYWORDS.has(t)) ?? "";
  const category = (finding.category ?? "general").toLowerCase();
  return {
    operation,
    predicate: predicates.join("+"),
    consequence: consequences.length > 0 ? `${category}:${consequences.join("+")}` : category,
    tokens: [...new Set(tokens)],
  };
}

function canonicalPath(path: string, renameAliases?: ReadonlyMap<string, string>): string {
  const norm = normalizeEvidencePath(path);
  if (!renameAliases) return norm;
  return normalizeEvidencePath(renameAliases.get(norm) ?? norm);
}

function jaccardOverlap(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let shared = 0;
  for (const token of setA) {
    if (setB.has(token)) shared++;
  }
  const union = setA.size + setB.size - shared;
  return union === 0 ? 0 : shared / union;
}

/**
 * Two-stage deduplication:
 * 1. Line proximity narrows candidates (with corroborated rename aliases only).
 * 2. Matching operation, triggering predicate, and consequence establishes equivalence.
 * Ambiguous pairs return `"uncertain"` so callers keep both for bounded verification.
 */
export function areCausallyEquivalentFindings(
  a: Pick<Finding, "path" | "line" | "title" | "body" | "category">,
  b: Pick<Finding, "path" | "line" | "title" | "body" | "category">,
  options: { lineProximity?: number; renameAliases?: ReadonlyMap<string, string> } = {},
): CausalMatchResult {
  const maxDistance = options.lineProximity ?? 2;
  const pathA = canonicalPath(a.path, options.renameAliases);
  const pathB = canonicalPath(b.path, options.renameAliases);
  if (pathA !== pathB) return "distinct";
  if (Math.abs(a.line - b.line) > maxDistance) return "distinct";

  if (a.category && b.category && a.category !== b.category) {
    return "distinct";
  }

  const normBodyA = a.body.trim().toLowerCase().replace(/\s+/g, " ");
  const normBodyB = b.body.trim().toLowerCase().replace(/\s+/g, " ");
  if (normBodyA === normBodyB) return "equivalent";

  const sigA = extractCausalSignature(a);
  const sigB = extractCausalSignature(b);
  const overlap = jaccardOverlap(sigA.tokens, sigB.tokens);

  if (
    sigA.predicate.length > 0 &&
    sigA.predicate === sigB.predicate &&
    sigA.consequence === sigB.consequence
  ) {
    return "equivalent";
  }
  if (overlap >= 0.55) return "equivalent";

  const predOverlap =
    sigA.predicate.length > 0 &&
    sigB.predicate.length > 0 &&
    sigA.predicate.split("+").some((p) => sigB.predicate.split("+").includes(p));
  const consWordsA = sigA.consequence.includes(":") ? sigA.consequence.split(":")[1]!.split("+") : [];
  const consWordsB = sigB.consequence.includes(":") ? sigB.consequence.split(":")[1]!.split("+") : [];
  const consOverlap =
    consWordsA.length > 0 &&
    consWordsB.length > 0 &&
    consWordsA.some((c) => consWordsB.includes(c));

  if (!predOverlap && overlap < 0.25) {
    return "distinct";
  }
  if (!predOverlap && !consOverlap && overlap < 0.35) {
    return "distinct";
  }
  return "uncertain";
}

/**
 * Derives a stable cross-push issue key from repository, scoped symbol,
 * normalized operation, predicate, and failure type. Excludes headSha and
 * evidence revision so line shifts preserve issue identity while per-run
 * `computeCandidateId` stays exact for checkpoint validation.
 */
export function deriveStableIssueKey(input: {
  repository: string;
  scopedSymbol: string;
  operation: string;
  predicate: string;
  failureType: string;
}): string {
  const canonical = [
    input.repository.trim().toLowerCase(),
    input.scopedSymbol.trim().toLowerCase(),
    stemVerb(input.operation.trim().toLowerCase()),
    stemVerb(input.predicate.trim().toLowerCase()),
    input.failureType.trim().toLowerCase(),
  ].join("\0");
  const digest = createHash("sha256").update(canonical, "utf8").digest("hex").slice(0, 20);
  return `issue:${digest}`;
}
