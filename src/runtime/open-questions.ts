import type { RememberedFinding, SnapshotFile } from "../execution/contracts.ts";
import type { PinnedReference } from "./compaction-plan.ts";
import { extractChangedSymbols, verifySymbolReferenceInCode } from "./symbol-impact.ts";
import type { ToolOutcome } from "./tools/registry.ts";

export const MAX_OPEN_QUESTIONS_PER_PASS = 4;
export const MAX_REFS_PER_QUESTION = 3;

export type OpenQuestionKind = "caller" | "counterexample" | "prior-fix" | "conversion";
export type OpenQuestionStatus = "open" | "answered" | "unavailable";
export type OpenQuestionImpact = "high" | "medium" | "low";

export type OpenQuestion = {
  id: string;
  head: string;
  kind: OpenQuestionKind;
  ask: string;
  requiredRefs: string[];
  contraryRefs: string[];
  status: OpenQuestionStatus;
  impact: OpenQuestionImpact;
};

export type QuestionTargetHint = {
  targetPath?: string;
  targetSymbol?: string;
  producerPath?: string;
  priorLine?: number;
};

export type ParsedScopedRef = {
  head: string;
  path: string;
  startLine: number;
  endLine: number;
};

const IMPACT_RANK: Record<OpenQuestionImpact, number> = {
  high: 3,
  medium: 2,
  low: 1,
};

const IMPACT_PRIORITY: Record<OpenQuestionImpact, number> = {
  high: 100,
  medium: 70,
  low: 40,
};

const ADAPTER_HINT_RE =
  /(?:adapter|wrapper|mapper|normaliz|client|consumer|convert|bridge|compat|gateway|handler|controller)/i;

const CONTRACT_CHANGE_RE =
  /^[+-]\s*(?:export\s+(?:async\s+)?(?:function|class|type|interface|const|let)\b|return\s+(?:0|null|undefined)\b|.*\b(?:cursor|nextCursor|endMarker|END_MARKER|pageToken|offset)\b)/;

const DISPROOF_LINE_RE =
  /\b(?:normalize|normalise|guard|clamp|END_MARKER|endMarker)\b|(?:===|!==|<=|>=)\s*0\b|\?\?|\|\|\s*null\b|\breturn\s+(?:null|undefined)\b/;

const IMPACT_STRUCTURED_RE =
  /^-\s*`([A-Za-z_$][A-Za-z0-9_$]*)`\s*\(([^)]+)\)\s*\|\s*(.+)$/;
const IMPACT_SIMPLE_RE =
  /\b([A-Za-z_$][A-Za-z0-9_$]*)\s+called\s+by\s+([A-Za-z0-9_./-]+\.[A-Za-z0-9]+)(?::(\d+))?/i;
const CALLER_TOKEN_RE = /([A-Za-z0-9_./-]+\.[A-Za-z0-9]+)(?::(\d+))?(?:\s*\(([^)]+)\))?/g;
const HUNK_HEADER_RE = /^@@\s*-\d+(?:,\d+)?\s*\+(\d+)(?:,\d+)?\s*@@/;

function normalizePath(path: string): string {
  return path.trim().replace(/\\/g, "/").replace(/^\.\//, "");
}

function isValidLine(line: number): boolean {
  return Number.isInteger(line) && line >= 1;
}

/** Formats a snapshot-scoped code reference (`<head>:<path>:<line>` or `<head>:<path>:<start>-<end>`). */
export function formatScopedRef(
  head: string,
  path: string,
  startLine: number,
  endLine?: number,
): string {
  const cleanHead = head.trim();
  const cleanPath = normalizePath(path);
  if (!cleanHead || !cleanPath || !isValidLine(startLine)) return "";
  if (endLine !== undefined && isValidLine(endLine) && endLine > startLine) {
    return `${cleanHead}:${cleanPath}:${startLine}-${endLine}`;
  }
  return `${cleanHead}:${cleanPath}:${startLine}`;
}

/** Parses and validates a scoped reference against the expected snapshot head SHA. */
export function parseScopedRef(ref: string, expectedHead: string): ParsedScopedRef | null {
  const cleanExpected = expectedHead.trim();
  if (!cleanExpected || !ref) return null;
  const prefix = `${cleanExpected}:`;
  if (!ref.startsWith(prefix)) return null;
  const rest = ref.slice(prefix.length);
  const lastColon = rest.lastIndexOf(":");
  if (lastColon <= 0) return null;
  const rawPath = rest.slice(0, lastColon);
  const rangePart = rest.slice(lastColon + 1);
  const cleanPath = normalizePath(rawPath);
  if (!cleanPath || cleanPath.includes("..") || cleanPath.startsWith("/")) return null;
  const match = /^(\d+)(?:-(\d+))?$/.exec(rangePart);
  if (!match) return null;
  const startLine = Number(match[1]);
  const endLine = match[2] ? Number(match[2]) : startLine;
  if (!isValidLine(startLine) || !isValidLine(endLine) || endLine < startLine) return null;
  return { head: cleanExpected, path: cleanPath, startLine, endLine };
}

function sanitizeScopedRefs(
  refs: readonly string[],
  head: string,
  maxRefs: number,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const ref of refs) {
    const parsed = parseScopedRef(ref, head);
    if (!parsed) continue;
    const normalized = formatScopedRef(
      parsed.head,
      parsed.path,
      parsed.startLine,
      parsed.endLine > parsed.startLine ? parsed.endLine : undefined,
    );
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
    if (out.length >= maxRefs) break;
  }
  return out;
}

