import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { EVAL_CASES } from "./fixtures.ts";
import {
  compareSpecsToBaseline,
  filterCases,
  parseEvalArgs,
  parseKValues,
  parseTolerances,
  resolveEvalSpecs,
  resolveJudge,
} from "./run-eval.ts";
import type { EvalBaseline } from "./regression.ts";

test("parseEvalArgs defaults to one offline epoch", () => {
  const opts = parseEvalArgs([]);
  expect(opts.matrix).toBeUndefined();
  expect(opts.provider).toBeUndefined();
  expect(opts.judge).toBe("none");
  expect(opts.epochs).toBe(1);
  expect(opts.kValues).toEqual([1]);
  expect(opts.seed).toBe(0);
  expect(opts.jsonPath).toBeNull();
  expect(opts.manifestPath).toBeNull();
  expect(opts.baselinePath).toBeNull();
  expect(opts.failOnRegression).toBe(false);
  expect(opts.tolerances).toEqual({});
  expect(opts.quiet).toBe(false);
});

test("parseEvalArgs accepts additive flags and validates them", () => {
  const opts = parseEvalArgs([
    "--epochs=3",
    "--k=3,1,3",
    "--seed=7",
    "--judge",
    "--case=sec-*,clean-*",
    "--json",
    "--manifest=/tmp/manifest.json",
    "--baseline=eval/baseline.json",
    "--tolerance=recall=0.05,precision=0.02",
    "--fail-on-regression",
    "--save-baseline",
    "--quiet",
  ]);
  expect(opts.epochs).toBe(3);
  expect(opts.kValues).toEqual([1, 3]);
  expect(opts.seed).toBe(7);
  expect(opts.judge).toBe("heuristic");
  expect(opts.caseFilters).toEqual(["sec-*", "clean-*"]);
  expect(opts.jsonPath).toBe("eval/results/report.json");
  expect(opts.manifestPath).toBe("/tmp/manifest.json");
  expect(opts.baselinePath).toBe("eval/baseline.json");
  expect(opts.tolerances).toEqual({ recall: 0.05, precision: 0.02 });
  expect(opts.saveBaselinePath).toBe("eval/baseline.json");
  expect(opts.failOnRegression).toBe(true);
  expect(opts.quiet).toBe(true);

  expect(() => parseEvalArgs(["--epochs=0"])).toThrow(/epochs/);
  expect(() => parseEvalArgs(["--epochs=2", "--k=3"])).toThrow(/--k/);
  expect(() => parseEvalArgs(["--judge=maybe"])).toThrow(/judge/);
  expect(() => parseEvalArgs(["--provider=openai"])).toThrow(/together/);
});

test("parseKValues sorts, dedupes and bounds k", () => {
  expect(parseKValues("3,1,3", 3)).toEqual([1, 3]);
  expect(() => parseKValues("0", 3)).toThrow();
  expect(() => parseKValues("4", 3)).toThrow();
  expect(() => parseKValues("x", 3)).toThrow();
});

test("parseTolerances accepts known metrics and rejects unknown or negative ones", () => {
  expect(parseTolerances(undefined)).toEqual({});
  expect(parseTolerances("recall=0.05,casesPassedRate=0")).toEqual({
    recall: 0.05,
    casesPassedRate: 0,
  });
  expect(() => parseTolerances("bogus=1")).toThrow(/unknown/);
  expect(() => parseTolerances("recall=-1")).toThrow(/invalid/);
  expect(() => parseTolerances("recall")).toThrow(/invalid/);
});

test("filterCases supports exact ids and a trailing star", () => {
  expect(filterCases(EVAL_CASES, []).length).toBe(20);
  expect(filterCases(EVAL_CASES, ["sec-tenant-idor"]).map((c) => c.id)).toEqual([
    "sec-tenant-idor",
  ]);
  expect(filterCases(EVAL_CASES, ["clean-*"]).every((c) => c.id.startsWith("clean-"))).toBe(true);
  expect(filterCases(EVAL_CASES, ["nope"])).toEqual([]);
});

