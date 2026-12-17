import { expect, test } from "vitest";
import { compareToBaseline, type EvalBaseline } from "./regression.ts";

const baseline: EvalBaseline = {
  schemaVersion: 1,
  datasetHash: "abc",
  createdAt: "2026-01-01T00:00:00.000Z",
  metrics: { precision: 1, recall: 1, falsePositiveRate: 0, casesPassedRate: 1, passHatK: 1 },
};

const metrics = {
  precision: 1,
  recall: 1,
  falsePositiveRate: 0,
  casesPassedRate: 1,
  passHatK: 1,
};

test("identical metrics against the same dataset pass", () => {
  const report = compareToBaseline({ datasetHash: "abc", metrics }, baseline);
  expect(report.ok).toBe(true);
  expect(report.datasetHashMatches).toBe(true);
  expect(report.regressions).toEqual([]);
});

test("a metric drop beyond tolerance is a regression, within tolerance is not", () => {
  const dropped = compareToBaseline({ datasetHash: "abc", metrics: { ...metrics, recall: 0.9 } }, baseline);
  expect(dropped.ok).toBe(false);
  expect(dropped.regressions).toMatchObject([{ metric: "recall", baseline: 1, current: 0.9 }]);

  const within = compareToBaseline(
    { datasetHash: "abc", metrics: { ...metrics, recall: 0.995 } },
    baseline,
  );
  expect(within.ok).toBe(true);

  const strict = compareToBaseline(
    { datasetHash: "abc", metrics: { ...metrics, recall: 0.995 } },
    baseline,
    { recall: 0.001 },
  );
  expect(strict.ok).toBe(false);
});

test("false-positive rate is lower-is-better", () => {
  expect(
    compareToBaseline({ datasetHash: "abc", metrics: { ...metrics, falsePositiveRate: 0.02 } }, baseline)
      .ok,
  ).toBe(false);
  expect(
    compareToBaseline({ datasetHash: "abc", metrics: { ...metrics, falsePositiveRate: 0.005 } }, baseline)
      .ok,
  ).toBe(true);
});

test("a dataset-hash mismatch always fails the gate", () => {
  const report = compareToBaseline({ datasetHash: "different", metrics }, baseline);
  expect(report.datasetHashMatches).toBe(false);
  expect(report.ok).toBe(false);
  expect(report.regressions).toEqual([]);
});
