import { expect, test } from "vitest";
import { EVAL_CASES } from "./fixtures.ts";
import {
  calibrateJudge,
  createCachedJudge,
  createHeuristicJudge,
  createHeuristicPairwiseJudge,
  createLlmJudge,
  createMemoryJudgeCache,
  DEFAULT_JUDGE_RUBRIC,
  evaluatePairwiseConsistency,
  JudgeFormatError,
  judgeCase,
  normalizeJudgeVerdict,
  type JudgeInput,
  type JudgeVerdict,
} from "./judge.ts";

function caseById(id: string) {
  return EVAL_CASES.find((evalCase) => evalCase.id === id)!;
}

function inputFor(
  id: string,
  finding: { path: string; line: number; severity: "low" | "medium" | "high"; body: string },
  expectedIndex = 0,
): JudgeInput {
  const evalCase = caseById(id);
  return {
    taskId: id,
    findingIndex: 0,
    expectedIndex,
    expected: evalCase.expectedFindings[expectedIndex]!,
    finding,
    patch: evalCase.snapshot.files.find((file) => file.path === finding.path)?.patch ?? "",
  };
}

const validRaw = {
  finding_index: 0,
  expected_index: 0,
  scores: { location: 4, issue: 4, severity: 4, actionability: 4, evidence: 4 },
  decision: "match",
  confidence: "high",
  rationale: "same defect",
};

test("normalizeJudgeVerdict validates the schema and recomputes the weighted total", () => {
  const verdict = normalizeJudgeVerdict(validRaw);
  expect(verdict.total).toBe(1);
  expect(verdict.expectedIndex).toBe(0);
  expect(() => normalizeJudgeVerdict({ ...validRaw, scores: { ...validRaw.scores, bogus: 4 } })).toThrow(
    JudgeFormatError,
  );
  expect(() =>
    normalizeJudgeVerdict({ ...validRaw, scores: { ...validRaw.scores, issue: 9 } }),
  ).toThrow(JudgeFormatError);
  expect(() => normalizeJudgeVerdict({ ...validRaw, expected_index: null })).toThrow(JudgeFormatError);
  expect(() => normalizeJudgeVerdict({ ...validRaw, decision: "pass" })).toThrow(JudgeFormatError);
  expect(() => normalizeJudgeVerdict("nope")).toThrow(JudgeFormatError);
});

test("normalizeJudgeVerdict rejects a match that violates a criterion minScore", () => {
  // issue has minScore 2 in the default rubric.
  const raw = { ...validRaw, scores: { ...validRaw.scores, issue: 1 } };
  expect(() => normalizeJudgeVerdict(raw)).toThrow(/minScore/);
  // The same low score is allowed when the verdict does not claim a match.
  expect(normalizeJudgeVerdict({ ...raw, decision: "uncertain", expected_index: null }).decision).toBe(
    "uncertain",
  );
});

test("heuristic judge accepts the curated candidate and rejects an unrelated finding", async () => {
  const judge = createHeuristicJudge();
  const evalCase = caseById("sec-tenant-idor");
  const good = await judge(inputFor("sec-tenant-idor", evalCase.offlineCandidates[0]!));
  expect(good.decision).toBe("match");
  expect(good.total).toBeGreaterThanOrEqual(DEFAULT_JUDGE_RUBRIC.matchThreshold);
  const bad = await judge(
    inputFor("sec-tenant-idor", {
      path: "src/other.ts",
      line: 500,
      severity: "low",
      body: "Rename this local variable for clarity.",
    }),
  );
  expect(bad.decision).not.toBe("match");
});

test("LLM judge parses a mocked response and the cache prevents a second model call", async () => {
  let calls = 0;
  const model = async () => {
    calls++;
    return `prefix ${JSON.stringify(validRaw)} suffix`;
  };
  const cached = createCachedJudge(createLlmJudge(model), createMemoryJudgeCache());
  const input = inputFor("sec-tenant-idor", caseById("sec-tenant-idor").offlineCandidates[0]!);
  const first = await cached(input);
  const second = await cached(input);
  expect(first).toEqual(second);
  expect(calls).toBe(1);
});

test("LLM judge retries malformed output and fails loudly after the attempt cap", async () => {
  let calls = 0;
  const flaky = async () => {
    calls++;
    return calls === 1 ? "not json" : JSON.stringify(validRaw);
  };
  const input = inputFor("sec-tenant-idor", caseById("sec-tenant-idor").offlineCandidates[0]!);
  await expect(createLlmJudge(flaky, { maxAttempts: 2 })(input)).resolves.toMatchObject({
    decision: "match",
  });
  const broken = createLlmJudge(async () => "still not json", { maxAttempts: 2 });
  await expect(broken(input)).rejects.toThrow(JudgeFormatError);
});