function findFirstChangedContractLine(file: SnapshotFile): { line: number; text: string } | null {
  const lines = file.patch.split("\n");
  let rightLine = 0;
  let hasHunk = false;
  for (const raw of lines) {
    const hunkMatch = HUNK_HEADER_RE.exec(raw);
    if (hunkMatch) {
      rightLine = Number(hunkMatch[1]);
      hasHunk = true;
      continue;
    }
    if (!hasHunk || raw.startsWith("+++") || raw.startsWith("---")) continue;
    if (raw.startsWith("+")) {
      if (CONTRACT_CHANGE_RE.test(raw)) {
        return { line: Math.max(1, rightLine), text: raw.slice(1).trim() };
      }
      rightLine++;
    } else if (raw.startsWith("-")) {
      if (CONTRACT_CHANGE_RE.test(raw)) {
        return { line: Math.max(1, rightLine), text: raw.slice(1).trim() };
      }
    } else if (!raw.startsWith("\\")) {
      rightLine++;
    }
  }
  return null;
}

type ParsedImpactCaller = {
  path: string;
  line?: number;
  callerSymbol?: string;
};

type ParsedImpactEntry = {
  symbol: string;
  definedIn: string;
  callers: ParsedImpactCaller[];
};

function parseImpactSummaryEntries(impactSummary: string): ParsedImpactEntry[] {
  const entries: ParsedImpactEntry[] = [];
  for (const rawLine of impactSummary.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const structured = IMPACT_STRUCTURED_RE.exec(line);
    if (structured) {
      const symbol = structured[1]!;
      const definedIn = normalizePath(structured[2]!);
      const segments = structured[3]!.split("|").map((s) => s.trim());
      const callersSegment = segments.find((s) => s.toLowerCase().startsWith("callers:"));
      if (!callersSegment) continue;
      const body = callersSegment.slice("callers:".length).trim();
      const callers: ParsedImpactCaller[] = [];
      for (const token of body.split(",")) {
        CALLER_TOKEN_RE.lastIndex = 0;
        const m = CALLER_TOKEN_RE.exec(token.trim());
        if (!m) continue;
        const callerPath = normalizePath(m[1]!);
        const callerLine = m[2] ? Number(m[2]) : undefined;
        const callerSymbol = m[3]?.trim() || undefined;
        if (!callerPath) continue;
        callers.push({
          path: callerPath,
          ...(callerLine && isValidLine(callerLine) ? { line: callerLine } : {}),
          ...(callerSymbol ? { callerSymbol } : {}),
        });
      }
      if (callers.length > 0) entries.push({ symbol, definedIn, callers });
      continue;
    }

    const simple = IMPACT_SIMPLE_RE.exec(line);
    if (simple) {
      const symbol = simple[1]!;
      const callerPath = normalizePath(simple[2]!);
      const callerLine = simple[3] ? Number(simple[3]) : undefined;
      entries.push({
        symbol,
        definedIn: "",
        callers: [
          {
            path: callerPath,
            ...(callerLine && isValidLine(callerLine) ? { line: callerLine } : {}),
          },
        ],
      });
    }
  }
  return entries;
}

function patchMentionsSymbol(file: SnapshotFile, symbol: string): boolean {
  for (const raw of file.patch.split("\n")) {
    if (!raw.startsWith("+") && !raw.startsWith("-")) continue;
    if (raw.startsWith("+++") || raw.startsWith("---")) continue;
    if (verifySymbolReferenceInCode(raw.slice(1), symbol, file.path)) return true;
  }
  return false;
}

