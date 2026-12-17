import { expect, test } from "vitest";
import {
  bootstrapCI,
  bootstrapDiffCI,
  cohenKappa,
  macroPassAtK,
  mean,
  mulberry32,
  passAtK,
  percentile,
} from "./stats.ts";

test("passAtK matches the hand-computed unbiased estimator C(s,k)/C(n,k)", () => {
  // n=5 trials, s=2 successes.
  expect(passAtK(2, 5, 1)).toBeCloseTo(0.4, 10);
  expect(passAtK(2, 5, 2)).toBeCloseTo(0.1, 10); // C(2,2)/C(5,2) = 1/10
  expect(passAtK(2, 5, 3)).toBe(0); // fewer successes than k
  // n=4, s=3: k=2 -> 3/6; k=3 -> 1/4.
  expect(passAtK(3, 4, 2)).toBeCloseTo(0.5, 10);
  expect(passAtK(3, 4, 3)).toBeCloseTo(0.25, 10);
  expect(() => passAtK(1, 3, 4)).toThrow();
  expect(() => passAtK(4, 3, 1)).toThrow();
});

test("macroPassAtK weights every task equally", () => {
  expect(macroPassAtK([{ successes: 2, trials: 5 }, { successes: 3, trials: 4 }], 2)).toBeCloseTo(
    (0.1 + 0.5) / 2,
    10,
  );
  expect(macroPassAtK([], 1)).toBe(0);
});

test("percentile and mean are exact on small ordered samples", () => {
  const values = [40, 10, 30, 20];
  expect(mean(values)).toBe(25);
  expect(mean([])).toBe(0);
  expect(percentile(values, 0)).toBe(10);
  expect(percentile(values, 0.5)).toBe(20);
  expect(percentile(values, 1)).toBe(40);
  expect(() => percentile([], 0.5)).toThrow();
});

test("mulberry32 is deterministic per seed and stays in [0,1)", () => {
  const a = mulberry32(42);
  const b = mulberry32(42);
  for (let i = 0; i < 5; i++) {
    const value = a();
    expect(value).toBe(b());
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThan(1);
  }
});

test("bootstrapCI is deterministic for a fixed seed and brackets the observed mean", () => {
  const values = [0, 1, 1, 0, 1, 1, 0, 1];
  const first = bootstrapCI(values, { seed: 7, iterations: 500 });
  const second = bootstrapCI(values, { seed: 7, iterations: 500 });
  expect(first).toEqual(second);
  expect(first.mean).toBeCloseTo(0.625, 10);
  expect(first.low).toBeLessThanOrEqual(first.mean);
  expect(first.high).toBeGreaterThanOrEqual(first.mean);
});

test("bootstrapDiffCI is deterministic and detects a clear improvement", () => {
  const baseline = [0, 0, 0, 0, 0, 0, 0, 0];
  const candidate = [1, 1, 1, 1, 1, 1, 1, 1];
  const first = bootstrapDiffCI(baseline, candidate, { seed: 3, iterations: 500 });
  const second = bootstrapDiffCI(baseline, candidate, { seed: 3, iterations: 500 });
  expect(first).toEqual(second);
  expect(first.mean).toBe(1);
  expect(first.improved).toBe(true);
  const flat = bootstrapDiffCI([1, 0, 1], [1, 0, 1], { seed: 3, iterations: 200 });
  expect(flat.mean).toBe(0);
  expect(flat.improved).toBe(false);
});

test("cohenKappa returns 1 for perfect agreement and the textbook value for a known disagreement", () => {
  expect(cohenKappa(["a", "a", "b", "b"], ["a", "a", "b", "b"])).toBe(1);
  // po=0.75; marginals A 0.5/0.5, B 0.25/0.75 -> pe=0.5 -> kappa=0.5
  expect(
    cohenKappa(["match", "match", "no_match", "no_match"], ["match", "no_match", "no_match", "no_match"]),
  ).toBeCloseTo(0.5, 10);
  expect(() => cohenKappa(["a"], [])).toThrow();
});
