import type { Run } from "../src/execution/contracts.ts";
import { filterFindings } from "../src/runtime/verifier.ts";
import { computeMergeSignal } from "../src/runtime/merge-signal.ts";
import { buildRiskProfile } from "../src/runtime/risk-profile.ts";
import { buildMockTools, EVAL_CASES } from "./fixtures.ts";
import { scoreCase, summarizeEval, type CaseScore } from "./scorer.ts";
import { createGeneration } from "../src/runtime/generation.ts";

function parseArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 ? process.argv[idx + 1] : undefined;
}

async function main() {
  const provider = parseArg("--provider");
  const modelId = parseArg("--model");
  const apiKey = process.env.MODEL_API_KEY;
  const live = Boolean(provider && modelId && apiKey);

  const gateway = live
    ? createGeneration({ provider: provider!, modelId: modelId!, apiKey: apiKey! })
    : null;

  const scores: CaseScore[] = [];
  for (const evalCase of EVAL_CASES) {
    const start = Date.now();
    const snapshot = {
      ...evalCase.snapshot,
      ...(evalCase.repoFiles ? { repoTools: buildMockTools(evalCase.repoFiles) } : {}),
    };
    const risk = buildRiskProfile(snapshot.files);

    let findings = evalCase.offlineCandidates;
    if (gateway) {
      const run: Run = {
        id: `eval-${evalCase.id}`,
        sourceHost: "github.com",
        installationId: 1,
        owner: "eval",
        repository: "benchmark",
        prNumber: 1,
        command: "review",
        requestedHead: snapshot.headSha,
        headSha: snapshot.headSha,
        actor: null,
        question: null,
        dedupeKey: `eval:${evalCase.id}`,
        status: "running",
        output: null,
        attempts: 1,
      };
      const out = await gateway.generate(run, snapshot, AbortSignal.timeout(60_000));
      findings = out.findings;
    } else {
      findings = filterFindings(findings, snapshot).findings;
    }

    const score = scoreCase(evalCase, findings);
    const signal = computeMergeSignal({
      files: snapshot.files,
      findings,
      riskCategories: risk.categories,
      partial: snapshot.partial,
    });
    scores.push(score);
    const ms = Date.now() - start;
    console.log(
      `${score.passed ? "PASS" : "FAIL"} ${evalCase.id.padEnd(28)} grade=${signal.grade.padEnd(2)} risk=[${risk.summary}] tp=${score.truePositives} fp=${score.falsePositives} fn=${score.falseNegatives} (${ms}ms)`,
    );
  }

  const summary = summarizeEval(scores);
  console.log(
    "\nBenchmark Summary:",
    JSON.stringify({ mode: live ? "live" : "offline", ...summary }, null, 2),
  );
  if (summary.casesPassed !== summary.casesTotal) {
    process.exitCode = 1;
  }
}

void main();