test("judgeCase lets the rubric recover a near-miss the strict scorer rejects", async () => {
  const original = caseById("sec-tenant-idor");
  const evalCase = { ...original, snapshot: { ...original.snapshot, files: original.snapshot.files.map((f) => ({ ...f, hunkRightLines: [...(f.hunkRightLines ?? []), 20] })) } };
  const nearMiss = {
    path: "src/api/invoices.ts",
    line: 13,
    severity: "high" as const,
    title: "Tenant authorization bypass",
    body: "The query dropped its ownership predicate, enabling cross-account invoice reads.",
  };
  const { score, verdicts } = await judgeCase(evalCase, [nearMiss], createHeuristicJudge());
  expect(verdicts.length).toBeGreaterThan(0);
  expect(score).toMatchObject({
    truePositives: 1,
    falsePositives: 0,
    falseNegatives: 0,
    passed: true,
    semanticMatches: 1,
  });
});

test("heuristic semantic rescue requires changed-line evidence and rejects contradictory denials", async () => {
  const evalCase = caseById("sec-tenant-idor");
  const denial = { path: "src/api/invoices.ts", line: 13, severity: "high" as const, body: "Tenant authorization is correct. There is no IDOR here." };
  const noRescue = await judgeCase(evalCase, [denial], createHeuristicJudge());
  expect(noRescue.score).toMatchObject({ truePositives: 0, falsePositives: 1, passed: false });
  const unchanged = { path: "src/api/invoices.ts", line: 1, severity: "high" as const, body: "Tenant isolation is gone: the invoice query dropped its org_id filter, enabling cross-tenant reads." };
  const noChangedLineRescue = await judgeCase(evalCase, [unchanged], createHeuristicJudge());
  expect(noChangedLineRescue.score).toMatchObject({ truePositives: 0, falsePositives: 1, passed: false });
});

test("pairwise consistency detects a position-biased judge", async () => {
  const left = inputFor("sec-tenant-idor", caseById("sec-tenant-idor").offlineCandidates[0]!);
  const right = inputFor("sec-tenant-idor", {
    path: "src/api/invoices.ts",
    line: 13,
    severity: "low",
    body: "Add logging here.",
  });
  const fair = await evaluatePairwiseConsistency(createHeuristicPairwiseJudge(), { left, right });
  expect(fair.consistent).toBe(true);
  const biased = await evaluatePairwiseConsistency(
    async () => ({ winner: "left", rationale: "always left" }),
    { left, right },
  );
  expect(biased.consistent).toBe(false);
});

test("calibration reports agreement, confusion and per-criterion error", async () => {
  const good = {
    input: inputFor("sec-tenant-idor", caseById("sec-tenant-idor").offlineCandidates[0]!),
    gold: "match" as const,
  };
  const bad = {
    input: inputFor("sec-tenant-idor", {
      path: "src/other.ts",
      line: 1,
      severity: "low" as const,
      body: "Unrelated nit.",
    }),
    gold: "no_match" as const,
  };
  const report = await calibrateJudge(createHeuristicJudge(), [good, bad]);
  expect(report.examples).toBe(2);
  expect(report.agreement).toBe(1);
  expect(report.cohenKappa).toBe(1);
  expect(report.confusion).toEqual({ tp: 1, fp: 0, tn: 1, fn: 0 });
  expect(Object.keys(report.perCriterionMae).sort()).toEqual(
    ["actionability", "evidence", "issue", "location", "severity"],
  );

  const flipped: JudgeVerdict = {
    ...(await createHeuristicJudge()(bad.input)),
    decision: "match",
    expectedIndex: 0,
  };
  const stubbed = await calibrateJudge(async () => flipped, [good, bad]);
  expect(stubbed.agreement).toBe(0.5);
  expect(stubbed.confusion).toEqual({ tp: 1, fp: 1, tn: 0, fn: 0 });
});

test("both scoring paths require impact evidence and a valid anchor", async () => {
  const task = caseById("sec-tenant-idor");
  const oracle = task.offlineCandidates[0]!;
  for (const finding of [
    { ...oracle, line: 11 },
    { ...oracle, body: "Tenant authorization is discussed here." },
    { ...oracle, body: "Cross-tenant IDOR is impossible with this query." },
    { ...oracle, title: "No IDOR" },
  ]) {
    expect((await judgeCase(task, [finding], createHeuristicJudge())).score.passed).toBe(false);
  }
  const positive = { ...oracle, body: "No org_id filter remains, allowing cross-tenant IDOR." };
  expect((await judgeCase(task, [positive], createHeuristicJudge())).score.passed).toBe(true);
});
