import { parseUnifiedDiff, type LocalDiffEntry } from "../src/cli/local-scm.ts";
import type { Finding, ReviewVerdict, SnapshotFile } from "../src/execution/contracts.ts";
import { parsePatchHunks } from "../src/runtime/diff-context.ts";
import type { EvalCase, ExpectedFinding } from "./fixtures.ts";
import type { CaseScore } from "./scorer.ts";

export type MartianExpectedIssue = {
  path: string;
  line?: number;
  start_line?: number;
  end_line?: number;
  severity?: string;
  description?: string;
  body?: string;
  keywords?: string[];
  category?: string;
};

export type MartianDatasetEntry = {
  id: string;
  title?: string;
  body?: string;
  diff?: string;
  patch?: string;
  files?: Array<{
    path: string;
    patch: string;
    status?: string;
    previousPath?: string;
  }>;
  ground_truth_comments?: MartianExpectedIssue[];
  expected_issues?: MartianExpectedIssue[];
  repoFiles?: Record<string, string>;
  offlineCandidates?: Finding[];
  pr_url?: string;
  url?: string;
};

export type MartianPredictionComment = {
  path: string;
  line: number;
  start_line?: number;
  severity: Finding["severity"];
  body: string;
  title?: string;
  confidence_score?: number;
  agreement_count?: number;
};

export type MartianPredictionEntry = {
  id: string;
  pr_url?: string;
  verdict?: ReviewVerdict["decision"];
  passed: boolean;
  true_positives: number;
  false_positives: number;
  false_negatives: number;
  anchor_compliance: number;
  cost_usd: number | null;
  comments: MartianPredictionComment[];
};

export type MartianExportPayload = {
  schemaVersion: 1;
  benchmark: "martian-compat";
  generatedAt: string;
  provider: string;
  model: string;
  suite: string;
  metrics: {
    casesTotal: number;
    casesPassed: number;
    precision: number;
    recall: number;
    f1: number;
    falsePositiveRate: number;
    anchorCompliance: number;
    totalCostUsd: number | null;
    costPerPrUsd: number | null;
  };
  predictions: MartianPredictionEntry[];
};

const STOP_WORDS = new Set([
  "that",
  "this",
  "with",
  "from",
  "have",
  "been",
  "will",
  "would",
  "could",
  "should",
  "there",
  "their",
  "they",
  "them",
  "then",
  "than",
  "when",
  "where",
  "which",
  "while",
  "what",
  "into",
  "only",
  "also",
  "some",
  "such",
  "more",
  "most",
  "very",
  "just",
  "over",
  "after",
  "before",
  "does",
  "done",
  "being",
  "because",
  "about",
  "above",
  "below",
  "between",
  "under",
  "again",
  "other",
  "here",
  "were",
  "your",
  "make",
  "used",
  "using",
  "without",
  "within",
  "never",
  "always",
  "still",
  "even",
  "each",
  "both",
  "same",
  "need",
  "needs",
  "must",
  "line",
  "code",
  "file",
]);

const SECURITY_PATTERN = /(?:auth|sql|ssrf|xss|inject|secret|path|csrf|jwt|proto)/i;
const CONCURRENCY_PATTERN =
  /(?:\brace\b|\b(?:un)?lock(?:s|ed|ing)?\b|deadlock|atomic|idempoten|concurren|mutex)/i;

function round3(value: number): number {
  return Number(value.toFixed(3));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Strips leading `./` prefixes and returns the normalized path when it is a
 * safe repository-relative path; otherwise returns `null`.
 */
function normalizeSafePath(rawPath: string): string | null {
  let value = rawPath.trim();
  while (value.startsWith("./")) {
    value = value.slice(2);
  }
  if (
    value.length === 0 ||
    value.length > 1_000 ||
    value.startsWith("/") ||
    /^[A-Za-z]:\//.test(value) ||
    value.includes("\\") ||
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u001f\u007f]/.test(value) ||
    value.split("/").some((part) => part === ".." || part === ".")
  ) {
    return null;
  }
  return value;
}

