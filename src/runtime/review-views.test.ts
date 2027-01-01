import { expect, test } from "vitest";
import type { Finding, GeneratedOutput, RememberedFinding, RepoPolicy, Run } from "../execution/contracts.ts";
import { buildCheckRunOutcome } from "../execution/orchestrator.ts";
import {
  determineExitCode,
  formatActionOutputs,
  formatStepSummary,
  resolveEffectiveFailOn,
} from "../cli/review.ts";
import { renderLocalOutput } from "../cli/local-scm.ts";
import { fingerprintFinding } from "./memory.ts";
import { DEFAULT_REPO_POLICY, parseRepoPolicyYaml } from "./repo-policy.ts";
import {
  allObservations,
  newInlineNotices,
  partitionCheckAnnotations,
  type ReviewViewDiagnostic,
} from "./review-views.ts";
import { buildSarifLog } from "./sarif-export.ts";
import { computeReviewVerdict } from "./verdict.ts";

const fileFinding: Finding = {
  path: "list.ts",
  line: 11,
  severity: "high",
  confidence: "high",
  body: "Empty result skips reset",
  category: "contract",
  anchorScope: "file",
};

const inlineFinding: Finding = {
  path: "list.ts",
  line: 9,
  severity: "medium",
  confidence: "high",
  body: "Cursor skips next page",
  category: "logic",
};

const strictPolicy: RepoPolicy = {
  ...DEFAULT_REPO_POLICY,
  failOnSeverity: "high",
  failOnSeverityExplicit: true,
};

test("one file-level finding plus one inline finding yields two distinct issues across every output (Probe 1)", () => {
  const output: GeneratedOutput = {
    body: "Review summary",
    findings: [inlineFinding],
    observations: [inlineFinding, fileFinding],
    annotationFindings: [fileFinding],
    partial: false,
    usage: null,
    verdict: computeReviewVerdict({
      findings: [inlineFinding, fileFinding],
      observations: [inlineFinding, fileFinding],
      partial: false,
      policy: strictPolicy,
    }),
  };

  expect(allObservations(output)).toHaveLength(2);
  expect(newInlineNotices(output)).toEqual([inlineFinding]);
  expect(partitionCheckAnnotations(output)).toEqual([fileFinding, inlineFinding]);

  const action = formatActionOutputs(output);
  expect(action["findings-count"]).toBe("2");
  expect(action["high-count"]).toBe("1");
  expect(action["medium-count"]).toBe("1");

  const summary = formatStepSummary(output);
  expect(summary.split(fileFinding.body)).toHaveLength(2);
  expect(summary.split(inlineFinding.body)).toHaveLength(2);

  const check = buildCheckRunOutcome(output, strictPolicy);
  expect(check.annotations).toHaveLength(2);
  expect(check.title).toContain("1 blocking finding (2 total)");

  const sarif = buildSarifLog(output);
  expect(sarif.runs[0].results).toHaveLength(2);

  const text = renderLocalOutput(output);
  expect(text).toContain("Findings (2):");
  expect(text.split(fileFinding.body)).toHaveLength(2);
});

test("single file-level observation yields exactly one count across every surface", () => {
  const output: GeneratedOutput = {
    body: "Review summary",
    findings: [],
    observations: [fileFinding],
    annotationFindings: [fileFinding],
    partial: false,
    usage: null,
    verdict: computeReviewVerdict({
      findings: [fileFinding],
      observations: [fileFinding],
      partial: false,
      policy: strictPolicy,
    }),
  };

  expect(allObservations(output)).toHaveLength(1);
  expect(formatActionOutputs(output)["findings-count"]).toBe("1");
  expect(buildCheckRunOutcome(output, strictPolicy).annotations).toHaveLength(1);
  expect(formatStepSummary(output).split(fileFinding.body)).toHaveLength(2);
  expect(buildSarifLog(output).runs[0].results).toHaveLength(1);
});