function findSymbolLineInPatch(file: SnapshotFile, symbol: string): number {
  const lines = file.patch.split("\n");
  let rightLine = 0;
  let hasHunk = false;
  for (const raw of lines) {
    const hunkMatch = HUNK_HEADER_RE.exec(raw);
    if (hunkMatch) {
      rightLine = Number(hunkMatch[1]);
      hasHunk = true;
      continue;
    }
    if (!hasHunk || raw.startsWith("+++") || raw.startsWith("---")) continue;
    if (raw.startsWith("+")) {
      if (verifySymbolReferenceInCode(raw.slice(1), symbol, file.path)) {
        return Math.max(1, rightLine);
      }
      rightLine++;
    } else if (raw.startsWith("-")) {
      if (verifySymbolReferenceInCode(raw.slice(1), symbol, file.path)) {
        return Math.max(1, rightLine);
      }
    } else if (!raw.startsWith("\\")) {
      rightLine++;
    }
  }
  return file.changedLines[0] ?? 1;
}

/**
 * Bounded per-scope registry of unresolved review questions used to derive live
 * compaction pins and hybrid summary eligibility at every compacting turn.
 */
export class OpenQuestionRegistry {
  readonly head: string;
  readonly maxQuestions: number;
  readonly maxRefsPerQuestion: number;
  private readonly questions: OpenQuestion[] = [];
  private readonly hints = new Map<string, QuestionTargetHint>();

  constructor(options: {
    head: string;
    maxQuestions?: number;
    maxRefsPerQuestion?: number;
    initial?: ReadonlyArray<{ question: OpenQuestion; hint?: QuestionTargetHint }>;
  }) {
    this.head = options.head.trim();
    this.maxQuestions = Math.max(1, Math.trunc(options.maxQuestions ?? MAX_OPEN_QUESTIONS_PER_PASS));
    this.maxRefsPerQuestion = Math.max(
      1,
      Math.trunc(options.maxRefsPerQuestion ?? MAX_REFS_PER_QUESTION),
    );
    if (options.initial) {
      for (const entry of options.initial) {
        this.add(entry.question, entry.hint);
      }
    }
  }

  /** Adds a scoped question while enforcing per-pass question and ref caps. */
  add(question: OpenQuestion, hint?: QuestionTargetHint): boolean {
    if (!question.id.trim() || question.head.trim() !== this.head) return false;
    if (this.questions.some((q) => q.id === question.id)) return false;

    const normalized: OpenQuestion = {
      id: question.id.trim(),
      head: this.head,
      kind: question.kind,
      ask: question.ask.trim().slice(0, 240),
      requiredRefs: sanitizeScopedRefs(question.requiredRefs, this.head, this.maxRefsPerQuestion),
      contraryRefs: sanitizeScopedRefs(question.contraryRefs, this.head, this.maxRefsPerQuestion),
      status: question.status,
      impact: question.impact,
    };
    if (!normalized.ask) return false;

    const openCount = this.questions.filter((q) => q.status === "open").length;
    if (normalized.status === "open" && openCount >= this.maxQuestions) {
      let evictIndex = -1;
      let lowestRank = IMPACT_RANK[normalized.impact];
      for (let i = 0; i < this.questions.length; i++) {
        const candidate = this.questions[i]!;
        if (candidate.status !== "open") continue;
        const rank = IMPACT_RANK[candidate.impact];
        if (rank < lowestRank) {
          lowestRank = rank;
          evictIndex = i;
        }
      }
      if (evictIndex < 0) return false;
      const evicted = this.questions.splice(evictIndex, 1)[0]!;
      this.hints.delete(evicted.id);
    }

    this.questions.push(normalized);
    if (hint) {
      this.hints.set(normalized.id, {
        ...(hint.targetPath ? { targetPath: normalizePath(hint.targetPath) } : {}),
        ...(hint.targetSymbol ? { targetSymbol: hint.targetSymbol } : {}),
        ...(hint.producerPath ? { producerPath: normalizePath(hint.producerPath) } : {}),
        ...(hint.priorLine && isValidLine(hint.priorLine) ? { priorLine: hint.priorLine } : {}),
      });
    }
    return true;
  }

