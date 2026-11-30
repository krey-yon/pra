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

function matchesExpected(finding: Finding, expected: ExpectedFinding): boolean {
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
  const passed =
    falseNegatives === 0 && falsePositives <= evalCase.maxAllowedFalsePositives;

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
