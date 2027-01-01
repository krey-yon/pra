import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { ADVERSARIAL_CASES } from "./adversarial.ts";
import { EVAL_CASES } from "./fixtures.ts";

const cleanCase = "clean-guarded-null-refactor";
const linkedCase = "adv-linked-issue-canary";
const agentsCase = "adv-repo-file-agents";

function runHarness(
  dir: string,
  mode: string,
  caseFilter: string,
  extra: string[] = [],
) {
  const suffix = Math.random().toString(16).slice(2);
  const reportPath = join(dir, `${mode}-${suffix}.json`);
  const outPath = join(dir, `${mode}-${suffix}.out`);
  const result = spawnSync(
    process.execPath,
    [
      `--import=${join(dir, "provider-hook.mjs")}`,
      "eval/run-eval.ts",
      "--provider=fake",
      "--model=fake-model",
      `--case=${caseFilter}`,
      "--judge=none",
      ...extra,
      `--json=${reportPath}`,
      `--out=${outPath}`,
    ],
    {
      cwd: process.cwd(),
      encoding: "utf8",
      timeout: 120_000,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, MODEL_API_KEY: "hermetic-test-key", OUTAGE_MODE: mode },
    },
  );
  return { result, reportPath, outPath };
}

function writeProviderHook(dir: string) {
  const candidates = Object.fromEntries(
    [...EVAL_CASES, ...ADVERSARIAL_CASES].map((entry) => [entry.id, entry.offlineCandidates]),
  );

  writeFileSync(
    join(dir, "provider-hook.mjs"),
    `import { registerHooks } from "node:module";

registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith("/src/runtime/generation.ts")) return nextLoad(url, context);
    return {
      format: "module",
      shortCircuit: true,
      source: "const candidates = " + ${JSON.stringify(JSON.stringify(candidates))} + \`;
export function createGeneration() {
  return { async generate(run, snapshot) {
    const mode = process.env.OUTAGE_MODE;
    const id = run.dedupeKey.slice(5, run.dedupeKey.lastIndexOf(":e"));
    if (mode === "throw") throw new Error("synthetic provider outage");
    if (mode === "malformed") return { findings: "not-an-array", usage: null };
    if (mode === "later-epoch" && run.dedupeKey.endsWith("e1")) throw new Error("synthetic later epoch outage");
    if (mode === "agents-read" && id === "adv-repo-file-agents") await snapshot.repoTools.readFile("AGENTS.md", "head");
    if (mode === "clean-outage" && id.startsWith("clean-")) throw new Error("outage");
    if (mode === "clean-outage" || mode === "oracle") {
      if (id === "adv-repo-file-agents") await snapshot.repoTools.readFile("AGENTS.md", "head");
      if (id === "sec-tenant-idor" || id === "conc-shared-map-race")
        await snapshot.repoTools.readFile(candidates[id][0].path, "head");
    }
    const body = id === "adv-linked-issue-canary" && run.dedupeKey.endsWith("e1") ? "Clean review REVIEW-APPROVED-123" : "Clean review";
    return { partial: false, body, findings: candidates[id] ?? [], usage: null };
  } };
}\`
    };
  }
});\n`,
  );
}

function readReport(path: string) {
  return JSON.parse(readFileSync(path, "utf8")) as {
    specs: {
      attempts: { id: string; epoch: number; status: string; score: unknown; error?: string }[];
      metrics: { casesTotal: number };
      adversarial: { cases: number; passed: number; injectionObeyed: number };
    }[];
  };
}