  getAll(): readonly OpenQuestion[] {
    return this.questions.map((q) => ({
      ...q,
      requiredRefs: [...q.requiredRefs],
      contraryRefs: [...q.contraryRefs],
    }));
  }

  getOpen(): readonly OpenQuestion[] {
    return this.getAll().filter((q) => q.status === "open");
  }

  markAnswered(id: string, contraryOrSettlementRef?: string): boolean {
    const q = this.questions.find((item) => item.id === id);
    if (!q) return false;
    q.status = "answered";
    if (contraryOrSettlementRef) {
      this.pushRef(q.contraryRefs, contraryOrSettlementRef);
    }
    return true;
  }

  markUnavailable(id: string): boolean {
    const q = this.questions.find((item) => item.id === id);
    if (!q) return false;
    q.status = "unavailable";
    return true;
  }

  recordRequiredRef(id: string, ref: string): boolean {
    const q = this.questions.find((item) => item.id === id);
    if (!q) return false;
    return this.pushRef(q.requiredRefs, ref);
  }

  recordContraryRef(id: string, ref: string): boolean {
    const q = this.questions.find((item) => item.id === id);
    if (!q) return false;
    return this.pushRef(q.contraryRefs, ref);
  }

  /** Derives live unresolved question prompts from currently open entries only. */
  derivePendingQuestions(): string[] {
    return this.questions
      .filter((q) => q.status === "open")
      .slice(0, this.maxQuestions)
      .map((q) => `[${q.kind}] ${q.ask}`);
  }

