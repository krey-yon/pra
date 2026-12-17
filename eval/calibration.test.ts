import { expect, test } from "vitest";
import { loadCalibrationExamples, parseCalibrationLabels } from "./calibration.ts";
import { EVAL_CASES } from "./fixtures.ts";
import { calibrateJudge, createHeuristicJudge } from "./judge.ts";

test("checked-in calibration labels are hand-written, valid and cover every label type", async () => {
  const examples = loadCalibrationExamples();
  expect(examples.length).toBeGreaterThanOrEqual(20);
  expect(new Set(examples.map((example) => example.input.taskId)).size).toBeGreaterThanOrEqual(10);
  expect(new Set(examples.map((example) => example.gold))).toEqual(new Set(["match", "no_match"]));
  for (const example of examples) {
    expect(example.input.expected.path.length).toBeGreaterThan(0);
    expect(example.rationale?.length ?? 0).toBeGreaterThan(10);
  }
  const report = await calibrateJudge(createHeuristicJudge(), examples);
  expect(report.agreement).toBeGreaterThanOrEqual(0.8);
  expect(report.cohenKappa).toBeGreaterThanOrEqual(0.5);
});

test("label parser rejects unknown cases, invalid gold and missing rationales", () => {
  const base = {
    schemaVersion: 1,
    labels: [
      {
        caseId: "sec-tenant-idor",
        finding: { path: "src/api/invoices.ts", line: 14, severity: "high", body: "tenant idor" },
        gold: "match",
        rationale: "Same tenant isolation defect.",
      },
    ],
  };
  expect(parseCalibrationLabels(base, EVAL_CASES)).toHaveLength(1);
  expect(() =>
    parseCalibrationLabels({ ...base, labels: [{ ...base.labels[0], caseId: "missing" }] }, EVAL_CASES),
  ).toThrow(/unknown case/);
  expect(() =>
    parseCalibrationLabels({ ...base, labels: [{ ...base.labels[0], gold: "maybe" }] }, EVAL_CASES),
  ).toThrow(/invalid gold/);
  expect(() =>
    parseCalibrationLabels({ ...base, labels: [{ ...base.labels[0], rationale: "" }] }, EVAL_CASES),
  ).toThrow(/rationale/);
});
