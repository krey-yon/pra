import { generateKeyPairSync } from "node:crypto";
import { expect, test, vi } from "vitest";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { Run, Snapshot } from "../execution/contracts.ts";
import { planRuns } from "../execution/admission.ts";
import { createGeneration } from "./generation.ts";
import { createGithub, type Fetch } from "./github.ts";
import { buildChecksSystemPrompt, formatContextPrompt } from "./prompts.ts";
import { parseRepoPolicyYaml } from "./repo-policy.ts";

const policyConfig = {
  port: 7224,
  role: "all" as const,
  autoMigrate: false,
  databaseUrl: "postgres://u:p@localhost/db",
  webhookSecret: undefined,
  featureReview: "manual" as const,
  featureReviewCadence: "once" as const,
  featureDescribe: "manual" as const,
  featureAsk: "manual" as const,
  featureTriage: "off" as const,
  featureVerification: "off" as const,
  featureTitleRewrite: false,
};

test("admission maps manual /checks comments and workflow_run failures to checks runs", () => {
  const issueComment = planRuns(
    "github.com",
    {
      kind: "issue_comment",
      payload: {
        action: "created",
        installationId: 11,
        repositoryOwner: "acme",
        repositoryName: "repo",
        issueNumber: 5,
        commentId: 99,
        commentUserLogin: "alice",
        senderLogin: "alice",
        commentBody: "/checks lint",
        isPullRequest: true,
      },
    },
    policyConfig,
  );
  expect(issueComment).toEqual([
    expect.objectContaining({
      command: "checks",
      prNumber: 5,
      actor: "alice",
      question: "lint",
      dedupeKey: "comment:99:checks",
    }),
  ]);

  const workflowDispatch = {
    kind: "workflow_run",
    payload: {
      action: "completed",
      installationId: 11,
      repositoryOwner: "acme",
      repositoryName: "repo",
      workflowRunId: 77,
      workflowRunName: "CI",
      workflowRunStatus: "completed",
      workflowRunConclusion: "failure",
      headSha: "headsha",
      pullRequestNumbers: [5],
    },
  };
  const runs = planRuns("github.com", workflowDispatch, policyConfig);
  expect(runs).toEqual([
    expect.objectContaining({
      command: "checks",
      prNumber: 5,
      question: "CI workflow failure: CI",
      dedupeKey: "auto:checks:77:5",
    }),
  ]);
  expect(
    planRuns(
      "github.com",
      {
        ...workflowDispatch,
        payload: { ...workflowDispatch.payload, workflowRunConclusion: "success" },
      },
      policyConfig,
    ),
  ).toEqual([]);
});

test("policy parses auto_diagnose_ci and excluded_checks", () => {
  const policy = parseRepoPolicyYaml(
    'auto_diagnose_ci: true\nexcluded_checks:\n  - docs-*\n  - "security-scan"\n',
  );
  expect(policy.autoDiagnoseCi).toBe(true);
  expect(policy.excludedChecks).toEqual(["docs-*", "security-scan"]);
});

test("prompt formats ci_failures with annotations/logs and checks system prompt notes untrusted logs", () => {
  const run: Run = {
    id: "r",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 1,
    command: "checks",
    requestedHead: "head",
    headSha: "head",
    actor: null,
    question: null,
    dedupeKey: "d",
    status: "running",
    output: null,
    attempts: 1,
  };
  const snapshot: Snapshot = {
    headSha: "head",
    baseSha: "base",
    title: "PR",
    body: "",
    state: "open",
    isFork: false,
    draft: false,
    files: [],
    partial: false,
    trustedInstructions: "",
    ciFailures: [
      {
        name: "build",
        conclusion: "failure",
        title: "Build failed",
        summary: "Unit tests failed",
        annotations: ["[src/a.ts:3] Expected 2 received 3"],
        logTail: "Error: test failed",
      },
    ],
  };
  const prompt = formatContextPrompt({ run, snapshot, files: [], budgetBytes: 10_000 });
  expect(prompt.text).toContain("<ci_failures>");
  expect(prompt.text).toContain("### Check: build (failure)");
  expect(prompt.text).toContain("[src/a.ts:3] Expected 2 received 3");
  expect(prompt.text).toContain("Error: test failed");
  expect(buildChecksSystemPrompt(false)).toContain("<ci_failures>");
  expect(buildChecksSystemPrompt(false)).toContain("untrusted log output");
});