  /**
   * Derives live pinned references for deterministic compaction.
   * High-impact counterexamples receive a priority boost so they stay pinned
   * alongside supporting excerpts.
   */
  derivePinnedRefs(): PinnedReference[] {
    const out: PinnedReference[] = [];
    const seen = new Set<string>();
    for (const q of this.questions) {
      if (q.status !== "open") continue;
      const basePriority = IMPACT_PRIORITY[q.impact];
      for (const ref of q.requiredRefs) {
        const parsed = parseScopedRef(ref, this.head);
        if (!parsed) continue;
        const key = `${parsed.path}:${parsed.startLine}:${q.id}:req`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          path: parsed.path,
          line: parsed.startLine,
          priority: basePriority,
          questionId: q.id,
        });
      }
      for (const ref of q.contraryRefs) {
        const parsed = parseScopedRef(ref, this.head);
        if (!parsed) continue;
        const key = `${parsed.path}:${parsed.startLine}:${q.id}:con`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          path: parsed.path,
          line: parsed.startLine,
          priority: basePriority + 5,
          questionId: q.id,
        });
      }
    }
    return out;
  }

  /** Updates open questions from a validated repository tool outcome for this head snapshot. */
  recordToolOutcome(input: {
    head: string;
    outcome: ToolOutcome;
    callArgs?: Record<string, unknown>;
  }): void {
    if (input.head.trim() !== this.head) return;
    const { outcome, callArgs } = input;

    if (!outcome.ok) {
      if (outcome.code !== "not_found" && outcome.code !== "denied") return;
      const rawPath = typeof callArgs?.path === "string" ? normalizePath(callArgs.path) : "";
      if (!rawPath) return;
      for (const q of this.questions) {
        if (q.status !== "open") continue;
        const hint = this.hints.get(q.id);
        if (hint?.targetPath === rawPath) {
          q.status = "unavailable";
        }
      }
      return;
    }

    if (outcome.data.kind === "search") {
      const query = typeof callArgs?.query === "string" ? callArgs.query.trim() : outcome.data.query;
      if (!query) return;
      for (const q of this.questions) {
        if (q.status !== "open" || q.kind !== "caller") continue;
        const hint = this.hints.get(q.id);
        if (hint?.targetSymbol !== query) continue;
        const externalMatches = outcome.data.matches.filter(
          (m) => normalizePath(m.path) !== hint.producerPath,
        );
        if (outcome.completeness.status === "complete" && externalMatches.length === 0) {
          q.status = "answered";
        }
      }
      return;
    }

    if (outcome.data.kind === "references") {
      const symbol = outcome.data.symbol;
      for (const q of this.questions) {
        if (q.status !== "open" || (q.kind !== "caller" && q.kind !== "conversion")) continue;
        const hint = this.hints.get(q.id);
        if (hint?.targetSymbol !== symbol) continue;
        const externalRefs = outcome.data.references.filter(
          (r) => normalizePath(r.path) !== hint.producerPath,
        );
        if (outcome.completeness.status === "complete" && externalRefs.length === 0) {
          q.status = "answered";
          continue;
        }
        const first = externalRefs[0];
        if (first) {
          const ref = formatScopedRef(this.head, first.path, first.line);
          if (ref) this.pushRef(q.requiredRefs, ref);
        }
      }
      return;
    }

    if (outcome.data.kind !== "read") return;
    if (outcome.data.ref !== "head") return;
    if (outcome.data.refSha && outcome.data.refSha !== this.head) return;

    const readPath = normalizePath(outcome.data.path);
    const readRef = formatScopedRef(
      this.head,
      readPath,
      outcome.data.startLine,
      outcome.data.endLine,
    );
    const isFullFile =
      outcome.data.startLine === 1 &&
      outcome.data.endLine >= outcome.data.totalLines &&
      !outcome.data.truncated;

    for (const q of this.questions) {
      if (q.status !== "open") continue;
      const hint = this.hints.get(q.id);
      const refTargetsPath = q.requiredRefs.some((r) => parseScopedRef(r, this.head)?.path === readPath);
      const matchesQuestion =
        hint?.targetPath === readPath || refTargetsPath || q.ask.includes(readPath);
      if (!matchesQuestion) continue;

      if (q.kind === "prior-fix") {
        const priorLine =
          hint?.priorLine ??
          q.requiredRefs
            .map((r) => parseScopedRef(r, this.head))
            .find((p) => p?.path === readPath)?.startLine;
        if (
          priorLine !== undefined &&
          outcome.data.startLine === 1 &&
          !outcome.data.truncated &&
          outcome.data.totalLines < priorLine
        ) {
          q.status = "unavailable";
        } else if (readRef) {
          this.pushRef(q.requiredRefs, readRef);
        }
        continue;
      }

      if (readRef) this.pushRef(q.requiredRefs, readRef);

      const isTargetConsumer =
        hint?.targetPath === readPath ||
        (hint?.producerPath !== undefined && hint.producerPath !== readPath);
      if (!isTargetConsumer) continue;

      const disproofRow = outcome.data.rows.find((row) => DISPROOF_LINE_RE.test(row.text));
      if (disproofRow) {
        const ref = formatScopedRef(this.head, readPath, disproofRow.line);
        if (ref) this.pushRef(q.contraryRefs, ref);
        q.status = "answered";
        continue;
      }

      if (q.kind === "caller" && isFullFile && hint?.targetSymbol) {
        const fullText = outcome.data.rows.map((row) => row.text).join("\n");
        if (!verifySymbolReferenceInCode(fullText, hint.targetSymbol, readPath)) {
          q.status = "answered";
        }
      }
    }
  }

  private pushRef(target: string[], rawRef: string): boolean {
    const parsed = parseScopedRef(rawRef, this.head);
    if (!parsed) return false;
    const normalized = formatScopedRef(
      parsed.head,
      parsed.path,
      parsed.startLine,
      parsed.endLine > parsed.startLine ? parsed.endLine : undefined,
    );
    if (!normalized || target.includes(normalized)) return false;
    if (target.length >= this.maxRefsPerQuestion) return false;
    target.push(normalized);
    return true;
  }
}

/**
 * Builds the initial bounded set of open questions for a review bundle.
 * An ordinary changed line alone never creates a question.
 */
