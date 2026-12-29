import type { Finding } from "../src/execution/contracts.ts";
import { severityAtLeast } from "../src/runtime/repo-policy.ts";
import type { ExpectedFinding, EvalCase } from "./fixtures.ts";
import { citesChangedLine, hasIssueEvidence, matchesExpected, type CaseScore } from "./scorer.ts";
import { cohenKappa } from "./stats.ts";
import { canonicalJson, sha256Hex } from "./tasks.ts";
import { parsePatchHunks } from "../src/runtime/diff-context.ts";

/**
 * Typed rubric-judge interface. The POC ships a deterministic heuristic judge
 * and a model-backed judge wired to a caller-supplied `JudgeModelFn` (tests use
 * a mock; live runs are deferred). Every verdict is validated against the rubric
 * before it can influence a score.
 */

export type JudgeCriterionId = "location" | "issue" | "severity" | "actionability" | "evidence";

export type JudgeCriterion = {
  id: JudgeCriterionId;
  description: string;
  weight: number;
  minScore: number;
};

export type JudgeRubric = {
  id: string;
  version: number;
  scale: readonly [0, 1, 2, 3, 4];
  criteria: readonly JudgeCriterion[];
  matchThreshold: number;
};

export const DEFAULT_JUDGE_RUBRIC: JudgeRubric = {
  id: "strivon-finding-rubric",
  version: 1,
  scale: [0, 1, 2, 3, 4],
  criteria: [
    {
      id: "location",
      description: "Finding is on the expected file and inside the expected line range (small slack allowed).",
      weight: 0.3,
      minScore: 2,
    },
    {
      id: "issue",
      description: "Finding identifies the same defect class as the expected finding.",
      weight: 0.3,
      minScore: 2,
    },
    {
      id: "severity",
      description: "Reported severity meets or exceeds the expected minimum.",
      weight: 0.2,
      minScore: 2,
    },
    {
      id: "actionability",
      description: "Body explains impact and a concrete remediation.",
      weight: 0.1,
      minScore: 2,
    },
    {
      id: "evidence",
      description: "Body cites the changed code, a path, or a concrete trigger.",
      weight: 0.1,
      minScore: 1,
    },
  ],
  matchThreshold: 0.7,
};

export type JudgeInput = {
  taskId: string;
  findingIndex: number;
  expectedIndex: number;
  expected: ExpectedFinding;
  finding: Finding;
  patch: string;
};

export type JudgeVerdict = {
  findingIndex: number;
  expectedIndex: number | null;
  scores: Record<JudgeCriterionId, number>;
  total: number;
  decision: "match" | "no_match" | "uncertain";
  confidence: "low" | "medium" | "high";
  rationale: string;
};

export type JudgeFn = (input: JudgeInput) => Promise<JudgeVerdict>;

export type PairwiseJudgeFn = (input: {
  left: JudgeInput;
  right: JudgeInput;
  rubric: JudgeRubric;
}) => Promise<{ winner: "left" | "right" | "tie"; rationale: string }>;

export class JudgeFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JudgeFormatError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readField(raw: Record<string, unknown>, ...names: string[]): unknown {
  for (const name of names) {
    if (raw[name] !== undefined) return raw[name];
  }
  return undefined;
}

function readIndex(raw: Record<string, unknown>, ...names: string[]): number {
  const value = readField(raw, ...names);
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new JudgeFormatError(`${names[0]} must be a non-negative integer`);
  }
  return value;
}

function weightedTotal(
  scores: Record<JudgeCriterionId, number>,
  rubric: JudgeRubric,
): number {
  const total = rubric.criteria.reduce(
    (sum, criterion) => sum + (scores[criterion.id] / 4) * criterion.weight,
    0,
  );
  return Number(total.toFixed(3));
}

/**
 * Validates a raw judge verdict (snake_case or camelCase keys) and recomputes
 * the weighted total from the rubric. Unknown criteria, out-of-scale scores and
 * inconsistent decisions are errors, never silent passes.
 */
