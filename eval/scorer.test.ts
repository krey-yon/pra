import { expect, test } from "vitest";
import { EVAL_CASES } from "./fixtures.ts";
import { scoreCase, summarizeEval } from "./scorer.ts";
import { filterFindings, verifyCitationsDeterministically } from "../src/runtime/verifier.ts";
import { buildRiskProfile } from "../src/runtime/risk-profile.ts";

test("evaluation harness achieves 100% precision and recall across all 20 curated bug and clean cases", () => {
  expect(EVAL_CASES.length).toBeGreaterThanOrEqual(20);
  const scores = EVAL_CASES.map((evalCase) => {
    const risk = buildRiskProfile(evalCase.snapshot.files);
    expect(risk.summary.length).toBeGreaterThan(0);
    const filtered = filterFindings(evalCase.offlineCandidates, evalCase.snapshot);
    const verified = verifyCitationsDeterministically(filtered.findings, evalCase.snapshot);
    return scoreCase(evalCase, verified.findings);
  });

  const summary = summarizeEval(scores);
  expect(summary.casesPassed).toBe(EVAL_CASES.length);
  expect(summary.precision).toBe(1);
  expect(summary.recall).toBe(1);
  expect(summary.falsePositiveRate).toBe(0);
});

test("evaluation scorer penalizes missed bugs and clean-PR false positives", () => {
  const clean = EVAL_CASES.find((c) => c.category === "clean_pr")!;
  const noisyScore = scoreCase(clean, [
    { path: "src/auth/expiry.ts", line: 4, severity: "low", body: "Add a JSDoc comment" },
  ]);
  expect(noisyScore.passed).toBe(false);
  expect(noisyScore.falsePositives).toBe(1);

  const sec = EVAL_CASES.find((c) => c.id === "sec-tenant-idor")!;
  const missedScore = scoreCase(sec, []);
  expect(missedScore.passed).toBe(false);
  expect(missedScore.falseNegatives).toBe(1);
});
