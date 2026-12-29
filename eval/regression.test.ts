import { expect, test } from "vitest";
import { compareToBaseline, parseBaseline, type EvalBaseline, type EvalMetrics } from "./regression.ts";

const identity = "a".repeat(64);
const baseline: EvalBaseline = {
  schemaVersion: 2,
  datasetHash: "abc",
  identity,
  createdAt: "2026-01-01T00:00:00.000Z",
  metrics: { precision: 1, recall: 1, falsePositiveRate: 0, casesPassedRate: 1, passHatK: 1 },
};

const metrics: EvalMetrics = {
  precision: 1,
  recall: 1,
  falsePositiveRate: 0,
  casesPassedRate: 1,
  passHatK: 1,
};
const current = (overrides: Partial<{ datasetHash: string; identity: string; metrics: EvalMetrics }> = {}) => ({
  datasetHash: "abc",
  identity,
  metrics,
  ...overrides,
});

test("identical metrics and identities against the same dataset pass", () => {
  const report = compareToBaseline(current(), baseline);
  expect(report.ok).toBe(true);
  expect(report.datasetHashMatches).toBe(true);
  expect(report.identityMatches).toBe(true);
  expect(report.regressions).toEqual([]);
});

test("a metric drop beyond tolerance is a regression, within tolerance is not", () => {
  const dropped = compareToBaseline(current({ metrics: { ...metrics, recall: 0.9 } }), baseline);
  expect(dropped.ok).toBe(false);
  expect(dropped.regressions).toMatchObject([{ metric: "recall", baseline: 1, current: 0.9 }]);

  expect(compareToBaseline(current({ metrics: { ...metrics, recall: 0.995 } }), baseline).ok).toBe(true);
  expect(
    compareToBaseline(current({ metrics: { ...metrics, recall: 0.995 } }), baseline, { recall: 0.001 }).ok,
  ).toBe(false);
});

test("false-positive rate is lower-is-better", () => {
  expect(compareToBaseline(current({ metrics: { ...metrics, falsePositiveRate: 0.02 } }), baseline).ok).toBe(false);
  expect(compareToBaseline(current({ metrics: { ...metrics, falsePositiveRate: 0.005 } }), baseline).ok).toBe(true);
});

test("dataset hash and selected-case identity mismatches fail the gate", () => {
  const datasetMismatch = compareToBaseline(current({ datasetHash: "different" }), baseline);
  expect(datasetMismatch.datasetHashMatches).toBe(false);
  expect(datasetMismatch.identityMatches).toBe(true);
  expect(datasetMismatch.ok).toBe(false);

  const identityMismatch = compareToBaseline(current({ identity: "b".repeat(64) }), baseline);
  expect(identityMismatch.datasetHashMatches).toBe(true);
  expect(identityMismatch.identityMatches).toBe(false);
  expect(identityMismatch.ok).toBe(false);
});

test("baseline parsing rejects unsupported schema, missing or unknown metrics, and malformed values", () => {
  expect(parseBaseline(baseline)).toEqual(baseline);
  expect(() => parseBaseline({ ...baseline, schemaVersion: 1 })).toThrow();
  expect(() => parseBaseline({ ...baseline, metrics: { precision: 1 } })).toThrow();
  expect(() => parseBaseline({ ...baseline, metrics: { ...metrics, extra: 0 } })).toThrow();
  expect(() => parseBaseline({ ...baseline, metrics: { ...metrics, recall: Number.NaN } })).toThrow();
  expect(() => parseBaseline({ ...baseline, metrics: { ...metrics, recall: 1.1 } })).toThrow();
  expect(() => parseBaseline({ ...baseline, identity: "not-a-digest" })).toThrow();
  expect(() => parseBaseline({ ...baseline, extra: true })).toThrow();
});

test("malformed current metric sets fail closed", () => {
  const malformed = { ...current(), metrics: { ...metrics, recall: undefined } };
  const report = compareToBaseline(malformed as never, baseline);
  expect(report.ok).toBe(false);
  expect(report.regressions).toEqual([]);
});