/**
 * Splits a unified diff into per-file patch entries. Reuses `parseUnifiedDiff`
 * for `git diff` payloads and handles plain `---`/`+++` unified diffs when
 * `diff --git` headers are absent.
 */
function splitUnifiedDiff(diffText: string): LocalDiffEntry[] {
  if (/^diff --git /m.test(diffText)) {
    return parseUnifiedDiff(diffText);
  }

  const entries: LocalDiffEntry[] = [];
  const lines = diffText.split("\n");
  let oldPath: string | undefined;
  let newPath: string | undefined;
  let patchLines: string[] = [];
  let inHunk = false;
  let oldRemaining = 0;
  let newRemaining = 0;

  const flush = () => {
    const chosen = newPath ?? oldPath;
    if (chosen && patchLines.length > 0) {
      entries.push({
        path: chosen,
        patch: patchLines.join("\n"),
        status: !oldPath ? "added" : !newPath ? "removed" : "modified",
      });
    }
    oldPath = undefined;
    newPath = undefined;
    patchLines = [];
    inHunk = false;
    oldRemaining = 0;
    newRemaining = 0;
  };

  for (const line of lines) {
    if (inHunk) {
      if (line.startsWith("@@ ")) {
        const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
        oldRemaining = hunk?.[1] !== undefined ? Number(hunk[1]) : 1;
        newRemaining = hunk?.[2] !== undefined ? Number(hunk[2]) : 1;
        patchLines.push(line);
        continue;
      }
      if (line.startsWith("\\")) {
        patchLines.push(line);
        continue;
      }
      if (oldRemaining > 0 || newRemaining > 0) {
        patchLines.push(line);
        if (line.startsWith("+")) {
          newRemaining = Math.max(0, newRemaining - 1);
        } else if (line.startsWith("-")) {
          oldRemaining = Math.max(0, oldRemaining - 1);
        } else {
          oldRemaining = Math.max(0, oldRemaining - 1);
          newRemaining = Math.max(0, newRemaining - 1);
        }
        continue;
      }
      inHunk = false;
    }

    if (line.startsWith("--- ")) {
      if (patchLines.length > 0) flush();
      const raw = line.slice(4).split("\t")[0]?.trim() ?? "";
      oldPath = raw === "/dev/null" ? undefined : raw.replace(/^a\//, "");
      continue;
    }
    if (line.startsWith("+++ ")) {
      const raw = line.slice(4).split("\t")[0]?.trim() ?? "";
      newPath = raw === "/dev/null" ? undefined : raw.replace(/^b\//, "");
      continue;
    }
    if (line.startsWith("@@ ")) {
      const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
      oldRemaining = hunk?.[1] !== undefined ? Number(hunk[1]) : 1;
      newRemaining = hunk?.[2] !== undefined ? Number(hunk[2]) : 1;
      inHunk = true;
      patchLines.push(line);
    }
  }
  flush();
  return entries;
}

function mapSeverity(raw: string | undefined): Finding["severity"] {
  const normalized = raw?.trim().toLowerCase();
  if (normalized === "critical" || normalized === "high" || normalized === "error") {
    return "high";
  }
  if (normalized === "medium" || normalized === "warn" || normalized === "warning") {
    return "medium";
  }
  if (normalized === "low" || normalized === "info" || normalized === "note") {
    return "low";
  }
  return "medium";
}

function deriveKeywords(issue: MartianExpectedIssue): string[] {
  if (Array.isArray(issue.keywords)) {
    const explicit = [
      ...new Set(
        issue.keywords
          .filter((kw): kw is string => typeof kw === "string")
          .map((kw) => kw.trim().toLowerCase())
          .filter((kw) => kw.length > 0),
      ),
    ];
    if (explicit.length > 0) return explicit;
  }

  const text = `${issue.description ?? ""} ${issue.body ?? ""}`.toLowerCase();
  const tokens = text
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 4 && !STOP_WORDS.has(token));
  const derived = [...new Set(tokens)].slice(0, 8);
  if (derived.length > 0) return derived;

  const categoryFallback = issue.category?.trim().toLowerCase();
  if (categoryFallback) return [categoryFallback];
  return ["issue"];
}

function inferCategory(issues: readonly MartianExpectedIssue[]): EvalCase["category"] {
  if (issues.length === 0) return "clean_pr";
  const combined = issues
    .map((issue) =>
      [issue.category ?? "", issue.description ?? "", issue.body ?? "", ...(issue.keywords ?? [])].join(
        " ",
      ),
    )
    .join(" ");
  if (SECURITY_PATTERN.test(combined)) return "bug_security";
  if (CONCURRENCY_PATTERN.test(combined)) return "bug_concurrency";
  return "bug_resource";
}

function parseRawEntries(rawText: string): unknown[] {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error("Martian dataset is empty.");
  }

  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (Array.isArray(parsed)) return parsed;
    if (isPlainObject(parsed)) {
      for (const key of ["cases", "items", "prs"] as const) {
        if (key in parsed) {
          const candidate = parsed[key];
          if (!Array.isArray(candidate)) {
            throw new Error(`Martian dataset field "${key}" must be an array.`);
          }
          return candidate;
        }
      }
      throw new Error(
        "Unsupported Martian dataset structure: expected a JSON array, an object with cases/items/prs, or JSONL.",
      );
    }
    throw new Error("Unsupported Martian dataset structure: expected an array or object.");
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.startsWith("Unsupported Martian dataset structure") ||
        error.message.startsWith("Martian dataset field"))
    ) {
      throw error;
    }

    // Fallback to newline-delimited JSONL when top-level JSON parsing fails.
    const lines = trimmed.split(/\r?\n/);
    if (lines.length <= 1) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`Malformed Martian dataset JSON: ${detail}`);
    }

    const entries: unknown[] = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!.trim();
      if (!line) continue;
      try {
        entries.push(JSON.parse(line));
      } catch (lineError) {
        const detail = lineError instanceof Error ? lineError.message : String(lineError);
        throw new Error(`Malformed Martian dataset JSONL at line ${i + 1}: ${detail}`);
      }
    }
    return entries;
  }
}