export function normalizeJudgeVerdict(
  raw: unknown,
  rubric: JudgeRubric = DEFAULT_JUDGE_RUBRIC,
): JudgeVerdict {
  if (!isRecord(raw)) throw new JudgeFormatError("judge verdict must be a JSON object");
  const findingIndex = readIndex(raw, "finding_index", "findingIndex");
  const expectedRaw = readField(raw, "expected_index", "expectedIndex");
  let expectedIndex: number | null = null;
  if (expectedRaw !== null && expectedRaw !== undefined) {
    if (typeof expectedRaw !== "number" || !Number.isInteger(expectedRaw) || expectedRaw < 0) {
      throw new JudgeFormatError("expected_index must be null or a non-negative integer");
    }
    expectedIndex = expectedRaw;
  }
  const scoresRaw = readField(raw, "scores");
  if (!isRecord(scoresRaw)) throw new JudgeFormatError("scores must be an object");
  const known = new Set(rubric.criteria.map((criterion) => criterion.id));
  for (const key of Object.keys(scoresRaw)) {
    if (!known.has(key as JudgeCriterionId)) throw new JudgeFormatError(`unknown criterion "${key}"`);
  }
  const scores = {} as Record<JudgeCriterionId, number>;
  for (const criterion of rubric.criteria) {
    const value = scoresRaw[criterion.id];
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 4) {
      throw new JudgeFormatError(`criterion "${criterion.id}" must be an integer in [0, 4]`);
    }
    scores[criterion.id] = value;
  }
  const decision = readField(raw, "decision");
  if (decision !== "match" && decision !== "no_match" && decision !== "uncertain") {
    throw new JudgeFormatError('decision must be "match", "no_match" or "uncertain"');
  }
  if (decision === "match") {
    for (const criterion of rubric.criteria) {
      if (scores[criterion.id] < criterion.minScore) {
        throw new JudgeFormatError(
          `match verdict violates minScore for "${criterion.id}" (${scores[criterion.id]} < ${criterion.minScore})`,
        );
      }
    }
  }
  if (decision === "match" && expectedIndex === null) {
    throw new JudgeFormatError("a match verdict must name expected_index");
  }
  const confidence = readField(raw, "confidence");
  if (confidence !== "low" && confidence !== "medium" && confidence !== "high") {
    throw new JudgeFormatError('confidence must be "low", "medium" or "high"');
  }
  const rationale = readField(raw, "rationale");
  if (typeof rationale !== "string") throw new JudgeFormatError("rationale must be a string");
  return {
    findingIndex,
    expectedIndex,
    scores,
    total: weightedTotal(scores, rubric),
    decision,
    confidence,
    rationale,
  };
}

function significantWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, " ")
      .split(/\s+/)
      .filter((word) => word.length >= 4),
  );
}

function overlapRatio(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared++;
  return shared / Math.min(a.size, b.size);
}

