import { measureContextBytes } from "./context-budget.ts";
import {
  buildRequestDescriptor,
  buildRouteKey,
  predictInputTokens,
  signedPredictionError,
  UsageCalibrator,
} from "./usage-observer.ts";

export type SyntheticPayloadKind =
  | "unicode"
  | "long_identifiers"
  | "numeric_table"
  | "dense_punctuation"
  | "tool_schemas"
  | "repeated_reads";

export type SyntheticUsagePayload = Readonly<{
  kind: SyntheticPayloadKind;
  text: string;
  tools?: readonly unknown[];
  requestBytes: number;
}>;

/** Generates deterministic stress payloads covering tokenizer drift regimes. */
export function generateSyntheticUsagePayloads(): SyntheticUsagePayload[] {
  const unicodeText = "评审发现空指针风险。Εντοπίστηκε σφάλμα ελέγχου ορίων.\n".repeat(40);
  const longIdentText = Array.from(
    { length: 40 },
    (_, i) => `const tenantScopedAuthorizationPolicyResolutionCacheEntry_${i} = resolvePolicy_${i}(context_${i});`,
  ).join("\n");
  const numericTableText = Array.from(
    { length: 60 },
    (_, i) => `${i}\t${(i * 1.37291).toFixed(5)}\t${i * 1024}\t${(i % 7) * 0.0042}`,
  ).join("\n");
  const densePunctuationText = `[{":":[[{}],()]},{"!":"?;,~|^&*+=<>%$#@"}];\n`.repeat(50);
  const toolSchemas = [
    {
      name: "read_file",
      description: "Reads a bounded line range from a repository file.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string" },
          ref: { type: "string", enum: ["base", "head"] },
          startLine: { type: "integer" },
          maxLines: { type: "integer" },
        },
        required: ["path", "ref"],
      },
    },
    {
      name: "search_code",
      description: "Searches repository code at base or head.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string" },
          ref: { type: "string", enum: ["base", "head"] },
        },
        required: ["query"],
      },
    },
  ];
  const repeatedReadText = `File: src/service.ts (ref=head)\n${"  12 | if (!cursor) return null;\n".repeat(30)}`.repeat(
    6,
  );

  const build = (
    kind: SyntheticPayloadKind,
    text: string,
    tools?: readonly unknown[],
  ): SyntheticUsagePayload => ({
    kind,
    text,
    ...(tools ? { tools } : {}),
    requestBytes: measureContextBytes({
      systemPrompt: "Review code strictly.",
      messages: [{ role: "user", content: text, timestamp: 0 }],
      ...(tools ? { tools } : {}),
    }),
  });

  return [
    build("unicode", unicodeText),
    build("long_identifiers", longIdentText),
    build("numeric_table", numericTableText),
    build("dense_punctuation", densePunctuationText),
    build("tool_schemas", "Inspect changed files.", toolSchemas),
    build("repeated_reads", repeatedReadText),
  ];
}

export type HistoricalCallRecord = {
  provider: string;
  modelId: string;
  resolvedRevision?: string;
  api: string;
  baseUrl?: string;
  tools?: readonly unknown[];
  requestClass?: string;
  requestBytes: number;
  outputLimit: number;
  contextWindow: number;
  measuredInput: number | null;
  overflowed?: boolean;
  stratum?: string;
};

export type EstimatorName = "fixed_conservative" | "generic_tools_label" | "aligned_descriptor";

export type EstimatorMetrics = {
  sampleCount: number;
  measuredCount: number;
  missingCount: number;
  missingFraction: number;
  medianAbsRelError: number | null;
  p95AbsRelError: number | null;
  underpredictionCount: number;
  underpredictionRate: number | null;
  minSignedError: number | null;
  overflowCount: number;
  overflowRate: number | null;
  overflowUpperBound95: number | null;
  warmFraction: number;
  quarantineCount: number;
  meanRecoverySamples: number | null;
};

