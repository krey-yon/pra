/**
 * Provider-agnostic statistics for offline evaluation: reliability (pass^k),
 * deterministic bootstrap confidence intervals, and inter-rater agreement.
 *
 * Every randomized routine takes an explicit seed so repeated runs over the same
 * inputs are byte-identical. No dependency outside the Node standard library.
 */

/** Arithmetic mean; returns 0 for an empty series. */
export function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/**
 * Nearest-rank percentile (`p` in [0, 1]) over a copy of the values.
 * Throws on an empty series or an out-of-range probability.
 */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) throw new Error("percentile requires at least one value");
  if (!Number.isFinite(p) || p < 0 || p > 1) throw new Error("percentile p must be in [0, 1]");
  if (p === 0) return Math.min(...values);
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil(p * sorted.length) - 1;
  return sorted[Math.min(Math.max(rank, 0), sorted.length - 1)]!;
}

/** Binomial coefficient, computed multiplicatively to avoid overflow for small n. */
export function combinations(n: number, k: number): number {
  if (!Number.isInteger(n) || !Number.isInteger(k) || n < 0 || k < 0 || k > n) return 0;
  const m = Math.min(k, n - k);
  let result = 1;
  for (let i = 1; i <= m; i++) result = (result * (n - m + i)) / i;
  return result;
}

/**
 * Unbiased pass^k estimator for one task: probability that k independent
 * samples all succeed, given `successes` out of `trials` observed.
 * `C(s, k) / C(n, k)` (tau-bench / pass@k convention), 0 when `s < k`.
 */
export function passAtK(successes: number, trials: number, k: number): number {
  if (!Number.isInteger(successes) || !Number.isInteger(trials) || !Number.isInteger(k)) {
    throw new Error("passAtK requires integer successes, trials and k");
  }
  if (trials < 1 || successes < 0 || successes > trials) {
    throw new Error("passAtK requires 0 <= successes <= trials and trials >= 1");
  }
  if (k < 1 || k > trials) throw new Error("passAtK requires 1 <= k <= trials");
  if (successes < k) return 0;
  if (k === 1) return successes / trials;
  return combinations(successes, k) / combinations(trials, k);
}

/** Macro-average of pass^k across tasks (each task weighted equally). */
export function macroPassAtK(
  perTask: readonly { successes: number; trials: number }[],
  k: number,
): number {
  if (perTask.length === 0) return 0;
  return mean(perTask.map((task) => passAtK(task.successes, task.trials, k)));
}

/** Deterministic 32-bit PRNG (mulberry32); same seed always yields the same stream. */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Interval = { low: number; mean: number; high: number };

export type BootstrapOptions = {
  iterations?: number;
  alpha?: number;
  seed?: number;
};

/**
 * Percentile bootstrap CI of an arbitrary statistic. Deterministic for a given
 * seed because resampling uses mulberry32 and the statistic order is fixed.
 */
export function bootstrapStatistic<T>(
  samples: readonly T[],
  statistic: (resample: readonly T[]) => number,
  opts: BootstrapOptions = {},
): Interval {
  if (samples.length === 0) throw new Error("bootstrapStatistic requires at least one sample");
  const iterations = opts.iterations ?? 2000;
  const alpha = opts.alpha ?? 0.05;
  const random = mulberry32(opts.seed ?? 0);
  const estimates: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const resample: T[] = [];
    for (let j = 0; j < samples.length; j++) {
      resample.push(samples[Math.floor(random() * samples.length)]!);
    }
    estimates.push(statistic(resample));
  }
  return {
    low: percentile(estimates, alpha / 2),
    mean: statistic(samples),
    high: percentile(estimates, 1 - alpha / 2),
  };
}

/** Percentile bootstrap CI of the mean. */
export function bootstrapCI(values: readonly number[], opts: BootstrapOptions = {}): Interval {
  return bootstrapStatistic(values, mean, opts);
}

/**
 * Bootstrap CI of `mean(candidate) - mean(baseline)`. When both series have the
 * same length, resampling is paired by index (HELM-style paired bootstrap).
 * `improved` means the whole interval is above zero.
 */
export function bootstrapDiffCI(
  baseline: readonly number[],
  candidate: readonly number[],
  opts: BootstrapOptions = {},
): Interval & { improved: boolean } {
  if (baseline.length === 0 || candidate.length === 0) {
    throw new Error("bootstrapDiffCI requires non-empty series");
  }
  const iterations = opts.iterations ?? 2000;
  const alpha = opts.alpha ?? 0.05;
  const random = mulberry32(opts.seed ?? 0);
  const paired = baseline.length === candidate.length;
  const estimates: number[] = [];
  for (let i = 0; i < iterations; i++) {
    let baseSum = 0;
    let candSum = 0;
    if (paired) {
      // One shared index keeps each baseline/candidate pair together.
      for (let j = 0; j < baseline.length; j++) {
        const index = Math.floor(random() * baseline.length);
        baseSum += baseline[index]!;
        candSum += candidate[index]!;
      }
    } else {
      for (let j = 0; j < baseline.length; j++) {
        baseSum += baseline[Math.floor(random() * baseline.length)]!;
      }
      for (let j = 0; j < candidate.length; j++) {
        candSum += candidate[Math.floor(random() * candidate.length)]!;
      }
    }
    estimates.push(candSum / candidate.length - baseSum / baseline.length);
  }
  const observed = mean(candidate) - mean(baseline);
  const low = percentile(estimates, alpha / 2);
  const high = percentile(estimates, 1 - alpha / 2);
  return { low, mean: observed, high, improved: low > 0 };
}

/**
 * Cohen's kappa for two equal-length label sequences. Returns 1 when both raters
 * agree perfectly and expected agreement is degenerate, 0 when they do not.
 */
export function cohenKappa(a: readonly string[], b: readonly string[]): number {
  if (a.length !== b.length) throw new Error("cohenKappa requires equal-length sequences");
  if (a.length === 0) throw new Error("cohenKappa requires at least one label");
  let agreed = 0;
  const countA = new Map<string, number>();
  const countB = new Map<string, number>();
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) agreed++;
    countA.set(a[i]!, (countA.get(a[i]!) ?? 0) + 1);
    countB.set(b[i]!, (countB.get(b[i]!) ?? 0) + 1);
  }
  const observed = agreed / a.length;
  let expected = 0;
  for (const [label, count] of countA) {
    expected += (count / a.length) * ((countB.get(label) ?? 0) / a.length);
  }
  if (expected === 1) return observed === 1 ? 1 : 0;
  return (observed - expected) / (1 - expected);
}