test("generation on checks command returns diagnosis markdown without findings", async () => {
  const run: Run = {
    id: "r",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 1,
    command: "checks",
    requestedHead: "head",
    headSha: "head",
    actor: null,
    question: "lint",
    dedupeKey: "d",
    status: "running",
    output: null,
    attempts: 1,
  };
  const snapshot: Snapshot = {
    headSha: "head",
    baseSha: "base",
    title: "PR",
    body: "",
    state: "open",
    isFork: false,
    draft: false,
    files: [],
    partial: false,
    trustedInstructions: "",
    ciFailures: [{ name: "build", conclusion: "failure", logTail: "TypeError: boom" }],
  };
  const complete = vi.fn(async () => {
    return {
      role: "assistant",
      api: "openai-completions",
      provider: "custom",
      model: "fixture-model",
      responseModel: "fixture-model",
      content: [{ type: "text", text: "**Root cause**\nTypeError in changed file" }],
      stopReason: "stop",
      timestamp: Date.now(),
      usage: undefined,
    } as unknown as AssistantMessage;
  });
  const output = await createGeneration(
    {
      provider: "custom",
      modelId: "fixture-model",
      apiKey: "fixture-key",
      api: "openai-completions",
      baseUrl: "http://127.0.0.1:8000/v1",
      contextWindow: 32_000,
      maxTokens: 4096,
    },
    complete,
  ).generate(run, snapshot, AbortSignal.timeout(1000));
  expect(output.body).toContain("TypeError in changed file");
  expect(output.findings).toEqual([]);
  const systemPrompt = (complete.mock.calls[0] as unknown as [unknown, { systemPrompt: string }])[1]
    .systemPrompt;
  expect(systemPrompt).toContain("diagnosing failed CI checks");
});

test("snapshot collects failing check annotations and redacted Actions log tails", async () => {
  const key = generateKeyPairSync("rsa", { modulusLength: 2048 })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString();
  const config = { appId: "123", privateKey: key };
  const fetcher = vi.fn(async (url: string | URL | Request) => {
    const path = String(url).slice("https://api.github.com".length);
    let value: unknown;
    if (path === "/app") value = { id: 123, slug: "fixture-agent" };
    else if (path.endsWith("/access_tokens"))
      value = {
        token: "installation-fixture-token",
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      };
    else if (path.includes("/files?"))
      value = [{ filename: "src/a.ts", patch: "@@ -1 +1 @@\n-old\n+new" }];
    else if (path.includes("/contents/")) value = new Response("", { status: 404 });
    else if (path.includes("/check-runs?per_page=20"))
      value = {
        check_runs: [
          {
            id: 55,
            name: "build",
            status: "completed",
            conclusion: "failure",
            details_url: "https://github.com/acme/repo/actions/runs/1/job/77",
            output: { title: "Build failed", summary: "Unit tests failed" },
          },
        ],
      };
    else if (path.includes("/check-runs/55/annotations"))
      value = [{ path: "src/a.ts", start_line: 3, message: "Expected 2 received 3" }];
    else if (path.includes("/actions/jobs/77/logs"))
      return new Response("Step failed\nToken leak ghp_secretToken123\nError: test failed", {
        status: 200,
      });
    else
      value = {
        number: 2,
        head: { sha: "head", repo: { id: 10 } },
        base: { sha: "base", repo: { id: 10 } },
        title: "Change",
        body: "",
        state: "open",
        draft: false,
        changed_files: 1,
      };
    return value instanceof Response
      ? value
      : new Response(JSON.stringify(value), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
  });
  const gateway = createGithub(config, fetcher as Fetch);
  const run: Run = {
    id: "r",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 2,
    command: "checks",
    requestedHead: "head",
    headSha: "head",
    actor: null,
    question: null,
    dedupeKey: "d",
    status: "running",
    output: null,
    attempts: 1,
  };
  const snapshot = await gateway.snapshot(run, AbortSignal.timeout(1000));
  expect(snapshot.ciFailures).toEqual([
    expect.objectContaining({
      name: "build",
      conclusion: "failure",
      title: "Build failed",
      annotations: ["[src/a.ts:3] Expected 2 received 3"],
    }),
  ]);
  const logTail = snapshot.ciFailures?.[0]?.logTail ?? "";
  expect(logTail).toContain("Error: test failed");
  expect(logTail).not.toContain("ghp_secretToken123");
  expect(logTail).toContain("redacted");
});