export type ChronologicalReplayReport = {
  estimators: Record<EstimatorName, EstimatorMetrics>;
  byStratum: Record<string, Record<EstimatorName, EstimatorMetrics>>;
};

function logGamma(z: number): number {
  const coeffs = [
    676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
    12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  let x = 0.99999999999980993;
  const t = z - 1;
  for (let i = 0; i < coeffs.length; i++) {
    x += coeffs[i]! / (t + i + 1);
  }
  const w = t + coeffs.length - 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (t + 0.5) * Math.log(w) - w + Math.log(x);
}

function betacf(a: number, b: number, x: number): number {
  const maxIter = 200;
  const eps = 3e-12;
  const fpmin = 1e-30;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < fpmin) d = fpmin;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= maxIter; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpmin) d = fpmin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpmin) c = fpmin;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpmin) d = fpmin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpmin) c = fpmin;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < eps) break;
  }
  return h;
}

function regIncompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x),
  );
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betacf(a, b, x)) / a;
  }
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

/**
 * Exact one-sided 95% Clopper-Pearson upper confidence bound for a binomial overflow rate.
 * For 0 overflows in 100 trials this returns ~0.0295.
 */
export function oneSided95OverflowUpperBound(overflows: number, total: number): number | null {
  if (!Number.isFinite(total) || total <= 0) return null;
  const k = Math.max(0, Math.min(total, Math.trunc(overflows)));
  if (k === 0) return 1 - Math.pow(0.05, 1 / total);
  if (k >= total) return 1;
  let lo = k / total;
  let hi = 1;
  for (let i = 0; i < 64; i++) {
    const mid = (lo + hi) / 2;
    const p = regIncompleteBeta(1 - mid, total - k, k + 1);
    if (p > 0.05) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.ceil(p * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(sorted.length - 1, idx))]!;
}

type Accumulator = {
  sampleCount: number;
  measuredCount: number;
  missingCount: number;
  absRelErrors: number[];
  underpredictionCount: number;
  minSignedError: number | null;
  overflowCount: number;
  quarantineCount: number;
  recoveryCounts: number[];
};

function createAccumulator(): Accumulator {
  return {
    sampleCount: 0,
    measuredCount: 0,
    missingCount: 0,
    absRelErrors: [],
    underpredictionCount: 0,
    minSignedError: null,
    overflowCount: 0,
    quarantineCount: 0,
    recoveryCounts: [],
  };
}

function finalizeAccumulator(acc: Accumulator, warmFraction: number): EstimatorMetrics {
  const meanRecoverySamples =
    acc.recoveryCounts.length > 0
      ? acc.recoveryCounts.reduce((a, b) => a + b, 0) / acc.recoveryCounts.length
      : null;
  return {
    sampleCount: acc.sampleCount,
    measuredCount: acc.measuredCount,
    missingCount: acc.missingCount,
    missingFraction: acc.sampleCount > 0 ? acc.missingCount / acc.sampleCount : 0,
    medianAbsRelError: percentile(acc.absRelErrors, 0.5),
    p95AbsRelError: percentile(acc.absRelErrors, 0.95),
    underpredictionCount: acc.underpredictionCount,
    underpredictionRate:
      acc.measuredCount > 0 ? acc.underpredictionCount / acc.measuredCount : null,
    minSignedError: acc.minSignedError,
    overflowCount: acc.overflowCount,
    overflowRate: acc.sampleCount > 0 ? acc.overflowCount / acc.sampleCount : null,
    overflowUpperBound95: oneSided95OverflowUpperBound(acc.overflowCount, acc.sampleCount),
    warmFraction,
    quarantineCount: acc.quarantineCount,
    meanRecoverySamples,
  };
}