function buildSnapshotFiles(entry: MartianDatasetEntry, index: number): SnapshotFile[] {
  if (Array.isArray(entry.files) && entry.files.length > 0) {
    const files: SnapshotFile[] = [];
    for (const file of entry.files) {
      if (!isPlainObject(file) || typeof file.path !== "string" || typeof file.patch !== "string") {
        continue;
      }
      const path = normalizeSafePath(file.path);
      if (!path) continue;
      const hunks = parsePatchHunks(file.patch);
      const previousPath =
        typeof file.previousPath === "string" ? normalizeSafePath(file.previousPath) : null;
      files.push({
        path,
        patch: file.patch,
        changedLines: hunks.changedLines,
        hunkRightLines: hunks.hunkRightLines,
        status: typeof file.status === "string" ? file.status : "modified",
        ...(previousPath ? { previousPath } : {}),
      });
    }
    return files;
  }

  const rawDiff = typeof entry.diff === "string" ? entry.diff : typeof entry.patch === "string" ? entry.patch : "";
  if (!rawDiff.trim()) {
    throw new Error(`Martian dataset entry at index ${index} ("${entry.id}") is missing diff or files.`);
  }

  const files: SnapshotFile[] = [];
  for (const parsed of splitUnifiedDiff(rawDiff)) {
    if (parsed.patch === null) continue;
    const path = normalizeSafePath(parsed.path);
    if (!path) continue;
    const hunks = parsePatchHunks(parsed.patch);
    const previousPath = parsed.previousPath ? normalizeSafePath(parsed.previousPath) : null;
    files.push({
      path,
      patch: parsed.patch,
      changedLines: hunks.changedLines,
      hunkRightLines: hunks.hunkRightLines,
      status: parsed.status ?? "modified",
      ...(previousPath ? { previousPath } : {}),
    });
  }
  return files;
}