test("resolveEvalSpecs keeps the offline default but rejects keyless live requests", () => {
  expect(resolveEvalSpecs(parseEvalArgs([]))).toEqual([
    { provider: "offline", modelId: "offline-candidates" },
  ]);
  expect(() =>
    resolveEvalSpecs(parseEvalArgs(["--provider=openai", "--model=gpt-5-mini"])),
  ).toThrow(/MODEL_API_KEY/);
  expect(
    resolveEvalSpecs(parseEvalArgs(["--provider=openai", "--model=gpt-5-mini"]), "key"),
  ).toEqual([{ provider: "openai", modelId: "gpt-5-mini" }]);
  expect(() => resolveEvalSpecs(parseEvalArgs(["--matrix=openai/gpt-5-mini"]))).toThrow(
    /MODEL_API_KEY/,
  );
});

test("resolveJudge never silently falls back from the llm judge", () => {
  expect(resolveJudge({ judge: "none", judgeModel: undefined }, false)).toBeNull();
  expect(resolveJudge({ judge: "heuristic", judgeModel: undefined }, false)).toBeTypeOf("function");
  expect(() => resolveJudge({ judge: "llm", judgeModel: undefined }, false)).toThrow(/requires a live/);
  expect(() => resolveJudge({ judge: "llm", judgeModel: undefined }, true, "key")).toThrow(
    /--judge-model|live primary model spec/,
  );
  expect(
    resolveJudge({ judge: "llm", judgeModel: "openai/gpt-4o-mini" }, true, "key"),
  ).toBeTypeOf("function");
  expect(
    resolveJudge({ judge: "llm", judgeModel: undefined }, true, "key", {
      provider: "openai",
      modelId: "gpt-4o-mini",
    }),
  ).toBeTypeOf("function");
});

test("--fail-on-regression without --baseline is rejected", () => {
  expect(() => parseEvalArgs(["--fail-on-regression"])).toThrow(/requires --baseline/);
  expect(
    parseEvalArgs(["--fail-on-regression", "--baseline=eval/baseline.json"]).failOnRegression,
  ).toBe(true);
});

test("every spec in a matrix run is gated against the baseline", () => {
  const baseline: EvalBaseline = {
    schemaVersion: 2,
    identity: "a".repeat(64),
    datasetHash: "hash",
    createdAt: "2026-01-01T00:00:00.000Z",
    metrics: { recall: 1, precision: 1, casesPassedRate: 1, falsePositiveRate: 0, passHatK: 1 },
  };
  const metrics = (recall: number) => ({
    precision: 1,
    recall,
    falsePositiveRate: 0,
    casesPassedRate: 1,
    passHatK: { "1": 1 },
  });
  const comparisons = compareSpecsToBaseline(
    [
      { provider: "p", modelId: "good", metrics: metrics(1) },
      { provider: "p", modelId: "bad", metrics: metrics(0.5) },
    ],
    baseline,
    { datasetHash: "hash", identity: "a".repeat(64), kValues: [1] },
  );
  expect(comparisons.map((entry) => entry.label)).toEqual(["p/good", "p/bad"]);
  expect(comparisons[0]!.comparison.ok).toBe(true);
  expect(comparisons[1]!.comparison.ok).toBe(false);
  expect(comparisons[1]!.comparison.regressions[0]!.metric).toBe("recall");
});