test("explicit empty observations stays empty and malformed absent annotations emit a diagnostic", () => {
  const emptyOutput: GeneratedOutput = {
    body: "Clean",
    findings: [inlineFinding],
    observations: [],
    partial: false,
    usage: null,
  };
  expect(allObservations(emptyOutput)).toEqual([]);

  const diagnostics: ReviewViewDiagnostic[] = [];
  const malformed: GeneratedOutput = {
    body: "Malformed",
    findings: [inlineFinding],
    observations: [inlineFinding],
    annotationFindings: [fileFinding],
    partial: false,
    usage: null,
  };
  expect(allObservations(malformed, { onDiagnostic: (d) => diagnostics.push(d) })).toEqual([
    inlineFinding,
  ]);
  expect(diagnostics).toEqual([
    { code: "malformed_annotation_absent_from_observations", missingCount: 1 },
  ]);
});

test("legacy v0 records without observations deduplicate exact matches and keep distinct same-line claims", () => {
  const secondSameLine: Finding = {
    path: "list.ts",
    line: 11,
    severity: "medium",
    confidence: "high",
    body: "Cursor skips next page",
    category: "logic",
  };
  const legacy: GeneratedOutput = {
    body: "Legacy",
    findings: [fileFinding, secondSameLine],
    annotationFindings: [fileFinding],
    partial: false,
    usage: null,
  };
  expect(allObservations(legacy)).toEqual([fileFinding, secondSameLine]);
});

test("resolveEffectiveFailOn honors explicit flag > env > repo policy > command default (Probe 2)", () => {
  const repoNone = parseRepoPolicyYaml("fail_on: none");
  const repoMedium = parseRepoPolicyYaml("fail_on: medium");
  const repoPreset = parseRepoPolicyYaml("extends: [preset:strict]");
  const repoImplicit = parseRepoPolicyYaml("max_findings: 5");

  expect(
    resolveEffectiveFailOn({
      command: "ci",
      failOn: "low",
      failOnExplicit: true,
      env: { STRIVON_FAIL_ON: "high" },
      repoPolicy: repoMedium,
    }),
  ).toEqual({ value: "low", origin: "cli" });

  expect(
    resolveEffectiveFailOn({
      command: "ci",
      failOn: "high",
      failOnExplicit: false,
      env: { STRIVON_FAIL_ON: "none" },
      repoPolicy: repoMedium,
    }),
  ).toEqual({ value: "none", origin: "env" });

  expect(
    resolveEffectiveFailOn({
      command: "ci",
      failOn: "high",
      failOnExplicit: false,
      env: {},
      repoPolicy: repoNone,
    }),
  ).toEqual({ value: "none", origin: "repo_policy" });

  expect(
    resolveEffectiveFailOn({
      command: "ci",
      failOn: "high",
      failOnExplicit: false,
      env: {},
      repoPolicy: repoPreset,
    }),
  ).toEqual({ value: "medium", origin: "repo_policy" });

  expect(
    resolveEffectiveFailOn({
      command: "ci",
      failOn: "high",
      failOnExplicit: false,
      env: {},
      repoPolicy: repoImplicit,
    }),
  ).toEqual({ value: "high", origin: "command_default" });

  expect(
    resolveEffectiveFailOn({
      command: "review",
      env: {},
      repoPolicy: repoImplicit,
    }),
  ).toEqual({ value: "none", origin: "command_default" });

  const highOutput: GeneratedOutput = {
    body: "Found issue",
    findings: [fileFinding],
    observations: [fileFinding],
    partial: false,
    usage: null,
    verdict: computeReviewVerdict({
      findings: [fileFinding],
      observations: [fileFinding],
      partial: false,
      policy: strictPolicy,
    }),
    executionOutcome: "cost_limit_exceeded",
    policyOrigin: "cli",
  };
  expect(formatActionOutputs(highOutput).verdict).toBe("failure");
  expect(formatActionOutputs(highOutput)["execution-outcome"]).toBe("cost_limit_exceeded");
  expect(formatActionOutputs(highOutput)["policy-origin"]).toBe("cli");
  expect(determineExitCode(highOutput, "high")).toBe(1);
});

