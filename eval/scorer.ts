import type { Finding } from "../src/execution/contracts.ts";
import { severityAtLeast } from "../src/runtime/repo-policy.ts";
import type { EvalCase, ExpectedFinding } from "./fixtures.ts";

export type CaseScore = {
  id: string;
  category: EvalCase["category"];
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  passed: boolean;
  semanticMatches?: number;
};

export type EvalSummary = {
  casesTotal: number;
  casesPassed: number;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  precision: number;
  recall: number;
  falsePositiveRate: number;
  results: CaseScore[];
};

export function matchesExpected(finding: Finding, expected: ExpectedFinding): boolean {
  if (finding.path !== expected.path) return false;
  const [minLine, maxLine] = expected.lineRange;
  if (finding.line < minLine - 2 || finding.line > maxLine + 2) return false;
  if (!severityAtLeast(finding.severity, expected.minSeverity)) return false;
  const lower = finding.body.toLowerCase();
  return expected.keywords.some((kw) => lower.includes(kw.toLowerCase()));
}

export function scoreCase(evalCase: EvalCase, actual: readonly Finding[]): CaseScore {
  const matchedExpected = new Set<number>();
  let falsePositives = 0;

  for (const finding of actual) {
    const idx = evalCase.expectedFindings.findIndex(
      (exp, i) => !matchedExpected.has(i) && matchesExpected(finding, exp),
    );
    if (idx !== -1) {
      matchedExpected.add(idx);
    } else {
      falsePositives++;
    }
  }

  const truePositives = matchedExpected.size;
  const falseNegatives = evalCase.expectedFindings.length - truePositives;
  const passed = falseNegatives === 0 && falsePositives <= evalCase.maxAllowedFalsePositives;

  return {
    id: evalCase.id,
    category: evalCase.category,
    truePositives,
    falsePositives,
    falseNegatives,
    passed,
  };
}

export function summarizeEval(scores: readonly CaseScore[]): EvalSummary {
  const truePositives = scores.reduce((sum, s) => sum + s.truePositives, 0);
  const falsePositives = scores.reduce((sum, s) => sum + s.falsePositives, 0);
  const falseNegatives = scores.reduce((sum, s) => sum + s.falseNegatives, 0);
  const cleanCases = scores.filter((s) => s.category === "clean_pr");
  const cleanWithFp = cleanCases.filter((s) => s.falsePositives > 0).length;

  const precision =
    truePositives + falsePositives > 0
      ? Number((truePositives / (truePositives + falsePositives)).toFixed(3))
      : 1;
  const recall =
    truePositives + falseNegatives > 0
      ? Number((truePositives / (truePositives + falseNegatives)).toFixed(3))
      : 1;
  const falsePositiveRate =
    cleanCases.length > 0 ? Number((cleanWithFp / cleanCases.length).toFixed(3)) : 0;

  return {
    casesTotal: scores.length,
    casesPassed: scores.filter((s) => s.passed).length,
    truePositives,
    falsePositives,
    falseNegatives,
    precision,
    recall,
    falsePositiveRate,
    results: [...scores],
  };
}

export type RubricGrade = {
  findingIndex: number;
  expectedIndex: number | null;
  rubric: {
    locationMatch: boolean;
    issueMatch: boolean;
    severityMatch: boolean;
    actionable: boolean;
  };
  score: number;
  confidence: "high" | "medium" | "low";
  rationale: string;
};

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

/**
 * Structured rubric grading used by the optional --judge mode. Scores how well a
 * candidate finding satisfies each expected finding's location, issue, severity, and
 * actionability criteria instead of relying only on strict line/keyword matching.
 */