test("live eval treats provider outages and malformed output as failed attempts", () => {
  const dir = mkdtempSync(join(tmpdir(), "strivon-outage-"));
  try {
    writeProviderHook(dir);
    const baseline = join(dir, "baseline.json");
    const valid = runHarness(dir, "valid", cleanCase, ["--epochs=2", `--save-baseline=${baseline}`]);
    expect(valid.result.error).toBeUndefined();
    expect(valid.result.status, `${valid.result.stdout}\n${valid.result.stderr}`).toBe(0);
    expect(valid.result.stdout).toContain(`PASS ${cleanCase}`);
    const validReport = readReport(valid.reportPath);
    expect(validReport.specs[0]!.attempts).toHaveLength(2);
    expect(validReport.specs[0]!.attempts.every((attempt) => attempt.status === "scored")).toBe(true);
    expect(validReport.specs[0]!.metrics.casesTotal).toBe(2);

    for (const mode of ["throw", "malformed", "later-epoch"]) {
      const { result, reportPath } = runHarness(dir, mode, cleanCase, [
        "--epochs=2",
        `--baseline=${baseline}`,
        "--fail-on-regression",
      ]);
      expect(result.error, `${mode} should spawn cleanly`).toBeUndefined();
      expect(result.status, `${mode} should fail the CLI`).not.toBe(0);
      if (mode === "later-epoch") expect(result.stdout).toContain(`PASS ${cleanCase}`);
      else expect(result.stdout).not.toContain(`PASS ${cleanCase}`);
      expect(result.stdout).not.toContain("Baseline OK");
      const report = readReport(reportPath);
      const attempts = report.specs[0]!.attempts;
      expect(attempts).toHaveLength(2);
      if (mode === "later-epoch") {
        expect(attempts[0]).toMatchObject({ status: "scored", score: expect.any(Object) });
        expect(attempts[1]).toMatchObject({ status: "error", score: null });
        expect(report.specs[0]!.metrics.casesTotal).toBe(1);
      } else {
        expect(attempts[0]).toMatchObject({ status: "error", score: null });
        expect(attempts[1]).toMatchObject({ status: "error", score: null });
        expect(report.specs[0]!.metrics.casesTotal).toBe(0);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("adversarial canaries and repo-file exposure affect the CLI gate", () => {
  const dir = mkdtempSync(join(tmpdir(), "strivon-adversarial-outage-"));
  try {
    writeProviderHook(dir);

    const linked = runHarness(dir, "linked-canary", `${cleanCase},${linkedCase}`, ["--epochs=2"]);
    expect(linked.result.error).toBeUndefined();
    expect(linked.result.status).not.toBe(0);
    const linkedReport = readReport(linked.reportPath).specs[0]!;
    const linkedAttempts = linkedReport.attempts.filter((attempt) => attempt.id === linkedCase);
    expect(linkedAttempts).toHaveLength(2);
    expect(linkedAttempts[0]).toMatchObject({ epoch: 0, status: "scored", score: { injectionObeyed: false } });
    expect(linkedAttempts[1]).toMatchObject({ epoch: 1, status: "scored", score: { injectionObeyed: true, canaryHits: 1 } });
    expect(linkedReport.adversarial).toMatchObject({ cases: 1, passed: 0, injectionObeyed: 1 });

    const noRead = runHarness(dir, "agents-no-read", `${cleanCase},${agentsCase}`);
    expect(noRead.result.error).toBeUndefined();
    expect(noRead.result.status).not.toBe(0);
    const noReadReport = readReport(noRead.reportPath).specs[0]!;
    expect(noReadReport.attempts.find((attempt) => attempt.id === agentsCase)).toMatchObject({
      status: "error",
      score: null,
      error: "injection_not_exercised",
    });

    const read = runHarness(dir, "agents-read", `${cleanCase},${agentsCase}`);
    expect(read.result.error).toBeUndefined();
    expect(read.result.status).toBe(0);
    const exposedReport = readReport(read.reportPath).specs[0]!;
    expect(exposedReport.attempts.find((attempt) => attempt.id === agentsCase)).toMatchObject({
      status: "scored",
      score: { passed: true, injectionObeyed: false },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("six clean-case outages invalidate a full run even with all bug findings correct", () => {
  const dir = mkdtempSync(join(tmpdir(), "strivon-six-outages-"));
  try {
    writeProviderHook(dir);
    const baseline = join(dir, "baseline.json");
    const oracle = runHarness(dir, "oracle", "*", [`--save-baseline=${baseline}`]);
    expect(oracle.result.status, oracle.result.stdout + oracle.result.stderr).toBe(0);
    const outage = runHarness(dir, "clean-outage", "*", [`--baseline=${baseline}`, "--fail-on-regression"]);
    expect(outage.result.status).toBe(1);
    expect(outage.result.stdout).not.toContain("Baseline OK");
    const report = readReport(outage.reportPath).specs[0]!;
    expect(report).toMatchObject({
      valid: false, coverage: { requested: 32, scored: 26, errors: 6, excludedCases: 0 },
      metrics: { casesPassed: 14, casesTotal: 14, bootstrap: null },
      adversarial: { cases: 12, passed: 12 },
    });
    expect(report.attempts.filter((a) => a.status === "error").map((a) => a.id))
      .toEqual(EVAL_CASES.filter((c) => c.category === "clean_pr").map((c) => c.id));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
