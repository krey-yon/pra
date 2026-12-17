import { pathToFileURL } from "node:url";
import type { Run } from "../src/execution/contracts.ts";
import { filterFindings } from "../src/runtime/verifier.ts";
import { computeMergeSignal } from "../src/runtime/merge-signal.ts";
import { buildRiskProfile } from "../src/runtime/risk-profile.ts";
import type { ModelUsage } from "../src/execution/contracts.ts";
import { buildMockTools, EVAL_CASES } from "./fixtures.ts";
import { scoreCase, scoreCaseWithRubric, summarizeEval, type CaseScore } from "./scorer.ts";
import {
  computeAnchorCompliance,
  createLeaderboardEntry,
  parseMatrixSpec,
  writeLeaderboard,
  type EvalModelSpec,
  type LeaderboardEntry,
} from "./leaderboard.ts";
import { createGeneration } from "../src/runtime/generation.ts";

function parseArg(flag: string): string | undefined {
  const eq = process.argv.find((arg) => arg.startsWith(`${flag}=`));
  if (eq) return eq.slice(flag.length + 1);
  const idx = process.argv.indexOf(flag);
  return idx !== -1 ? process.argv[idx + 1] : undefined;
}

function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

function addCost(total: number | null, usage: ModelUsage | null): number | null {
  if (!usage || usage.costUsd === null || usage.costUsd === undefined) return total;
  return (total ?? 0) + usage.costUsd;
}

async function main() {
  const matrixRaw = parseArg("--matrix");
  const provider = parseArg("--provider");
  const modelId = parseArg("--model");
  const apiKey = process.env.MODEL_API_KEY;
  const useJudge = hasFlag("--judge");
  const explicitOut = parseArg("--out") ?? parseArg("--leaderboard");

  let specs: EvalModelSpec[];
  if (matrixRaw) {
    if (!apiKey) {
      throw new Error("MODEL_API_KEY is required for --matrix live evaluation.");
    }
    specs = parseMatrixSpec(matrixRaw);
  } else if (provider && modelId && apiKey) {
    specs = [{ provider, modelId }];
  } else {
    specs = [{ provider: "offline", modelId: "offline-candidates" }];
  }
  const live = Boolean(apiKey && specs.some((spec) => spec.provider !== "offline"));
  const entries: LeaderboardEntry[] = [];

  for (const spec of specs) {
    const gateway = live
      ? createGeneration({ provider: spec.provider, modelId: spec.modelId, apiKey: apiKey! })
      : null;
    const scores: CaseScore[] = [];
    let costUsd: number | null = null;
    let inputTokens: number | null = null;
    let outputTokens: number | null = null;
    let anchorComplianceSum = 0;
    let jsonSuccessCount = 0;
    let reflectionCandidates = 0;
    let reflectionKept = 0;

    for (const evalCase of EVAL_CASES) {
      const start = Date.now();
      const traceEvents: { event: string; payload: Record<string, unknown> }[] = [];
      const snapshot = {
        ...evalCase.snapshot,
        ...(evalCase.repoFiles ? { repoTools: buildMockTools(evalCase.repoFiles) } : {}),
        trace: (event: string, payload: Record<string, unknown>) => {
          traceEvents.push({ event, payload });
        },
      };
      const risk = buildRiskProfile(snapshot.files);

      let findings = evalCase.offlineCandidates;
      let jsonOk = true;
      if (gateway) {
        const run: Run = {
          id: `eval-${spec.provider}-${evalCase.id}`,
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
        try {
          const out = await gateway.generate(run, snapshot, AbortSignal.timeout(60_000));
          findings = out.findings;
          costUsd = addCost(costUsd, out.usage);
          if (out.usage?.inputTokens !== null && out.usage?.inputTokens !== undefined) {
            inputTokens = (inputTokens ?? 0) + out.usage.inputTokens;
          }
          if (out.usage?.outputTokens !== null && out.usage?.outputTokens !== undefined) {
            outputTokens = (outputTokens ?? 0) + out.usage.outputTokens;
          }
        } catch {
          jsonOk = false;
          findings = [];
        }
        for (const event of traceEvents) {
          if (event.event !== "verifier_decision") continue;
          const candidates = Number(event.payload.candidates ?? 0);
          const kept = Number(event.payload.kept ?? 0);
          reflectionCandidates += Number.isFinite(candidates) ? candidates : 0;
          reflectionKept += Number.isFinite(kept) ? kept : 0;
        }
      } else {
        findings = filterFindings(findings, snapshot).findings;
      }
      if (jsonOk) jsonSuccessCount++;
      anchorComplianceSum += jsonOk ? computeAnchorCompliance(snapshot, findings) : 0;

      const score = useJudge
        ? scoreCaseWithRubric(evalCase, findings)
        : scoreCase(evalCase, findings);
      const signal = computeMergeSignal({
        files: snapshot.files,
        findings,
        riskCategories: risk.categories,
        partial: snapshot.partial,
      });
      scores.push(score);
      const ms = Date.now() - start;
      const label = live ? ` [${spec.provider}/${spec.modelId}]` : "";
      console.log(
        `${score.passed ? "PASS" : "FAIL"} ${evalCase.id.padEnd(28)} grade=${signal.grade.padEnd(2)} risk=[${risk.summary}] tp=${score.truePositives} fp=${score.falsePositives} fn=${score.falseNegatives} (${ms}ms)${label}`,
      );
    }

    const summary = summarizeEval(scores);
    const entry = createLeaderboardEntry({
      provider: spec.provider,
      modelId: spec.modelId,
      mode: gateway ? "live" : "offline",
      summary,
      costUsd,
      inputTokens,
      outputTokens,
      anchorCompliance: scores.length ? anchorComplianceSum / scores.length : 0,
      jsonCompliance: scores.length ? jsonSuccessCount / scores.length : 0,
      reflectionCandidates,
      reflectionKept,
    });
    entries.push(entry);
    console.log(
      "\nBenchmark Summary:",
      JSON.stringify(
        {
          mode: gateway ? "live" : "offline",
          provider: spec.provider,
          model: spec.modelId,
          ...summary,
          costUsd: entry.costUsd,
          anchorCompliance: entry.anchorCompliance,
          jsonCompliance: entry.jsonCompliance,
          reflectionDelta: entry.reflectionDelta,
        },
        null,
        2,
      ),
    );
  }

  const outPath = explicitOut ?? (matrixRaw || live ? "eval/leaderboard.json" : undefined);
  if (outPath) writeLeaderboard(outPath, entries);
  if (entries.some((entry) => entry.casesPassed !== entry.casesTotal)) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Evaluation failed");
    process.exitCode = 1;
  });
}