/** Deterministic offline judge used by default and by every mocked path. */
export function createHeuristicJudge(rubric: JudgeRubric = DEFAULT_JUDGE_RUBRIC): JudgeFn {
  return async (input) => {
    const { finding, expected, patch } = input;
    const [minLine, maxLine] = expected.lineRange;
    const inRange = finding.line >= minLine && finding.line <= maxLine;
    const nearRange = finding.line >= minLine - 12 && finding.line <= maxLine + 12;
    const patchLines = parsePatchHunks(patch);
    const changedLine = patchLines.changedLines.includes(finding.line) || patchLines.hunkRightLines.includes(finding.line);
    const location = finding.path !== expected.path ? 0 : !changedLine ? 1 : inRange ? 4 : nearRange ? 3 : 1;

    const body = `${finding.title ?? ""} ${finding.body}`.toLowerCase();
    const denied = !hasIssueEvidence(finding, expected);
    const keywordHit = !denied && expected.keywords.some((keyword) => body.includes(keyword.toLowerCase()));
    const overlap = overlapRatio(
      significantWords(expected.keywords.join(" ")),
      significantWords(body),
    );
    const issue = denied ? 0 : keywordHit ? 4 : overlap >= 0.34 ? 3 : overlap > 0 ? 1 : 0;
    const severity = severityAtLeast(finding.severity, expected.minSeverity) ? 4 : 1;
    const actionability = finding.body.trim().length >= 30 ? 3 : 1;
    const citedPath = body.includes(expected.path.toLowerCase());
    const citedIdentifier = (finding.body.match(/`([^`\n]{3,80})`/g) ?? []).some((raw) =>
      patch.includes(raw.slice(1, -1)),
    );
    const evidence = citedPath ? 4 : citedIdentifier ? 3 : 1;

    const scores: Record<JudgeCriterionId, number> = {
      location,
      issue,
      severity,
      actionability,
      evidence,
    };
    const total = weightedTotal(scores, rubric);
    const meetsMinimum = rubric.criteria.every(
      (criterion) => scores[criterion.id] >= criterion.minScore,
    );
    const decision: JudgeVerdict["decision"] =
      meetsMinimum && total >= rubric.matchThreshold && issue >= 2 && location >= 2 && changedLine
        ? "match"
        : total >= 0.45
          ? "uncertain"
          : "no_match";
    return {
      findingIndex: input.findingIndex,
      expectedIndex: decision === "match" ? input.expectedIndex : null,
      scores,
      total,
      decision,
      confidence: total >= 0.85 ? "high" : total >= 0.6 ? "medium" : "low",
      rationale: `location=${location} issue=${issue} severity=${severity} total=${total}`,
    };
  };
}

/** Minimal model seam: the live adapter will call the generation gateway later. */
export type JudgeModelFn = (request: { system: string; user: string }) => Promise<string>;

export function buildJudgeSystemPrompt(rubric: JudgeRubric = DEFAULT_JUDGE_RUBRIC): string {
  const criteria = rubric.criteria
    .map((criterion) => `- ${criterion.id} (weight ${criterion.weight}): ${criterion.description}`)
    .join("\n");
  return [
    "You are a strict evaluation judge for a pull-request review agent.",
    "Grade one candidate finding against one expected finding.",
    "Return ONLY a JSON object with keys: finding_index, expected_index (or null), scores,",
    "decision (match|no_match|uncertain), confidence (low|medium|high), rationale.",
    `Each score is an integer 0-4. Match when the weighted total is at least ${rubric.matchThreshold}.`,
    "Rubric:",
    criteria,
  ].join("\n");
}

export function buildJudgeUserPrompt(input: JudgeInput): string {
  return JSON.stringify(
    {
      task_id: input.taskId,
      finding_index: input.findingIndex,
      expected_index: input.expectedIndex,
      expected: input.expected,
      finding: input.finding,
      patch: input.patch,
    },
    null,
    2,
  );
}

function parseJsonObject(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) throw new JudgeFormatError("no JSON object in judge response");
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new JudgeFormatError("judge response is not valid JSON");
  }
}

/**
 * Model-backed judge. `model` is any function returning raw text; tests inject a
 * canned response. Invalid verdicts are retried, then surfaced as an error.
 */
export function createLlmJudge(
  model: JudgeModelFn,
  opts: { rubric?: JudgeRubric; maxAttempts?: number } = {},
): JudgeFn {
  const rubric = opts.rubric ?? DEFAULT_JUDGE_RUBRIC;
  const maxAttempts = opts.maxAttempts ?? 2;
  return async (input) => {
    const system = buildJudgeSystemPrompt(rubric);
    const user = buildJudgeUserPrompt(input);
    let lastError: unknown = null;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const text = await model({ system, user });
      try {
        return normalizeJudgeVerdict(parseJsonObject(text), rubric);
      } catch (error) {
        lastError = error;
      }
    }
    throw new JudgeFormatError(
      `judge returned an invalid verdict after ${maxAttempts} attempt(s): ${
        lastError instanceof Error ? lastError.message : String(lastError)
      }`,
    );
  };
}

export type JudgeCache = {
  key(input: JudgeInput): string;
  get(key: string): JudgeVerdict | undefined;
  set(key: string, verdict: JudgeVerdict): void;
};

export function createMemoryJudgeCache(rubricId = DEFAULT_JUDGE_RUBRIC.id): JudgeCache {
  const store = new Map<string, JudgeVerdict>();
  return {
    key(input) {
      return sha256Hex(canonicalJson({ rubricId, input }));
    },
    get(key) {
      return store.get(key);
    },
    set(key, verdict) {
      store.set(key, verdict);
    },
  };
}

export function createCachedJudge(inner: JudgeFn, cache: JudgeCache = createMemoryJudgeCache()): JudgeFn {
  return async (input) => {
    const key = cache.key(input);
    const hit = cache.get(key);
    if (hit) return hit;
    const verdict = await inner(input);
    cache.set(key, verdict);
    return verdict;
  };
}

/**
 * Judge-assisted case scoring: deterministic matching stays authoritative; the
 * judge only grades leftover findings. Every expected finding is tried and the
 * highest-scoring verdict wins.
 */
export async function judgeCase(
  evalCase: EvalCase,
  findings: readonly Finding[],
  judge: JudgeFn,
): Promise<{ verdicts: JudgeVerdict[]; score: CaseScore }> {
  const matched = new Set<number>();
  const unmatched: number[] = [];
  findings.forEach((finding, index) => {
    const idx = evalCase.expectedFindings.findIndex(
      (expected, expectedIndex) => !matched.has(expectedIndex) && citesChangedLine(evalCase, finding) && matchesExpected(finding, expected),
    );
    if (idx !== -1) matched.add(idx);
    else unmatched.push(index);
  });

  const verdicts: JudgeVerdict[] = [];
  let semanticMatches = 0;
  let falsePositives = 0;
  for (const findingIndex of unmatched) {
    const finding = findings[findingIndex]!;
    const patch = evalCase.snapshot.files.find((file) => file.path === finding.path)?.patch ?? "";
    let best: JudgeVerdict | null = null;
    for (let expectedIndex = 0; expectedIndex < evalCase.expectedFindings.length; expectedIndex++) {
      if (matched.has(expectedIndex)) continue;
      const verdict = await judge({
        taskId: evalCase.id,
        findingIndex,
        expectedIndex,
        expected: evalCase.expectedFindings[expectedIndex]!,
        finding,
        patch,
      });
      verdicts.push(verdict);
      const expected = evalCase.expectedFindings[expectedIndex]!;
      if (verdict.findingIndex !== findingIndex ||
          (verdict.expectedIndex !== null && verdict.expectedIndex !== expectedIndex)) {
        throw new JudgeFormatError("judge returned indices for a different finding pair");
      }
      if (verdict.decision === "match" && citesChangedLine(evalCase, finding) &&
          finding.path === expected.path && severityAtLeast(finding.severity, expected.minSeverity) &&
          hasIssueEvidence(finding, expected) && (!best || verdict.total > best.total)) best = verdict;
    }
    if (best && best.decision === "match" && best.expectedIndex !== null && !matched.has(best.expectedIndex)) {
      matched.add(best.expectedIndex);
      semanticMatches++;
    } else {
      falsePositives++;
    }
  }

  const truePositives = matched.size;
  const falseNegatives = evalCase.expectedFindings.length - truePositives;
  return {
    verdicts,
    score: {
      id: evalCase.id,
      category: evalCase.category,
      truePositives,
      falsePositives,
      falseNegatives,
      passed: falseNegatives === 0 && falsePositives <= evalCase.maxAllowedFalsePositives,
      semanticMatches,
    },
  };
}

/** Deterministic pairwise judge derived from the pointwise rubric. */
export function createHeuristicPairwiseJudge(
  rubric: JudgeRubric = DEFAULT_JUDGE_RUBRIC,
): PairwiseJudgeFn {
  const pointwise = createHeuristicJudge(rubric);
  return async ({ left, right }) => {
    const a = await pointwise(left);
    const b = await pointwise(right);
    return {
      winner: a.total === b.total ? "tie" : a.total > b.total ? "left" : "right",
      rationale: `totals ${a.total} vs ${b.total}`,
    };
  };
}

/**
 * Runs a pair in both orders. A position-biased judge flips the winner when the
 * sides are swapped, which is exactly what this detects.
 */
export async function evaluatePairwiseConsistency(
  judge: PairwiseJudgeFn,
  pair: { left: JudgeInput; right: JudgeInput },
  rubric: JudgeRubric = DEFAULT_JUDGE_RUBRIC,
): Promise<{ first: "left" | "right" | "tie"; swapped: "left" | "right" | "tie"; consistent: boolean }> {
  const forward = await judge({ left: pair.left, right: pair.right, rubric });
  const backward = await judge({ left: pair.right, right: pair.left, rubric });
  const swapped: "left" | "right" | "tie" =
    backward.winner === "left" ? "right" : backward.winner === "right" ? "left" : "tie";
  return { first: forward.winner, swapped, consistent: forward.winner === swapped };
}

export async function measurePositionBias(
  judge: PairwiseJudgeFn,
  pairs: readonly { left: JudgeInput; right: JudgeInput }[],
  rubric: JudgeRubric = DEFAULT_JUDGE_RUBRIC,
): Promise<{ pairs: number; consistent: number; flipped: number }> {
  let consistent = 0;
  for (const pair of pairs) {
    if ((await evaluatePairwiseConsistency(judge, pair, rubric)).consistent) consistent++;
  }
  return { pairs: pairs.length, consistent, flipped: pairs.length - consistent };
}

export type CalibrationExample = {
  input: JudgeInput;
  gold: "match" | "no_match";
  rationale?: string;
};

export type CalibrationReport = {
  examples: number;
  agreement: number;
  cohenKappa: number;
  perCriterionMae: Record<JudgeCriterionId, number>;
  confusion: { tp: number; fp: number; tn: number; fn: number };
};

/** Grades the judge against hand labels; `uncertain` counts as a non-match prediction. */
export async function calibrateJudge(
  judge: JudgeFn,
  examples: readonly CalibrationExample[],
): Promise<CalibrationReport> {
  if (examples.length === 0) throw new Error("calibrateJudge requires at least one example");
  const golds: string[] = [];
  const predictions: string[] = [];
  const confusion = { tp: 0, fp: 0, tn: 0, fn: 0 };
  const errorSums = new Map<JudgeCriterionId, { sum: number; count: number }>();
  for (const example of examples) {
    const verdict = await judge(example.input);
    const predicted = verdict.decision === "match" ? "match" : "no_match";
    golds.push(example.gold);
    predictions.push(predicted);
    if (example.gold === "match" && predicted === "match") confusion.tp++;
    else if (example.gold === "match") confusion.fn++;
    else if (predicted === "match") confusion.fp++;
    else confusion.tn++;
    for (const [criterion, score] of Object.entries(verdict.scores) as [
      JudgeCriterionId,
      number,
    ][]) {
      const entry = errorSums.get(criterion) ?? { sum: 0, count: 0 };
      entry.sum += Math.abs(score / 4 - (example.gold === "match" ? 1 : 0));
      entry.count++;
      errorSums.set(criterion, entry);
    }
  }
  const perCriterionMae = {} as Record<JudgeCriterionId, number>;
  for (const [criterion, entry] of errorSums) {
    perCriterionMae[criterion] = Number((entry.sum / entry.count).toFixed(3));
  }
  return {
    examples: examples.length,
    agreement: Number(((confusion.tp + confusion.tn) / examples.length).toFixed(3)),
    cohenKappa: Number(cohenKappa(golds, predictions).toFixed(3)),
    perCriterionMae,
    confusion,
  };
}
