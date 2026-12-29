/**
 * Baseline comparison for the CI gate. A baseline is comparable only when its
 * dataset and selected-case/config identity match the current evaluation.
 */

export type MetricName =
  | "precision"
  | "recall"
  | "falsePositiveRate"
  | "casesPassedRate"
  | "passHatK";

export type EvalMetrics = Record<MetricName, number>;

export type EvalBaseline = {
  schemaVersion: 2;
  datasetHash: string;
  identity: string;
  createdAt: string;
  metrics: EvalMetrics;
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
  identityMatches: boolean;
  regressions: Regression[];
};

export const DEFAULT_TOLERANCES: Record<MetricName, number> = {
  precision: 0.01,
  recall: 0.01,
  falsePositiveRate: 0.01,
  casesPassedRate: 0,
  passHatK: 0.01,
};

const METRIC_NAMES: readonly MetricName[] = [
  "precision",
  "recall",
  "falsePositiveRate",
  "casesPassedRate",
  "passHatK",
];
const METRIC_SET = new Set<string>(METRIC_NAMES);
const IDENTITY_PATTERN = /^[a-fA-F0-9]{64}$/;

/** Higher is better except for the false-positive rate. */
const LOWER_IS_BETTER: ReadonlySet<MetricName> = new Set(["falsePositiveRate"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidMetrics(value: unknown): value is EvalMetrics {
  if (!isRecord(value)) return false;
  const keys = Object.keys(value);
  if (keys.length !== METRIC_NAMES.length || keys.some((key) => !METRIC_SET.has(key))) return false;
  return METRIC_NAMES.every((metric) => {
    const score = value[metric];
    return typeof score === "number" && Number.isFinite(score) && score >= 0 && score <= 1;
  });
}

/** Parse and validate an on-disk baseline. Unknown fields/metrics fail closed. */
export function parseBaseline(value: unknown): EvalBaseline {
  if (!isRecord(value)) throw new Error("baseline must be an object");
  if (value.schemaVersion !== 2) throw new Error("baseline schemaVersion must be 2");
  if (typeof value.datasetHash !== "string" || value.datasetHash.length === 0) {
    throw new Error("baseline datasetHash must be a non-empty string");
  }
  if (typeof value.identity !== "string" || !IDENTITY_PATTERN.test(value.identity)) {
    throw new Error("baseline identity must be a 64-character hexadecimal digest");
  }
  if (typeof value.createdAt !== "string" || value.createdAt.length === 0 || !Number.isFinite(Date.parse(value.createdAt))) {
    throw new Error("baseline createdAt must be a valid date string");
  }
  if (!isValidMetrics(value.metrics)) {
    throw new Error("baseline metrics must contain exactly the five known metrics with finite values from 0 to 1");
  }
  const allowedFields = new Set(["schemaVersion", "datasetHash", "identity", "createdAt", "metrics"]);
  if (Object.keys(value).some((key) => !allowedFields.has(key))) {
    throw new Error("baseline contains unknown fields");
  }
  return value as unknown as EvalBaseline;
}

export function compareToBaseline(
  current: { datasetHash: string; identity: string; metrics: EvalMetrics },
  baseline: EvalBaseline,
  tolerances: Partial<Record<MetricName, number>> = {},
): RegressionReport {
  let validBaseline: EvalBaseline;
  try {
    validBaseline = parseBaseline(baseline);
  } catch {
    return { ok: false, datasetHashMatches: false, identityMatches: false, regressions: [] };
  }

  const currentIsValid = isRecord(current)
    && typeof current.datasetHash === "string"
    && typeof current.identity === "string"
    && IDENTITY_PATTERN.test(current.identity)
    && isValidMetrics(current.metrics);
  const datasetHashMatches = currentIsValid && current.datasetHash === validBaseline.datasetHash;
  const identityMatches = currentIsValid && current.identity === validBaseline.identity;
  if (!currentIsValid) {
    return { ok: false, datasetHashMatches: false, identityMatches: false, regressions: [] };
  }

  const merged = { ...DEFAULT_TOLERANCES, ...tolerances };
  const regressions: Regression[] = [];
  for (const metric of METRIC_NAMES) {
    const baselineValue = validBaseline.metrics[metric];
    const currentValue = current.metrics[metric];
    const tolerance = merged[metric] ?? 0;
    const delta = currentValue - baselineValue;
    const isRegression = LOWER_IS_BETTER.has(metric)
      ? currentValue > baselineValue + tolerance
      : currentValue < baselineValue - tolerance;
    if (isRegression) regressions.push({ metric, baseline: baselineValue, current: currentValue, delta, tolerance });
  }
  return { ok: datasetHashMatches && identityMatches && regressions.length === 0, datasetHashMatches, identityMatches, regressions };
}
