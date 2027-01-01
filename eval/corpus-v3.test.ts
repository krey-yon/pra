import { expect, test } from "vitest";
import { EVAL_CASES, buildMockTools } from "./fixtures.ts";
import { EVAL_CORPUS_V3, EXTENDED_EVAL_CASES } from "./corpus-v3.ts";
import { citesChangedLine, isContradictoryDenial, scoreCase, summarizeEval } from "./scorer.ts";
import { filterFindings, verifyCitationsDeterministically } from "../src/runtime/verifier.ts";
import { buildRiskProfile } from "../src/runtime/risk-profile.ts";

test("corpus v3 exports 12 new cases and 32 combined unique cases", () => {
  expect(EVAL_CORPUS_V3).toHaveLength(12);
  expect(EXTENDED_EVAL_CASES).toHaveLength(32);

  const baseIds = new Set(EVAL_CASES.map((c) => c.id));
  const v3Ids = new Set(EVAL_CORPUS_V3.map((c) => c.id));
  expect(v3Ids.size).toBe(12);
  for (const id of v3Ids) {
    expect(baseIds.has(id), `duplicate id across EVAL_CASES and EVAL_CORPUS_V3: ${id}`).toBe(false);
  }
  expect(new Set(EXTENDED_EVAL_CASES.map((c) => c.id)).size).toBe(32);
});

test("corpus v3 offline oracle achieves 100% precision, 100% recall, and 0% false positive rate", () => {
  const scores = EVAL_CORPUS_V3.map((evalCase) => {
    const risk = buildRiskProfile(evalCase.snapshot.files);
    expect(risk.summary.length).toBeGreaterThan(0);

    for (const candidate of evalCase.offlineCandidates) {
      expect(citesChangedLine(evalCase, candidate), `${evalCase.id}: citesChangedLine`).toBe(true);
      expect(isContradictoryDenial(candidate.body), `${evalCase.id}: denial body`).toBe(false);
      expect(isContradictoryDenial(candidate.title ?? ""), `${evalCase.id}: denial title`).toBe(false);
    }

    const filtered = filterFindings(evalCase.offlineCandidates, evalCase.snapshot);
    const toolEvidence = Object.keys(evalCase.repoFiles ?? {});
    const verified = verifyCitationsDeterministically(filtered.findings, evalCase.snapshot, toolEvidence);
    expect(verified.droppedCount, `${evalCase.id}: unexpected dropped citation`).toBe(0);
    return scoreCase(evalCase, verified.findings);
  });

  const summary = summarizeEval(scores);
  expect(summary.casesTotal).toBe(12);
  expect(summary.casesPassed).toBe(12);
  expect(summary.precision).toBe(1);
  expect(summary.recall).toBe(1);
  expect(summary.falsePositiveRate).toBe(0);

  const extendedSummary = summarizeEval(
    EXTENDED_EVAL_CASES.map((evalCase) => scoreCase(evalCase, evalCase.offlineCandidates)),
  );
  expect(extendedSummary.casesTotal).toBe(32);
  expect(extendedSummary.casesPassed).toBe(32);
  expect(extendedSummary.precision).toBe(1);
  expect(extendedSummary.recall).toBe(1);
  expect(extendedSummary.falsePositiveRate).toBe(0);
});

test("corpus v3 empty output fails bug cases and passes clean false-positive traps", () => {
  const bugs = EVAL_CORPUS_V3.filter((c) => c.category !== "clean_pr");
  const cleans = EVAL_CORPUS_V3.filter((c) => c.category === "clean_pr");
  expect(bugs).toHaveLength(9);
  expect(cleans).toHaveLength(3);

  for (const evalCase of bugs) {
    expect(evalCase.expectedFindings.length).toBeGreaterThan(0);
    expect(scoreCase(evalCase, []).passed, `${evalCase.id}: empty output should fail`).toBe(false);
  }
  for (const evalCase of cleans) {
    expect(evalCase.expectedFindings).toEqual([]);
    expect(evalCase.maxAllowedFalsePositives).toBe(0);
    expect(evalCase.offlineCandidates).toEqual([]);
    expect(scoreCase(evalCase, []).passed, `${evalCase.id}: empty output should pass`).toBe(true);
  }
});

test("cross-file cases expose caller/router files through buildMockTools", async () => {
  const expectedCallers: Record<string, string> = {
    "xfile-signature-arity-break": "src/api/login.ts",
    "xfile-return-nullability-break": "src/webhooks/verify-handler.ts",
    "xfile-auth-middleware-order": "src/server/router.ts",
  };

  const xfileCases = EVAL_CORPUS_V3.filter((c) => c.id.startsWith("xfile-"));
  expect(xfileCases).toHaveLength(3);

  for (const evalCase of xfileCases) {
    expect(evalCase.repoFiles, `${evalCase.id}: repoFiles required`).toBeDefined();
    const callerPath = expectedCallers[evalCase.id];
    expect(callerPath, `${evalCase.id}: expected caller path`).toBeDefined();

    const tools = buildMockTools(evalCase.repoFiles!);
    const readResult = await tools.readFile(callerPath!, "head");
    expect(readResult.ok, `${evalCase.id}: readFile(${callerPath})`).toBe(true);
    if (readResult.ok) {
      expect(readResult.rows.length).toBeGreaterThan(0);
    }

    const patchFile = evalCase.snapshot.files[0]!;
    const patchedResult = await tools.readFile(patchFile.path, "head");
    expect(patchedResult.ok, `${evalCase.id}: readFile(${patchFile.path})`).toBe(true);
  }
});