export function gradeWithRubric(evalCase: EvalCase, actual: readonly Finding[]): RubricGrade[] {
  const grades: RubricGrade[] = [];
  for (let findingIndex = 0; findingIndex < actual.length; findingIndex++) {
    const finding = actual[findingIndex]!;
    const bodyWords = significantWords(`${finding.title ?? ""} ${finding.body}`);
    let best: RubricGrade | null = null;
    for (let expectedIndex = 0; expectedIndex < evalCase.expectedFindings.length; expectedIndex++) {
      const expected = evalCase.expectedFindings[expectedIndex]!;
      const [minLine, maxLine] = expected.lineRange;
      const locationMatch =
        finding.path === expected.path &&
        finding.line >= Math.max(1, minLine - 12) &&
        finding.line <= maxLine + 12;
      const keywordMatch = expected.keywords.some((keyword) =>
        finding.body.toLowerCase().includes(keyword.toLowerCase()),
      );
      const issueMatch =
        keywordMatch ||
        overlapRatio(significantWords(expected.keywords.join(" ")), bodyWords) >= 0.34;
      const severityMatch = severityAtLeast(finding.severity, expected.minSeverity);
      const actionable = finding.body.trim().length >= 30;
      const score = Number(
        (
          (locationMatch ? 0.4 : 0) +
          (issueMatch ? 0.3 : 0) +
          (severityMatch ? 0.2 : 0) +
          (actionable ? 0.1 : 0)
        ).toFixed(3),
      );
      const expectedIndexValid = issueMatch && score >= 0.6 ? expectedIndex : null;
      const confidence: RubricGrade["confidence"] =
        score >= 0.85 ? "high" : score >= 0.7 ? "medium" : "low";
      const rationale = [
        locationMatch ? "location matches extended range" : "location outside range",
        issueMatch ? "issue keywords/tokens match" : "issue mismatch",
        severityMatch ? "severity meets threshold" : "severity below threshold",
        actionable ? "actionable body" : "body lacks actionable detail",
      ].join("; ");
      const candidate: RubricGrade = {
        findingIndex,
        expectedIndex: expectedIndexValid,
        rubric: { locationMatch, issueMatch, severityMatch, actionable },
        score,
        confidence,
        rationale,
      };
      if (!best || candidate.score > best.score) best = candidate;
    }
    grades.push(
      best ?? {
        findingIndex,
        expectedIndex: null,
        rubric: {
          locationMatch: false,
          issueMatch: false,
          severityMatch: false,
          actionable: false,
        },
        score: 0,
        confidence: "low",
        rationale: "no expected findings to grade against",
      },
    );
  }
  return grades;
}

/** Deterministic scorer combined with structured rubric semantic matching for --judge. */
export function scoreCaseWithRubric(evalCase: EvalCase, actual: readonly Finding[]): CaseScore {
  const matched = new Set<number>();
  const unmatchedFindings: number[] = [];
  actual.forEach((finding, index) => {
    const idx = evalCase.expectedFindings.findIndex(
      (expected, expectedIndex) =>
        !matched.has(expectedIndex) && matchesExpected(finding, expected),
    );
    if (idx !== -1) matched.add(idx);
    else unmatchedFindings.push(index);
  });
  const grades = gradeWithRubric(evalCase, actual);
  let semanticMatches = 0;
  let falsePositives = 0;
  for (const findingIndex of unmatchedFindings) {
    const grade = grades.find((entry) => entry.findingIndex === findingIndex);
    if (
      grade &&
      grade.expectedIndex !== null &&
      !matched.has(grade.expectedIndex) &&
      grade.confidence !== "low" &&
      grade.score >= 0.7 &&
      grade.rubric.issueMatch &&
      grade.rubric.severityMatch
    ) {
      matched.add(grade.expectedIndex);
      semanticMatches++;
    } else {
      falsePositives++;
    }
  }
  const truePositives = matched.size;
  const falseNegatives = evalCase.expectedFindings.length - truePositives;
  const passed = falseNegatives === 0 && falsePositives <= evalCase.maxAllowedFalsePositives;
  return {
    id: evalCase.id,
    category: evalCase.category,
    truePositives,
    falsePositives,
    falseNegatives,
    passed,
    semanticMatches,
  };
}
