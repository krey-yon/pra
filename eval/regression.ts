/**
 * Baseline comparison for the CI gate. A regression is a metric that moved in
 * the bad direction by more than its tolerance; a dataset-hash mismatch always
 * fails because numbers from different corpora are not comparable.
 */

export type MetricName =
  | "precision"
  | "recall"
  | "falsePositiveRate"
  | "casesPassedRate"
  | "passHatK";

export type EvalBaseline = {
  schemaVersion: 1;
  datasetHash: string;
  createdAt: string;
  metrics: Partial<Record<MetricName, number>>;
};

export type Regression = {
  metric: MetricName;
  baseline: number;
  current: number;
  delta: number;
  tolerance: number;
};

export type RegressionReport = {
  ok: boolean;
  datasetHashMatches: boolean;
  regressions: Regression[];
};

export const DEFAULT_TOLERANCES: Record<MetricName, number> = {
  precision: 0.01,
  recall: 0.01,
  falsePositiveRate: 0.01,
  casesPassedRate: 0,
  passHatK: 0.01,
};

/** Higher is better except for the false-positive rate. */
const LOWER_IS_BETTER: ReadonlySet<MetricName> = new Set(["falsePositiveRate"]);

export function compareToBaseline(
  current: { datasetHash: string; metrics: Partial<Record<MetricName, number>> },
  baseline: EvalBaseline,
  tolerances: Partial<Record<MetricName, number>> = {},
): RegressionReport {
  const merged = { ...DEFAULT_TOLERANCES, ...tolerances };
  const datasetHashMatches = current.datasetHash === baseline.datasetHash;
  const regressions: Regression[] = [];
  for (const metric of Object.keys(baseline.metrics) as MetricName[]) {
    const baselineValue = baseline.metrics[metric];
    const currentValue = current.metrics[metric];
    if (baselineValue === undefined || currentValue === undefined) continue;
    const tolerance = merged[metric] ?? 0;
    const delta = currentValue - baselineValue;
    const isRegression = LOWER_IS_BETTER.has(metric)
      ? currentValue > baselineValue + tolerance
      : currentValue < baselineValue - tolerance;
    if (isRegression) {
      regressions.push({ metric, baseline: baselineValue, current: currentValue, delta, tolerance });
    }
  }
  return { ok: datasetHashMatches && regressions.length === 0, datasetHashMatches, regressions };
}