test("prior-only blocker check title names earlier unresolved issue and deduplicates overlaps (Probe 3)", () => {
  const prior: RememberedFinding = {
    fingerprint: fingerprintFinding(fileFinding.path, fileFinding.body),
    path: fileFinding.path,
    line: fileFinding.line,
    severity: "high",
    body: fileFinding.body,
    status: "open",
    headSha: "abcdef1234567",
    externalCommentId: "42",
  };
  const priorOnly = buildCheckRunOutcome(
    { body: "", findings: [], observations: [], partial: false, usage: null },
    strictPolicy,
    { prFindings: [prior], repoRules: [], inventoryComplete: true },
  );
  expect(priorOnly.conclusion).toBe("failure");
  expect(priorOnly.title).toBe("1 unresolved issue from an earlier push");
  expect(priorOnly.summary).toContain("abcdef1");
  expect(priorOnly.summary).toContain("comment #42");

  const overlapped = buildCheckRunOutcome(
    {
      body: "",
      findings: [fileFinding],
      observations: [fileFinding],
      partial: false,
      usage: null,
    },
    strictPolicy,
    { prFindings: [prior], repoRules: [], inventoryComplete: true },
  );
  expect(overlapped.conclusion).toBe("failure");
  expect(overlapped.title).toBe("1 blocking finding (1 total)");
  expect(overlapped.summary).not.toContain("Unresolved issues from earlier pushes");
});

test("computeReviewVerdict counts canonical observations once even when passed in both fields", () => {
  const verdict = computeReviewVerdict({
    findings: [fileFinding],
    observations: [fileFinding],
    annotationFindings: [fileFinding],
    partial: false,
    policy: strictPolicy,
  });
  expect(verdict.blockingCount).toBe(1);
  expect(verdict.reasons[0]).toContain("1 blocking finding");
});

test("GitHub check run publisher batches 0, 1, 49, 50, and 51 annotations preserving same-line claims", async () => {
  const { generateKeyPairSync } = await import("node:crypto");
  const { createGithub } = await import("./github.ts");
  const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString();
  const run: Run = {
    id: "r-batch",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 1,
    command: "review",
    requestedHead: "head",
    headSha: "head",
    actor: null,
    question: null,
    dedupeKey: "k-batch",
    status: "running",
    output: null,
    attempts: 1,
  };

  for (const count of [0, 1, 49, 50, 51]) {
    const sentAnnotationBatches: Array<Array<{ path: string; start_line: number; message: string }>> =
      [];
    const fetcher = async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target.endsWith("/app")) {
        return new Response(JSON.stringify({ id: 123, slug: "strivon-test" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (target.includes("/access_tokens")) {
        return new Response(
          JSON.stringify({
            token: "ghs_test",
            expires_at: new Date(Date.now() + 3_600_000).toISOString(),
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      }
      if (target.includes("/check-runs")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          output?: { annotations?: Array<{ path: string; start_line: number; message: string }> };
        };
        if (body.output?.annotations) {
          sentAnnotationBatches.push(body.output.annotations);
        }
        return new Response(JSON.stringify({ id: 101 }), {
          status: 201,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("{}", {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const observations: Finding[] = Array.from({ length: count }, (_, idx) => ({
      path: idx < 2 ? "src/same.ts" : `src/f-${idx}.ts`,
      line: idx < 2 ? 10 : idx + 1,
      severity: idx === 0 ? "high" : "medium",
      confidence: "high",
      body: `Issue number ${idx}`,
      category: idx === 1 ? "perf" : "logic",
    }));
    const outcome = buildCheckRunOutcome(
      { body: "Batch", findings: observations, observations, partial: false, usage: null },
      DEFAULT_REPO_POLICY,
    );
    expect(outcome.annotations?.length ?? 0).toBe(count);
    const scm = createGithub({ appId: "123", privateKey }, fetcher as typeof fetch);
    await scm.publishCheckRun!(run, "completed", outcome, AbortSignal.timeout(5_000));
    if (count === 0) {
      expect(sentAnnotationBatches).toEqual([]);
    } else if (count <= 50) {
      expect(sentAnnotationBatches).toHaveLength(1);
      expect(sentAnnotationBatches[0]).toHaveLength(count);
    } else {
      expect(sentAnnotationBatches).toHaveLength(2);
      expect(sentAnnotationBatches[0]).toHaveLength(50);
      expect(sentAnnotationBatches[1]).toHaveLength(count - 50);
      expect(sentAnnotationBatches[0]![0]?.message).toBe("Issue number 0");
      expect(sentAnnotationBatches[0]![1]?.message).toBe("Issue number 1");
      expect(sentAnnotationBatches[1]![0]?.message).toBe("Issue number 50");
    }
  }
});