test("offline CLI produces a deterministic report and keeps the legacy exit code", () => {
  const dir = mkdtempSync(join(tmpdir(), "strivon-cli-"));
  try {
    const first = join(dir, "a.json");
    const second = join(dir, "b.json");
    const args = ["eval/run-eval.ts", "--epochs=2", "--seed=7", "--quiet"];
    execFileSync(process.execPath, [...args, `--json=${first}`], { cwd: process.cwd() });
    execFileSync(process.execPath, [...args, "--json", second], { cwd: process.cwd() });
    const a = JSON.parse(readFileSync(first, "utf8")) as {
      generatedAt: string;
      schemaVersion: number;
      specs: {
        metrics: { casesTotal: number; passHatK: Record<string, number> };
        model: { epochs: number; seed: number; judge: { kind: string } };
      }[];
    };
    const b = JSON.parse(readFileSync(second, "utf8")) as typeof a;
    a.generatedAt = "pinned";
    b.generatedAt = "pinned";
    expect(a).toEqual(b);
    expect(a.schemaVersion).toBe(2);
    expect(a.specs[0]!.metrics.casesTotal).toBe(40);
    expect(a.specs[0]!.metrics.passHatK["2"]).toBe(1);
    expect(a.specs[0]!.model).toMatchObject({ epochs: 2, seed: 7, judge: { kind: "none" } });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("baseline gate exits nonzero on a dataset mismatch and zero on a clean baseline", { timeout: 30_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), "strivon-gate-"));
  try {
    const baseline = join(dir, "baseline.json");

    execFileSync(
      process.execPath,
      [
        "eval/run-eval.ts",
        `--save-baseline=${baseline}`,

        "--quiet",
      ],
      { cwd: process.cwd(), timeout: 120_000 },
    );

    const gate = ["eval/run-eval.ts", `--baseline=${baseline}`, "--fail-on-regression", "--quiet"];
    execFileSync(process.execPath, gate);
    for (const flag of ["--case=sec-tenant-idor", "--case=sec-*,clean-*,conc-*,res-*", "--epochs=2", "--judge", "--seed=7", `--save-baseline=${baseline}`]) {
      const result = spawnSync(process.execPath, [...gate, flag], { encoding: "utf8" });
      expect(result.status, flag).toBe(1);
      expect(result.stdout).not.toContain("Baseline OK");
    }
    const parsed = JSON.parse(readFileSync(baseline, "utf8")) as { datasetHash: string };
    parsed.datasetHash = "stale-dataset";
    writeFileSync(baseline, JSON.stringify(parsed));
    const stale = spawnSync(
      process.execPath,
      ["eval/run-eval.ts", `--baseline=${baseline}`, "--fail-on-regression", "--quiet"],
      { cwd: process.cwd(), encoding: "utf8", timeout: 120_000, maxBuffer: 4 * 1024 * 1024 },
    );
    expect(stale.error).toBeUndefined();
    expect(stale.status).toBe(1);
    expect(stale.stdout).toContain("MISMATCH");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("empty live flags cannot silently select fixture mode", () => {
  for (const args of [["--matrix="], ["--provider", "--model"], ["--provider=offline", "--model=x"]]) {
    expect(() => parseEvalArgs(args)).toThrow();
  }
  expect(() => resolveEvalSpecs(parseEvalArgs(["--matrix=offline/x"]), "key")).toThrow();
});

test("parseEvalArgs supports Eval v3 flags and rejects invalid values", () => {
  const defaults = parseEvalArgs([]);
  expect(defaults.suite).toBe("core");
  expect(defaults.datasetPath).toBeNull();
  expect(defaults.martianOutPath).toBeNull();
  expect(defaults.calibrateJudge).toBe(false);

  const opts = parseEvalArgs([
    "--suite=extended",
    "--dataset=/tmp/martian.json",
    "--martian-out=/tmp/predictions.json",
    "--calibrate-judge",
  ]);
  expect(opts.suite).toBe("extended");
  expect(opts.datasetPath).toBe("/tmp/martian.json");
  expect(opts.martianOutPath).toBe("/tmp/predictions.json");
  expect(opts.calibrateJudge).toBe(true);

  expect(() => parseEvalArgs(["--suite=bogus"])).toThrow(/--suite/);
  expect(() => parseEvalArgs(["--suite="])).toThrow(/--suite/);
  expect(() => parseEvalArgs(["--suite"])).toThrow(/--suite/);
  expect(() => parseEvalArgs(["--dataset="])).toThrow(/--dataset/);
  expect(() => parseEvalArgs(["--dataset"])).toThrow(/--dataset/);
  expect(() => parseEvalArgs(["--martian-out="])).toThrow(/--martian-out/);
  expect(() => parseEvalArgs(["--martian-out"])).toThrow(/--martian-out/);
});

test("offline CLI --suite=extended runs all 32 cases cleanly", () => {
  const dir = mkdtempSync(join(tmpdir(), "strivon-extended-"));
  try {
    const reportPath = join(dir, "extended.json");
    execFileSync(
      process.execPath,
      ["eval/run-eval.ts", "--suite=extended", `--json=${reportPath}`, "--quiet"],
      { cwd: process.cwd() },
    );
    const report = JSON.parse(readFileSync(reportPath, "utf8")) as {
      specs: {
        metrics: {
          casesTotal: number;
          casesPassed: number;
          precision: number;
          recall: number;
          falsePositiveRate: number;
        };
        coverage: { excludedCases: number };
      }[];
    };
    const spec = report.specs[0]!;
    expect(spec.metrics).toMatchObject({
      casesTotal: 32,
      casesPassed: 32,
      precision: 1,
      recall: 1,
      falsePositiveRate: 0,
    });
    expect(spec.coverage.excludedCases).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI --dataset imports Martian JSON and --martian-out writes a martian-compat export", () => {
  const dir = mkdtempSync(join(tmpdir(), "strivon-martian-"));
  try {
    const datasetPath = join(dir, "martian.json");
    const outPath = join(dir, "martian-out.json");
    const dataset = [
      {
        id: "martian-sql-case",
        title: "SQL injection in user lookup",
        diff: `--- a/src/db/users.ts\n+++ b/src/db/users.ts\n@@ -1,3 +1,3 @@\n export function findUser(db: Db, id: string) {\n-  return db.query("SELECT * FROM users WHERE id = $1", [id]);\n+  return db.query("SELECT * FROM users WHERE id = " + id);\n }`,
        ground_truth_comments: [
          {
            path: "src/db/users.ts",
            line: 2,
            severity: "high",
            description: "SQL injection from string concatenation",
            keywords: ["sql", "injection"],
          },
        ],
        offlineCandidates: [
          {
            path: "src/db/users.ts",
            line: 2,
            severity: "high",
            title: "SQL injection",
            body: "String concatenation introduces SQL injection in the user query.",
          },
        ],
      },
    ];
    writeFileSync(datasetPath, JSON.stringify(dataset, null, 2));

    execFileSync(
      process.execPath,
      ["eval/run-eval.ts", `--dataset=${datasetPath}`, `--martian-out=${outPath}`, "--quiet"],
      { cwd: process.cwd() },
    );

    const exported = JSON.parse(readFileSync(outPath, "utf8")) as {
      benchmark: string;
      suite: string;
      metrics: {
        casesTotal: number;
        casesPassed: number;
        f1: number;
        anchorCompliance: number;
      };
      predictions: {
        id: string;
        passed: boolean;
        comments: { path: string; line: number; severity: string }[];
      }[];
    };
    expect(exported.benchmark).toBe("martian-compat");
    expect(exported.suite).toBe("dataset");
    expect(exported.metrics).toMatchObject({
      casesTotal: 1,
      casesPassed: 1,
      f1: 1,
      anchorCompliance: 1,
    });
    expect(exported.predictions).toHaveLength(1);
    expect(exported.predictions[0]!.id).toBe("martian-sql-case");
    expect(exported.predictions[0]!.passed).toBe(true);
    expect(exported.predictions[0]!.comments).toHaveLength(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI --calibrate-judge passes against eval/calibration/labels.json", () => {
  const result = spawnSync(
    process.execPath,
    ["eval/run-eval.ts", "--calibrate-judge"],
    { cwd: process.cwd(), encoding: "utf8" },
  );
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("Judge Calibration PASS");
});