function mapExpectedIssues(issues: readonly MartianExpectedIssue[]): {
  expectedFindings: ExpectedFinding[];
  keptIssues: MartianExpectedIssue[];
} {
  const expectedFindings: ExpectedFinding[] = [];
  const keptIssues: MartianExpectedIssue[] = [];

  for (const issue of issues) {
    if (!isPlainObject(issue) || typeof issue.path !== "string") continue;
    const path = normalizeSafePath(issue.path);
    if (!path) continue;

    const startCandidate = issue.start_line ?? issue.line ?? 1;
    const endCandidate = issue.end_line ?? issue.line ?? startCandidate;
    const startLine = Number.isFinite(startCandidate) ? Math.max(1, Math.trunc(startCandidate)) : 1;
    const endLine = Number.isFinite(endCandidate)
      ? Math.max(1, Math.trunc(endCandidate))
      : startLine;
    const minLine = Math.min(startLine, endLine);
    const maxLine = Math.max(startLine, endLine);

    expectedFindings.push({
      path,
      lineRange: [minLine, maxLine],
      minSeverity: mapSeverity(issue.severity),
      keywords: deriveKeywords(issue),
    });
    keptIssues.push(issue);
  }

  return { expectedFindings, keptIssues };
}

export function computeF1(precision: number, recall: number): number {
  if (!Number.isFinite(precision) || !Number.isFinite(recall) || precision + recall <= 0) {
    return 0;
  }
  return round3((2 * precision * recall) / (precision + recall));
}

export function parseMartianDataset(rawText: string): EvalCase[] {
  const rawEntries = parseRawEntries(rawText);
  if (rawEntries.length === 0) {
    throw new Error("Martian dataset is empty.");
  }

  const cases: EvalCase[] = [];
  for (let i = 0; i < rawEntries.length; i++) {
    const raw = rawEntries[i];
    if (!isPlainObject(raw)) {
      throw new Error(`Martian dataset entry at index ${i} must be an object.`);
    }
    const entry = raw as unknown as MartianDatasetEntry;
    if (typeof entry.id !== "string" || entry.id.trim().length === 0) {
      throw new Error(`Martian dataset entry at index ${i} is missing a non-empty "id".`);
    }
    const id = entry.id.trim();
    const hasDiff =
      (typeof entry.diff === "string" && entry.diff.trim().length > 0) ||
      (typeof entry.patch === "string" && entry.patch.trim().length > 0);
    const hasFiles = Array.isArray(entry.files) && entry.files.length > 0;
    if (!hasDiff && !hasFiles) {
      throw new Error(`Martian dataset entry "${id}" is missing diff, patch, or files.`);
    }

    const files = buildSnapshotFiles(entry, i);
    const rawIssues = Array.isArray(entry.ground_truth_comments)
      ? entry.ground_truth_comments
      : Array.isArray(entry.expected_issues)
        ? entry.expected_issues
        : [];
    const { expectedFindings, keptIssues } = mapExpectedIssues(rawIssues);
    const category = inferCategory(keptIssues);

    const evalCase: EvalCase = {
      id,
      category,
      title: typeof entry.title === "string" && entry.title.trim() ? entry.title.trim() : id,
      snapshot: {
        headSha: id,
        baseSha: `${id}-base`,
        title: typeof entry.title === "string" && entry.title.trim() ? entry.title.trim() : id,
        body: typeof entry.body === "string" ? entry.body : "",
        state: "open",
        isFork: false,
        draft: false,
        files,
        partial: false,
        trustedInstructions: "",
      },
      expectedFindings,
      maxAllowedFalsePositives: 0,
      offlineCandidates: Array.isArray(entry.offlineCandidates) ? [...entry.offlineCandidates] : [],
      ...(isPlainObject(entry.repoFiles)
        ? { repoFiles: { ...(entry.repoFiles as Record<string, string>) } }
        : {}),
    };

    cases.push(evalCase);
  }

  return cases;
}