function recordOutcome(
  acc: Accumulator,
  predicted: number,
  record: HistoricalCallRecord,
): void {
  acc.sampleCount++;
  const overflowed =
    Boolean(record.overflowed) ||
    (record.measuredInput !== null &&
      predicted <= Math.max(0, record.contextWindow - record.outputLimit) &&
      record.measuredInput > Math.max(0, record.contextWindow - record.outputLimit));
  if (overflowed) acc.overflowCount++;
  if (record.measuredInput === null || record.measuredInput <= 0) {
    acc.missingCount++;
    return;
  }
  acc.measuredCount++;
  const err = signedPredictionError(predicted, record.measuredInput);
  if (err === null) return;
  acc.absRelErrors.push(Math.abs(err));
  if (err < 0) acc.underpredictionCount++;
  if (acc.minSignedError === null || err < acc.minSignedError) {
    acc.minSignedError = err;
  }
}

/**
 * Replays historical calls strictly chronologically: call `i` is predicted using
 * only observations from `0..i-1`. Compares fixed conservative, generic-tools,
 * and aligned-descriptor estimators on the exact same stream.
 */
export function replayChronologicalCalibration(
  records: readonly HistoricalCallRecord[],
): ChronologicalReplayReport {
  const genericCalibrator = new UsageCalibrator();
  const alignedCalibrator = new UsageCalibrator();
  const genericRecoveries = new Map<string, number>();
  const alignedRecoveries = new Map<string, number>();

  const names: EstimatorName[] = [
    "fixed_conservative",
    "generic_tools_label",
    "aligned_descriptor",
  ];
  const overall: Record<EstimatorName, Accumulator> = {
    fixed_conservative: createAccumulator(),
    generic_tools_label: createAccumulator(),
    aligned_descriptor: createAccumulator(),
  };
  const strata = new Map<string, Record<EstimatorName, Accumulator>>();

  const getStratum = (stratum: string): Record<EstimatorName, Accumulator> => {
    let entry = strata.get(stratum);
    if (!entry) {
      entry = {
        fixed_conservative: createAccumulator(),
        generic_tools_label: createAccumulator(),
        aligned_descriptor: createAccumulator(),
      };
      strata.set(stratum, entry);
    }
    return entry;
  };

  for (const record of records) {
    const stratumAccs = record.stratum ? getStratum(record.stratum) : undefined;
    const hasTools = Boolean(record.tools && record.tools.length > 0);
    const modelLike = {
      provider: record.provider,
      id: record.modelId,
      api: record.api as never,
      baseUrl: record.baseUrl ?? "",
    };

    // 1. Fixed conservative estimator (cold-start multiplier + margin, no learning).
    const fixedPred = predictInputTokens(record.requestBytes, []).predicted;
    recordOutcome(overall.fixed_conservative, fixedPred, record);
    if (stratumAccs) recordOutcome(stratumAccs.fixed_conservative, fixedPred, record);

    // 2. Legacy generic `"tools"` marker estimator (pools different tool schemas together).
    const genericKey = buildRouteKey({
      provider: record.provider,
      modelId: record.modelId,
      resolvedModel: record.resolvedRevision,
      api: record.api,
      baseUrl: record.baseUrl,
      toolSchemaHash: hasTools ? "tools" : "none",
    });
    const genericPred = genericCalibrator.predict(genericKey, record.requestBytes).predicted;
    recordOutcome(overall.generic_tools_label, genericPred, record);
    if (stratumAccs) recordOutcome(stratumAccs.generic_tools_label, genericPred, record);

    // 3. Aligned descriptor estimator (schema digest + route-scoped alias revision).
    const { descriptor, requestedRouteKey } = buildRequestDescriptor({
      model: modelLike,
      tools: record.tools,
      requestClass: record.requestClass,
    });
    const alignedResolved = alignedCalibrator.resolvePredictionRoute(requestedRouteKey, descriptor);
    const alignedPred = alignedCalibrator.predict(alignedResolved.effectiveRouteKey, record.requestBytes, {
      variableAlias: alignedResolved.variableAlias,
    }).predicted;
    recordOutcome(overall.aligned_descriptor, alignedPred, record);
    if (stratumAccs) recordOutcome(stratumAccs.aligned_descriptor, alignedPred, record);

    // Update online state strictly AFTER prediction.
    if (record.overflowed) {
      genericCalibrator.quarantineRoute(genericKey);
      genericRecoveries.set(genericKey, 0);
      overall.generic_tools_label.quarantineCount++;
      if (stratumAccs) stratumAccs.generic_tools_label.quarantineCount++;

      alignedCalibrator.quarantineRoute(alignedResolved.effectiveRouteKey);
      alignedRecoveries.set(alignedResolved.effectiveRouteKey, 0);
      overall.aligned_descriptor.quarantineCount++;
      if (stratumAccs) stratumAccs.aligned_descriptor.quarantineCount++;
      continue;
    }

    if (record.measuredInput !== null && record.measuredInput > 0) {
      const genericWasQ = genericCalibrator.isQuarantined(genericKey);
      if (genericCalibrator.recordSample(genericKey, record.requestBytes, record.measuredInput) && genericWasQ) {
        const nextCount = (genericRecoveries.get(genericKey) ?? 0) + 1;
        if (!genericCalibrator.isQuarantined(genericKey)) {
          overall.generic_tools_label.recoveryCounts.push(nextCount);
          if (stratumAccs) stratumAccs.generic_tools_label.recoveryCounts.push(nextCount);
          genericRecoveries.delete(genericKey);
        } else {
          genericRecoveries.set(genericKey, nextCount);
        }
      }

      const aliasState = alignedCalibrator.recordAliasObservation(
        requestedRouteKey,
        record.modelId,
        record.resolvedRevision,
      );
      const trainKey = record.resolvedRevision
        ? buildRouteKey({
            provider: record.provider,
            modelId: record.modelId,
            resolvedModel: record.resolvedRevision,
            api: record.api,
            baseUrl: record.baseUrl,
            toolSchemaHash: descriptor.toolSchemaHash,
            requestShape: descriptor.requestClass,
          })
        : alignedResolved.effectiveRouteKey;
      const alignedWasQ = alignedCalibrator.isQuarantined(trainKey);
      if (
        !aliasState.variable &&
        alignedCalibrator.recordSample(trainKey, record.requestBytes, record.measuredInput) &&
        alignedWasQ
      ) {
        const nextCount = (alignedRecoveries.get(trainKey) ?? 0) + 1;
        if (!alignedCalibrator.isQuarantined(trainKey)) {
          overall.aligned_descriptor.recoveryCounts.push(nextCount);
          if (stratumAccs) stratumAccs.aligned_descriptor.recoveryCounts.push(nextCount);
          alignedRecoveries.delete(trainKey);
        } else {
          alignedRecoveries.set(trainKey, nextCount);
        }
      }
    }
  }

  const genericWarm = genericCalibrator.getStats().warmFraction;
  const alignedWarm = alignedCalibrator.getStats().warmFraction;
  const estimators: Record<EstimatorName, EstimatorMetrics> = {
    fixed_conservative: finalizeAccumulator(overall.fixed_conservative, 0),
    generic_tools_label: finalizeAccumulator(overall.generic_tools_label, genericWarm),
    aligned_descriptor: finalizeAccumulator(overall.aligned_descriptor, alignedWarm),
  };

  const byStratum: ChronologicalReplayReport["byStratum"] = {};
  for (const [stratum, accs] of strata) {
    byStratum[stratum] = {
      fixed_conservative: finalizeAccumulator(accs.fixed_conservative, 0),
      generic_tools_label: finalizeAccumulator(accs.generic_tools_label, genericWarm),
      aligned_descriptor: finalizeAccumulator(accs.aligned_descriptor, alignedWarm),
    };
  }
  // Ensure every estimator name exists on output.
  for (const name of names) {
    void estimators[name];
  }
  return { estimators, byStratum };
}