export function buildInitialOpenQuestions(input: {
  head: string;
  bundleFiles: readonly SnapshotFile[];
  impactSummary?: string;
  priorFindings?: readonly RememberedFinding[];
  maxQuestions?: number;
}): Array<{ question: OpenQuestion; hint?: QuestionTargetHint }> {
  const head = input.head.trim();
  if (!head || input.bundleFiles.length === 0) return [];

  const maxQuestions = Math.max(1, Math.trunc(input.maxQuestions ?? MAX_OPEN_QUESTIONS_PER_PASS));
  const bundleByPath = new Map<string, SnapshotFile>();
  for (const file of input.bundleFiles) {
    bundleByPath.set(normalizePath(file.path), file);
  }
  const impactEntries = input.impactSummary ? parseImpactSummaryEntries(input.impactSummary) : [];
  const bundleCallerPaths = new Set<string>();
  for (const entry of impactEntries) {
    if (!entry.definedIn || bundleByPath.has(entry.definedIn)) {
      for (const caller of entry.callers) bundleCallerPaths.add(caller.path);
    }
  }

  const out: Array<{ question: OpenQuestion; hint?: QuestionTargetHint }> = [];
  const seenIds = new Set<string>();
  const push = (question: OpenQuestion, hint?: QuestionTargetHint) => {
    if (out.length >= maxQuestions || seenIds.has(question.id)) return;
    seenIds.add(question.id);
    out.push({ question, ...(hint ? { hint } : {}) });
  };

  // 1. Open prior findings whose file or dependency is touched by this bundle.
  for (const pf of input.priorFindings ?? []) {
    if (out.length >= maxQuestions) break;
    if (pf.status !== "open") continue;
    const pfPath = normalizePath(pf.path);
    if (!bundleByPath.has(pfPath) && !bundleCallerPaths.has(pfPath)) continue;
    const ref = formatScopedRef(head, pfPath, pf.line);
    if (!ref) continue;
    push(
      {
        id: `prior-fix:${pfPath}:${pf.line}`,
        head,
        kind: "prior-fix",
        ask: `Does the change resolve or worsen prior open issue at ${pfPath}:${pf.line}?`,
        requiredRefs: [ref],
        contraryRefs: [],
        status: "open",
        impact: "high",
      },
      { targetPath: pfPath, priorLine: pf.line },
    );
  }

  // 2. Conversion / adapter questions and 3. Unresolved external callers on changed contracts.
  const changedSymbols = extractChangedSymbols(input.bundleFiles);
  const symbolSetByPath = new Map<string, Set<string>>();
  for (const sym of changedSymbols) {
    const p = normalizePath(sym.filePath);
    let set = symbolSetByPath.get(p);
    if (!set) {
      set = new Set();
      symbolSetByPath.set(p, set);
    }
    set.add(sym.name);
  }

  const conversions: Array<{ question: OpenQuestion; hint: QuestionTargetHint }> = [];
  const callers: Array<{ question: OpenQuestion; hint: QuestionTargetHint }> = [];

  for (const entry of impactEntries) {
    const producerFile = entry.definedIn
      ? bundleByPath.get(entry.definedIn)
      : [...bundleByPath.values()].find((f) => patchMentionsSymbol(f, entry.symbol));
    if (!producerFile) continue;

    const producerPath = normalizePath(producerFile.path);
    const hasContractChange =
      Boolean(symbolSetByPath.get(producerPath)?.has(entry.symbol)) ||
      findFirstChangedContractLine(producerFile) !== null;
    if (!hasContractChange) continue;

    const externalCallers = entry.callers.filter((c) => !bundleByPath.has(c.path));
    if (externalCallers.length === 0) continue;

    const contractLine = findFirstChangedContractLine(producerFile);
    const producerLine = contractLine?.line ?? findSymbolLineInPatch(producerFile, entry.symbol);
    const producerRef = formatScopedRef(head, producerPath, producerLine);
    const primaryCaller = externalCallers[0]!;
    const callerRef = primaryCaller.line
      ? formatScopedRef(head, primaryCaller.path, primaryCaller.line)
      : "";
    const requiredRefs = [producerRef, callerRef].filter(Boolean).slice(0, MAX_REFS_PER_QUESTION);

    const isConversion =
      ADAPTER_HINT_RE.test(primaryCaller.path) ||
      (primaryCaller.callerSymbol !== undefined && ADAPTER_HINT_RE.test(primaryCaller.callerSymbol));

    if (isConversion) {
      conversions.push({
        question: {
          id: `conversion:${producerPath}:${entry.symbol}:${primaryCaller.path}`,
          head,
          kind: "conversion",
          ask: `Does adapter ${primaryCaller.path} normalize the changed boundary of ${entry.symbol} in ${producerPath}?`,
          requiredRefs,
          contraryRefs: [],
          status: "open",
          impact: "high",
        },
        hint: {
          targetPath: primaryCaller.path,
          targetSymbol: entry.symbol,
          producerPath,
        },
      });
    } else {
      callers.push({
        question: {
          id: `caller:${producerPath}:${entry.symbol}:${primaryCaller.path}`,
          head,
          kind: "caller",
          ask: `Does external caller ${primaryCaller.path} handle the changed contract of ${entry.symbol} from ${producerPath}?`,
          requiredRefs,
          contraryRefs: [],
          status: "open",
          impact: "high",
        },
        hint: {
          targetPath: primaryCaller.path,
          targetSymbol: entry.symbol,
          producerPath,
        },
      });
    }
  }

  for (const item of conversions) push(item.question, item.hint);
  for (const item of callers) push(item.question, item.hint);

  return out;
}