export function formatMartianPredictions(options: {
  model: string;
  provider: string;
  suite: string;
  results: readonly {
    id: string;
    findings: readonly Finding[];
    score: CaseScore;
    verdict?: ReviewVerdict;
    anchorCompliance: number;
    costUsd: number | null;
    prUrl?: string;
  }[];
}): MartianExportPayload {
  const { model, provider, suite, results } = options;

  let truePositives = 0;
  let falsePositives = 0;
  let falseNegatives = 0;
  let casesPassed = 0;
  let cleanCases = 0;
  let cleanWithFp = 0;
  let anchorSum = 0;
  let costSum = 0;
  let costCount = 0;

  const predictions: MartianPredictionEntry[] = results.map((result) => {
    truePositives += result.score.truePositives;
    falsePositives += result.score.falsePositives;
    falseNegatives += result.score.falseNegatives;
    if (result.score.passed) casesPassed++;
    if (result.score.category === "clean_pr") {
      cleanCases++;
      if (result.score.falsePositives > 0) cleanWithFp++;
    }
    anchorSum += result.anchorCompliance;
    if (result.costUsd !== null && Number.isFinite(result.costUsd)) {
      costSum += result.costUsd;
      costCount++;
    }

    const comments: MartianPredictionComment[] = result.findings.map((finding) => ({
      path: finding.path,
      line: finding.line,
      ...(finding.startLine !== undefined ? { start_line: finding.startLine } : {}),
      severity: finding.severity,
      body: finding.body,
      ...(finding.title !== undefined ? { title: finding.title } : {}),
      ...(finding.confidenceScore !== undefined
        ? { confidence_score: finding.confidenceScore }
        : {}),
      ...(finding.agreementCount !== undefined
        ? { agreement_count: finding.agreementCount }
        : {}),
    }));

    return {
      id: result.id,
      ...(result.prUrl !== undefined ? { pr_url: result.prUrl } : {}),
      ...(result.verdict !== undefined ? { verdict: result.verdict.decision } : {}),
      passed: result.score.passed,
      true_positives: result.score.truePositives,
      false_positives: result.score.falsePositives,
      false_negatives: result.score.falseNegatives,
      anchor_compliance: round3(result.anchorCompliance),
      cost_usd: result.costUsd,
      comments,
    };
  });

  const precision =
    truePositives + falsePositives > 0 ? round3(truePositives / (truePositives + falsePositives)) : 1;
  const recall =
    truePositives + falseNegatives > 0 ? round3(truePositives / (truePositives + falseNegatives)) : 1;
  const f1 = computeF1(precision, recall);
  const falsePositiveRate = cleanCases > 0 ? round3(cleanWithFp / cleanCases) : 0;
  const anchorCompliance = results.length > 0 ? round3(anchorSum / results.length) : 1;
  const totalCostUsd = costCount > 0 ? Number(costSum.toFixed(6)) : null;
  const costPerPrUsd =
    totalCostUsd !== null && results.length > 0
      ? Number((totalCostUsd / results.length).toFixed(6))
      : null;

  return {
    schemaVersion: 1,
    benchmark: "martian-compat",
    generatedAt: new Date().toISOString(),
    provider,
    model,
    suite,
    metrics: {
      casesTotal: results.length,
      casesPassed,
      precision,
      recall,
      f1,
      falsePositiveRate,
      anchorCompliance,
      totalCostUsd,
      costPerPrUsd,
    },
    predictions,
  };
}
