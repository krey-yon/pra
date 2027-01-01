import { expect, test, vi } from "vitest";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type {
  CheckRunOutcome,
  GeneratedOutput,
  MemoryGateway,
  Run,
  RunLease,
  RuntimeDependencies,
  Snapshot,
} from "./contracts.ts";
import { AppError } from "../errors/app-error.ts";
import { loadConfig } from "../config/config.ts";
import { parsePullRequestPayload } from "../github/parse/parse-pull-request.ts";
import { createGeneration } from "../runtime/generation.ts";
import { parseRepoPolicyYaml } from "../runtime/repo-policy.ts";
import { planRuns } from "./admission.ts";
import { PublicationNotSent, PublicationRejected } from "./publication-error.ts";
import { buildCheckRunOutcome, executeRun } from "./orchestrator.ts";
import type { ExecutionStore } from "./store.ts";

function makeStore(initialRun: Run) {
  const run: Run = { ...initialRun };
  const lease: RunLease = { run, token: "lease-1", fence: 1 };
  const statuses: string[] = [];
  let publicationState: {
    id: string;
    runId: string;
    marker: string;
    status: "inflight" | "uncertain" | "acknowledged";
    externalId: string | null;
  } | null = null;
  const store = {
    claimRun: vi.fn(async () => lease),
    renew: vi.fn(async () => true),
    getPublication: vi.fn(async () => publicationState),
    lastCompletedReviewHead: vi.fn(async () => null),
    cancelActiveRuns: vi.fn(async () => 2),
    setHead: vi.fn(async (_l: RunLease, head: string) => {
      run.headSha = head;
    }),
    saveOutput: vi.fn(async (_l: RunLease, output: GeneratedOutput) => {
      run.output = output;
    }),
    finish: vi.fn(async (_l: RunLease, status: Run["status"], code: string) => {
      run.status = status;
      statuses.push(`${status}:${code}`);
    }),
    completeDryRun: vi.fn(async () => {
      run.status = "completed";
      statuses.push("completed:dry_run");
    }),
    preparePublication: vi.fn(async () => {
      publicationState = {
        id: "pub-1",
        runId: run.id,
        marker: "<!-- strivon:run:11111111-1111-4111-8111-111111111111 -->",
        status: "inflight" as const,
        externalId: null,
      };
      return publicationState;
    }),
    acknowledge: vi.fn(async () => {
      if (publicationState) publicationState.status = "acknowledged";
      run.status = "completed";
      statuses.push("completed");
    }),
    releaseRun: vi.fn(async () => {}),
    rejectPublication: vi.fn(async () => {
      publicationState = null;
    }),
    recordReconciliation: vi.fn(async () => {
      if (publicationState) publicationState.status = "uncertain";
      run.status = "reconciling";
      return "scheduled" as const;
    }),
    recordPublicationRejection: vi.fn(async () => {
      publicationState = null;
      run.status = "failed";
      statuses.push("failed:publication_rejected");
    }),
    publicationRetryDue: vi.fn(async () => false),
  } as unknown as ExecutionStore;
  return { store, run, statuses };
}

const baseSnapshot: Snapshot = {
  headSha: "head-1",
  baseSha: "base-1",
  title: "PR",
  body: "",
  state: "open",
  isFork: false,
  draft: false,
  files: [{ path: "src/a.ts", patch: "@@ -1 +1 @@\n+x", changedLines: [1] }],
  partial: false,
  trustedInstructions: "",
  priorReviewComments: [
    { id: 19, author: "strivon[bot]", isBot: true, path: "src/a.ts", line: 1, body: "Flagged" },
    { id: 20, author: "alice", isBot: false, path: "src/a.ts", line: 1, body: "Human thread" },
  ],
};

test("orchestrator wires memory load, feedback fast-path, and review finding recording", async () => {
  const { store, run } = makeStore({
    id: "run-1",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 4,
    command: "review",
    requestedHead: "head-1",
    headSha: null,
    actor: null,
    question: null,
    dedupeKey: "auto:review:head-1",
    status: "queued",
    output: null,
    attempts: 0,
  });

  const memory: MemoryGateway = {
    loadContext: vi.fn(async () => ({
      prFindings: [],
      repoRules: [
        {
          kind: "convention" as const,
          patternKey: "k1",
          ruleText: "Check tenant scoping",
          hitCount: 1,
        },
      ],
    })),
    recordReview: vi.fn(async () => ({ resolvedCount: 0 })),
    applyFeedback: vi.fn(async () => ({ handled: false })),
  };

  let capturedSnapshot: Snapshot | undefined;
  const deps: RuntimeDependencies = {
    memory,
    scm: {
      snapshot: vi.fn(async () => ({ ...baseSnapshot })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "head-1", open: true, isFork: false })),
      publish: vi.fn(async () => "remote-99"),
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
    },
    generation: {
      generate: vi.fn(async (_r, snapshot) => {
        capturedSnapshot = snapshot;
        return {
          body: "Summary",
          findings: [{ path: "src/a.ts", line: 1, body: "Bug", severity: "high" as const }],
          partial: false,
          usage: null,
        };
      }),
    },
  };

  await executeRun(store, "run-1", deps);
  expect(memory.loadContext).toHaveBeenCalledTimes(1);
  expect(capturedSnapshot?.memory?.repoRules[0]?.ruleText).toBe("Check tenant scoping");
  expect(memory.recordReview).toHaveBeenCalledTimes(1);
  expect(run.status).toBe("completed");
});

test("orchestrator fast-handles /remember without invoking LLM and holds non-bot replies", async () => {
  const rememberRun = makeStore({
    id: "run-remember",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 4,
    command: "ask",
    requestedHead: null,
    headSha: null,
    actor: "maintainer",
    question: "/remember Enforce strict origin checks",
    dedupeKey: "comment:5:ask",
    status: "queued",
    output: null,
    attempts: 0,
  });

  const generate = vi.fn(async () => ({
    body: "unused",
    findings: [],
    partial: false,
    usage: null,
  }));
  const publish = vi.fn(async () => "comment-88");

  await executeRun(rememberRun.store, "run-remember", {
    memory: {
      loadContext: vi.fn(async () => ({ prFindings: [], repoRules: [] })),
      recordReview: vi.fn(async () => ({ resolvedCount: 0 })),
      applyFeedback: vi.fn(async () => ({
        handled: true,
        responseBody: "Saved convention.",
      })),
    },
    scm: {
      snapshot: vi.fn(async () => ({ ...baseSnapshot })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "head-1", open: true, isFork: false })),
      publish,
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
    },
    generation: { generate },
  });

  expect(generate).not.toHaveBeenCalled();
  expect(publish).toHaveBeenCalledTimes(1);

  const nonBotReply = makeStore({
    id: "run-nonbot",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 4,
    command: "ask",
    requestedHead: null,
    headSha: null,
    actor: "maintainer",
    question: "Thanks, I'll tweak this variable name.",
    dedupeKey: "review_comment:25:reply",
    replyToCommentId: 20,
    commentPath: "src/a.ts",
    commentLine: 1,
    status: "queued",
    output: null,
    attempts: 0,
  });

  await executeRun(nonBotReply.store, "run-nonbot", {
    scm: {
      snapshot: vi.fn(async () => ({ ...baseSnapshot })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "head-1", open: true, isFork: false })),
      publish: vi.fn(async () => "never"),
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
    },
    generation: { generate },
  });

  expect(nonBotReply.statuses).toContain("held:reply_not_addressed_to_agent");
});

test("orchestrator handles /cancel after permission check and publishes configurable Check Runs", async () => {
  const cancelRun = makeStore({
    id: "run-cancel",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 4,
    command: "ask",
    requestedHead: null,
    headSha: null,
    actor: "maintainer",
    question: "/cancel",
    reviewMode: "cancel",
    dedupeKey: "comment:99:cancel",
    status: "queued",
    output: null,
    attempts: 0,
  });

  const generate = vi.fn(async () => ({
    body: "unused",
    findings: [],
    partial: false,
    usage: null,
  }));
  const publish = vi.fn(async () => "comment-cancel");

  await executeRun(cancelRun.store, "run-cancel", {
    scm: {
      snapshot: vi.fn(async () => ({ ...baseSnapshot })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "head-1", open: true, isFork: false })),
      publish,
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
    },
    generation: { generate },
  });

  expect(generate).not.toHaveBeenCalled();
  expect(cancelRun.run.output?.body).toContain("Cancelled 2 active Strivon runs");
  expect(publish).toHaveBeenCalledTimes(1);

  const reviewRun = makeStore({
    id: "run-check",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 4,
    command: "review",
    requestedHead: "head-2",
    headSha: null,
    actor: null,
    question: null,
    dedupeKey: "auto:review:head-2",
    status: "queued",
    output: null,
    attempts: 0,
  });
  (reviewRun.store.lastCompletedReviewHead as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
    "head-1",
  );

  const publishCheckRun = vi.fn<NonNullable<RuntimeDependencies["scm"]["publishCheckRun"]>>(
    async () => {},
  );
  let seenPrevHead: string | null | undefined;
  await executeRun(reviewRun.store, "run-check", {
    scm: {
      snapshot: vi.fn(async (r: Run): Promise<Snapshot> => {
        seenPrevHead = r.previousReviewedHead;
        return {
          ...baseSnapshot,
          headSha: "head-2",
          repoPolicy: {
            ignorePatterns: [],
            extraInstructions: "",
            maxFindings: 20,
            minSeverity: "low" as const,
            failOnSeverity: "high" as const,
            verifyFindings: true,
            enableSuggestions: true,
          },
        };
      }),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "head-2", open: true, isFork: false })),
      publish: vi.fn(async () => "rev-1"),
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
      publishCheckRun,
    },
    generation: {
      generate: vi.fn(async () => ({
        body: "Review",
        findings: [{ path: "src/a.ts", line: 1, body: "High bug", severity: "high" as const }],
        partial: false,
        usage: null,
      })),
    },
  });

  expect(seenPrevHead).toBe("head-1");
  expect(publishCheckRun).toHaveBeenCalledTimes(2);
  expect(publishCheckRun.mock.calls[0]?.[1]).toBe("in_progress");
  expect(publishCheckRun.mock.calls[1]?.[1]).toBe("completed");
  expect(publishCheckRun.mock.calls[1]?.[2]).toMatchObject({ conclusion: "failure" });

  expect(
    buildCheckRunOutcome(
      {
        body: "Advisory",
        findings: [{ path: "src/a.ts", line: 1, body: "Minor", severity: "low" }],
        partial: false,
        usage: null,
      },
      {
        ignorePatterns: [],
        extraInstructions: "",
        maxFindings: 20,
        minSeverity: "low",
        failOnSeverity: "none",
        verifyFindings: true,
        enableSuggestions: true,
      },
    ).conclusion,
  ).toBe("success");
});

test("fault injection: lease loss before publication blocks write and preserves fence isolation", async () => {
  const { store, statuses } = makeStore({
    id: "run-lease-lost",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 7,
    command: "review",
    requestedHead: "h1",
    headSha: null,
    actor: null,
    question: null,
    dedupeKey: "auto:review:h1",
    status: "queued",
    output: null,
    attempts: 0,
  });
  (store.renew as ReturnType<typeof vi.fn>).mockResolvedValueOnce(false);
  const publish = vi.fn(async () => "never");

  await expect(
    executeRun(store, "run-lease-lost", {
      scm: {
        snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "h1" })),
        canExecute: vi.fn(async () => true),
        currentHead: vi.fn(async () => ({ headSha: "h1", open: true, isFork: false })),
        publish,
        reconcile: vi.fn(async () => ({ kind: "absent" as const })),
      },
      generation: {
        generate: vi.fn(async () => ({
          body: "Summary",
          findings: [],
          partial: false,
          usage: null,
        })),
      },
    }),
  ).rejects.toMatchObject({ code: "lease_lost" });

  expect(publish).not.toHaveBeenCalled();
  expect(statuses).not.toContain("completed");
});

test("fault injection: ambiguous publish transitions to unknown then reconciles without double-posting", async () => {
  const { store, run } = makeStore({
    id: "run-ambig",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 8,
    command: "review",
    requestedHead: "h1",
    headSha: null,
    actor: null,
    question: null,
    dedupeKey: "auto:review:h1",
    status: "queued",
    output: null,
    attempts: 0,
  });

  const generate = vi.fn(async () => ({
    body: "Review",
    findings: [],
    partial: false,
    usage: null,
  }));
  const publish = vi.fn(async () => {
    throw new Error("socket hang up after HTTP request sent");
  });
  const reconcile = vi.fn(async () => ({ kind: "found" as const, externalId: "remote-77" }));

  await expect(
    executeRun(store, "run-ambig", {
      scm: {
        snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "h1" })),
        canExecute: vi.fn(async () => true),
        currentHead: vi.fn(async () => ({ headSha: "h1", open: true, isFork: false })),
        publish,
        reconcile,
      },
      generation: { generate },
    }),
  ).rejects.toBeDefined();

  expect(store.recordReconciliation).toHaveBeenCalledTimes(1);

  (store.getPublication as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
    id: "pub-1",
    runId: run.id,
    marker: "<!-- strivon:run:11111111-1111-4111-8111-111111111111 -->",
    status: "uncertain",
    externalId: null,
  });

  await executeRun(store, "run-ambig", {
    scm: {
      snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "h1" })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "h1", open: true, isFork: false })),
      publish,
      reconcile,
    },
    generation: { generate },
  });

  expect(generate).toHaveBeenCalledTimes(1);
  expect(publish).toHaveBeenCalledTimes(1);
  expect(store.recordReconciliation).toHaveBeenCalledWith(expect.anything(), {
    kind: "found",
    externalId: "remote-77",
  });
});

test("fault injection: a definite remote rejection is recorded instead of reconciled", async () => {
  const { store } = makeStore(testRun("run-rejected"));
  const generate = vi.fn(async () => ({
    body: "Review",
    findings: [],
    partial: false,
    usage: null,
  }));
  const rejection = new PublicationRejected({
    operation: "review_post",
    status: 422,
    reason: "invalid_anchor",
    retry: "never",
    outcome: "invalid_payload",
  });
  const reconcile = vi.fn(async () => ({ kind: "absent" as const }));

  await expect(
    executeRun(store, "run-rejected", {
      scm: {
        snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "h1" })),
        canExecute: vi.fn(async () => true),
        currentHead: vi.fn(async () => ({ headSha: "h1", open: true, isFork: false })),
        publish: vi.fn(async () => {
          throw rejection;
        }),
        reconcile,
      },
      generation: { generate },
    }),
  ).rejects.toBeDefined();

  expect(store.recordPublicationRejection).toHaveBeenCalledWith(expect.anything(), rejection);
  expect(store.recordReconciliation).not.toHaveBeenCalled();
  expect(reconcile).not.toHaveBeenCalled();
});

test("a scheduled delivery retry republishes the same intent without reconciling or regenerating", async () => {
  const { store } = makeStore({
    ...testRun("run-retry"),
    headSha: "h1",
    output: { body: "Saved review", findings: [], partial: false, usage: null },
    status: "prepared",
  });
  (store.getPublication as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
    id: "pub-1",
    runId: "run-retry",
    marker: "<!-- strivon:run:11111111-1111-4111-8111-111111111111 -->",
    status: "inflight",
    externalId: null,
  });
  (store.publicationRetryDue as ReturnType<typeof vi.fn>).mockResolvedValueOnce(true);
  const generate = vi.fn(async () => ({
    body: "unused",
    findings: [],
    partial: false,
    usage: null,
  }));
  const reconcile = vi.fn(async () => ({ kind: "absent" as const }));
  const publish = vi.fn(async () => "remote-retry");

  await executeRun(store, "run-retry", {
    scm: {
      snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "h1" })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "h1", open: true, isFork: false })),
      publish,
      reconcile,
    },
    generation: { generate },
  });

  expect(publish).toHaveBeenCalledTimes(1);
  expect(reconcile).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
  expect(store.acknowledge).toHaveBeenCalledWith(expect.anything(), "remote-retry");
});

function testRun(id: string): Run {
  return {
    id,
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 9,
    command: "review",
    requestedHead: "h1",
    headSha: null,
    actor: null,
    question: null,
    dedupeKey: `auto:review:${id}`,
    status: "queued",
    output: null,
    attempts: 0,
  };
}

test("fault injection: preflight PublicationNotSent, stale head move, permanent vs transient errors", async () => {
  const freshTemplate: Run = {
    id: "run-unsent",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 9,
    command: "review",
    requestedHead: "h1",
    headSha: null,
    actor: null,
    question: null,
    dedupeKey: "auto:review:h1",
    status: "queued",
    output: null,
    attempts: 0,
  };
  const unsent = makeStore(freshTemplate);

  await expect(
    executeRun(unsent.store, "run-unsent", {
      scm: {
        snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "h1" })),
        canExecute: vi.fn(async () => true),
        currentHead: vi.fn(async () => ({ headSha: "h1", open: true, isFork: false })),
        publish: vi.fn(async () => {
          throw new PublicationNotSent("scm_rate_limit");
        }),
        reconcile: vi.fn(async () => ({ kind: "absent" as const })),
      },
      generation: {
        generate: vi.fn(async () => ({
          body: "Summary",
          findings: [],
          partial: false,
          usage: null,
        })),
      },
    }),
  ).rejects.toMatchObject({ code: "publication_not_sent" });
  expect(unsent.store.rejectPublication).toHaveBeenCalledWith(expect.anything(), "scm_rate_limit");

  const stalePub = makeStore({
    ...unsent.run,
    id: "run-stale-pub",
  });
  await executeRun(stalePub.store, "run-stale-pub", {
    scm: {
      snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "h1" })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "h2-moved", open: true, isFork: false })),
      publish: vi.fn(async () => "never"),
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
    },
    generation: {
      generate: vi.fn(async () => ({ body: "Summary", findings: [], partial: false, usage: null })),
    },
  });
  expect(stalePub.statuses).toContain("superseded:publication_head_changed");

  const perm = makeStore({ ...freshTemplate, id: "run-perm" });
  await expect(
    executeRun(perm.store, "run-perm", {
      scm: {
        snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "h1" })),
        canExecute: vi.fn(async () => true),
        currentHead: vi.fn(async () => ({ headSha: "h1", open: true, isFork: false })),
        publish: vi.fn(async () => "never"),
        reconcile: vi.fn(async () => ({ kind: "absent" as const })),
      },
      generation: {
        generate: vi.fn(async () => {
          throw new AppError("model_auth", "bad key");
        }),
      },
    }),
  ).rejects.toMatchObject({ code: "model_auth" });
  expect(perm.statuses).toContain("failed:model_auth");

  const transient = makeStore({ ...freshTemplate, id: "run-trans" });
  await expect(
    executeRun(transient.store, "run-trans", {
      scm: {
        snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "h1" })),
        canExecute: vi.fn(async () => true),
        currentHead: vi.fn(async () => ({ headSha: "h1", open: true, isFork: false })),
        publish: vi.fn(async () => "never"),
        reconcile: vi.fn(async () => ({ kind: "absent" as const })),
      },
      generation: {
        generate: vi.fn(async () => {
          throw new AppError("model_request_failed", "429 upstream");
        }),
      },
    }),
  ).rejects.toMatchObject({ code: "model_request_failed" });
  expect(transient.store.releaseRun).toHaveBeenCalledWith(
    expect.anything(),
    "model_request_failed",
  );
});

test("auto CI checks runs stay held unless repo policy opts in and is not excluded", async () => {
  async function runAuto(policy: Record<string, unknown>) {
    const { store, statuses } = makeStore({
      id: "run-checks",
      sourceHost: "github.com",
      installationId: 1,
      owner: "acme",
      repository: "repo",
      prNumber: 9,
      command: "checks",
      requestedHead: "head-1",
      headSha: null,
      actor: null,
      question: "CI workflow failure: build",
      dedupeKey: "auto:checks:55:9",
      status: "queued",
      output: null,
      attempts: 0,
    });
    const generate = vi.fn(async () => ({
      body: "Diagnosis",
      findings: [],
      partial: false,
      usage: null,
    }));
    const deps: RuntimeDependencies = {
      scm: {
        snapshot: vi.fn(async () => ({ ...baseSnapshot, repoPolicy: policy as never })),
        canExecute: vi.fn(async () => true),
        currentHead: vi.fn(async () => ({ headSha: "head-1", open: true, isFork: false })),
        publish: vi.fn(async () => "c-1"),
        reconcile: vi.fn(async () => ({ kind: "absent" as const })),
      },
      generation: { generate },
    };
    await executeRun(store, "run-checks", deps);
    return { statuses, generate };
  }
  const disabled = await runAuto({});
  expect(disabled.statuses).toContain("held:ci_diagnosis_disabled");
  expect(disabled.generate).not.toHaveBeenCalled();

  const excluded = await runAuto({
    autoDiagnoseCi: true,
    excludedChecks: ["build*"],
    ignorePatterns: [],
    extraInstructions: "",
    maxFindings: 20,
    minSeverity: "low",
    verifyFindings: true,
    enableSuggestions: true,
  });
  expect(excluded.statuses).toContain("held:ci_check_excluded");
  expect(excluded.generate).not.toHaveBeenCalled();

  const allowed = await runAuto({
    autoDiagnoseCi: true,
    excludedChecks: ["docs-*"],
    ignorePatterns: [],
    extraInstructions: "",
    maxFindings: 20,
    minSeverity: "low",
    verifyFindings: true,
    enableSuggestions: true,
  });
  expect(allowed.generate).toHaveBeenCalledTimes(1);
});

test("orchestrator holds a run before generation when the monthly budget cap blocks it", async () => {
  const { store, statuses } = makeStore({
    id: "run-budget",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 12,
    command: "review",
    requestedHead: "head-1",
    headSha: null,
    actor: null,
    question: null,
    dedupeKey: "auto:review:head-1",
    status: "queued",
    output: null,
    attempts: 0,
  });
  (store as unknown as Record<string, unknown>).checkBudgetCap = vi.fn(async () => ({
    allowed: false,
    policy: "hold",
    limitUsd: 10,
    spentUsd: 10,
  }));
  const generate = vi.fn(async () => ({
    body: "Review",
    findings: [],
    partial: false,
    usage: null,
  }));
  await executeRun(store, "run-budget", {
    scm: {
      snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "head-1" })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "head-1", open: true, isFork: false })),
      publish: vi.fn(async () => "rev-1"),
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
    },
    generation: { generate },
  });
  expect(statuses).toContain("held:monthly_budget_exceeded");
  expect(generate).not.toHaveBeenCalled();
});

test("orchestrator fails closed when checkBudgetCap throws", async () => {
  const { store, statuses } = makeStore({
    id: "run-budget-err",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 12,
    command: "review",
    requestedHead: "head-1",
    headSha: null,
    actor: null,
    question: null,
    dedupeKey: "auto:review:head-1",
    status: "queued",
    output: null,
    attempts: 0,
  });
  (store as unknown as Record<string, unknown>).checkBudgetCap = vi.fn(async () => {
    throw new Error("db connection lost");
  });
  const generate = vi.fn(async () => ({
    body: "Review",
    findings: [],
    partial: false,
    usage: null,
  }));
  await executeRun(store, "run-budget-err", {
    scm: {
      snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "head-1" })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "head-1", open: true, isFork: false })),
      publish: vi.fn(async () => "rev-1"),
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
    },
    generation: { generate },
  });
  expect(statuses).toContain("held:budget_check_unavailable");
  expect(generate).not.toHaveBeenCalled();
});

test("orchestrator calls recordReview before linkFindingThread and keeps resolveReviewThreads after recordReview", async () => {
  const { store } = makeStore({
    id: "run-order",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 14,
    command: "review",
    requestedHead: "head-1",
    headSha: null,
    actor: null,
    question: null,
    dedupeKey: "auto:review:head-1",
    status: "queued",
    output: null,
    attempts: 0,
  });

  const order: string[] = [];
  const memory: MemoryGateway = {
    loadContext: vi.fn(async () => ({ prFindings: [], repoRules: [] })),
    recordReview: vi.fn(async () => {
      order.push("recordReview");
      return {
        resolvedCount: 1,
        resolvedFindings: [
          {
            fingerprint: "fp-old",
            path: "src/old.ts",
            line: 2,
            severity: "low" as const,
            body: "Old issue",
            status: "resolved" as const,
            headSha: "head-0",
            threadNodeId: "PRRT_old",
          },
        ],
      };
    }),
    linkFindingThread: vi.fn(async () => {
      order.push("linkFindingThread");
    }),
    applyFeedback: vi.fn(async () => ({ handled: false })),
  };

  await executeRun(store, "run-order", {
    memory,
    scm: {
      snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "head-1" })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "head-1", open: true, isFork: false })),
      publish: vi.fn(async () => "rev-order"),
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
      listBotReviewThreads: vi.fn(async () => [
        {
          threadNodeId: "PRRT_1",
          commentId: "101",
          path: "src/a.ts",
          line: 1,
          isResolved: false,
          body: "Bug",
        },
      ]),
      resolveReviewThreads: vi.fn(async () => {
        order.push("resolveReviewThreads");
        return 1;
      }),
    },
    generation: {
      generate: vi.fn(async () => ({
        body: "Summary",
        findings: [{ path: "src/a.ts", line: 1, body: "Bug", severity: "high" as const }],
        partial: false,
        usage: null,
      })),
    },
  });

  expect(order.indexOf("recordReview")).toBe(0);
  expect(order.indexOf("resolveReviewThreads")).toBeGreaterThan(order.indexOf("recordReview"));
  expect(order.indexOf("linkFindingThread")).toBeGreaterThan(order.indexOf("recordReview"));
});

test("executeRun rejects off-by-2 line under exact anchoring and repairs it via 1-turn repair", async () => {
  const { store, run } = makeStore({
    id: "run-repair",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 10,
    command: "review",
    requestedHead: "head-1",
    headSha: null,
    actor: null,
    question: null,
    dedupeKey: "auto:review:head-1",
    status: "queued",
    output: null,
    attempts: 0,
  });

  const makeAssistant = (text: string): AssistantMessage =>
    ({
      role: "assistant",
      api: "openai-completions",
      provider: "custom",
      model: "fixture-model",
      responseModel: "fixture-model",
      content: [{ type: "text", text }],
      stopReason: "stop",
      timestamp: Date.now(),
      usage: {
        input: 40,
        output: 15,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 55,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    }) as AssistantMessage;

  let turn = 0;
  const complete = vi.fn(async () => {
    turn++;
    if (turn === 1) {
      return makeAssistant(
        JSON.stringify({
          summary: "Initial review",
          findings: [
            {
              path: "src/a.ts",
              line: 13,
              body: "Token check skips signature validation",
              severity: "high",
            },
          ],
        }),
      );
    }
    return makeAssistant(
      JSON.stringify({
        summary: "Repaired review",
        findings: [
          {
            path: "src/a.ts",
            line: 11,
            body: "Token check skips signature validation",
            severity: "high",
          },
        ],
      }),
    );
  });

  const generation = createGeneration(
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
  );

  const publish = vi.fn(async () => "remote-101");
  await executeRun(store, "run-repair", {
    scm: {
      snapshot: vi.fn(async () => ({
        ...baseSnapshot,
        repoPolicy: {
          ignorePatterns: [],
          extraInstructions: "",
          maxFindings: 20,
          minSeverity: "low" as const,
          failOnSeverity: "high" as const,
          verifyFindings: false,
          enableSuggestions: true,
        },
        files: [
          {
            path: "src/a.ts",
            patch: "@@ -10,2 +10,2 @@\n context()\n+verifyToken()",
            changedLines: [11],
            hunkRightLines: [10, 11],
          },
        ],
        priorReviewComments: [],
      })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "head-1", open: true, isFork: false })),
      publish,
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
    },
    generation,
  });

  expect(complete).toHaveBeenCalledTimes(2);
  expect(publish).toHaveBeenCalledTimes(1);
  const publishedOutput = (publish.mock.calls[0] as unknown as [Run, GeneratedOutput])[1];
  expect(publishedOutput.findings).toEqual([
    {
      path: "src/a.ts",
      line: 11,
      body: "Token check skips signature validation",
      severity: "high",
    },
  ]);
  expect(run.status).toBe("completed");
});

test("enforces policy admission filters on automatic runs and respects skipDrafts=false", async () => {
  const autoRunBase: Run = {
    id: "run-policy",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 11,
    command: "review",
    requestedHead: "head-1",
    headSha: null,
    actor: null,
    question: null,
    dedupeKey: "auto:review:head-1",
    status: "queued",
    output: null,
    attempts: 0,
  };
  const basePolicy = {
    ignorePatterns: [],
    extraInstructions: "",
    maxFindings: 20,
    minSeverity: "low" as const,
    verifyFindings: true,
    enableSuggestions: true,
  };

  for (const scenario of [
    {
      name: "ignored author",
      snapshot: {
        ...baseSnapshot,
        authorLogin: "Renovate[bot]",
        repoPolicy: { ...basePolicy, ignoreAuthors: ["renovate[bot]"] },
      },
      expectedStatus: "held:policy_ignored_author",
    },
    {
      name: "ignored label",
      snapshot: {
        ...baseSnapshot,
        labels: ["bug", "Skip-Review"],
        repoPolicy: { ...basePolicy, ignoreLabels: ["skip-review"] },
      },
      expectedStatus: "held:policy_ignored_label",
    },
    {
      name: "excluded branch",
      snapshot: {
        ...baseSnapshot,
        baseBranch: "develop",
        repoPolicy: { ...basePolicy, targetBranches: ["main", "release/*"] },
      },
      expectedStatus: "held:policy_excluded_branch",
    },
  ]) {
    const state = makeStore({ ...autoRunBase, id: `run-${scenario.name}` });
    const generate = vi.fn();
    await executeRun(state.store, state.run.id, {
      scm: {
        snapshot: vi.fn(async () => scenario.snapshot),
        canExecute: vi.fn(async () => true),
        currentHead: vi.fn(async () => ({ headSha: "head-1", open: true, isFork: false })),
        publish: vi.fn(async () => "never"),
        reconcile: vi.fn(async () => ({ kind: "absent" as const })),
      },
      generation: { generate },
    });
    expect(state.statuses).toContain(scenario.expectedStatus);
    expect(generate).not.toHaveBeenCalled();
  }

  // Manual runs bypass automatic admission filters and skipDrafts: false allows drafts.
  const manualOnDraft = makeStore({
    ...autoRunBase,
    id: "run-manual-draft",
    actor: "maintainer",
    dedupeKey: "comment:100:review",
  });
  const publish = vi.fn(async () => "rev-manual");
  await executeRun(manualOnDraft.store, manualOnDraft.run.id, {
    scm: {
      snapshot: vi.fn(async () => ({
        ...baseSnapshot,
        draft: true,
        authorLogin: "renovate[bot]",
        labels: ["skip-review"],
        baseBranch: "develop",
        repoPolicy: {
          ...basePolicy,
          skipDrafts: false,
          ignoreAuthors: ["renovate[bot]"],
          ignoreLabels: ["skip-review"],
          targetBranches: ["main"],
        },
      })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "head-1", open: true, isFork: false })),
      publish,
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
    },
    generation: {
      generate: vi.fn(async () => ({
        body: "Manual review",
        findings: [],
        partial: false,
        usage: null,
      })),
    },
  });
  expect(publish).toHaveBeenCalledTimes(1);
  expect(manualOnDraft.run.status).toBe("completed");
});

test("dry_run saves output to store without publishing to GitHub, creating check runs, or recording memory", async () => {
  const { store, run, statuses } = makeStore({
    id: "run-dry",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 12,
    command: "review",
    requestedHead: "head-1",
    headSha: null,
    actor: null,
    question: null,
    dedupeKey: "auto:review:head-1",
    status: "queued",
    output: null,
    attempts: 0,
  });

  const publish = vi.fn(async () => "never");
  const publishCheckRun = vi.fn<
    (
      run: Run,
      status: "in_progress" | "completed",
      outcome?: CheckRunOutcome,
      signal?: AbortSignal,
    ) => Promise<void>
  >(async () => {});
  const recordReview = vi.fn(async () => ({ resolvedCount: 0 }));

  await executeRun(store, "run-dry", {
    memory: {
      loadContext: vi.fn(async () => ({ prFindings: [], repoRules: [] })),
      recordReview,
      applyFeedback: vi.fn(async () => ({ handled: false })),
    },
    scm: {
      snapshot: vi.fn(async () => ({
        ...baseSnapshot,
        baseBranch: "main",
        repoPolicy: {
          ignorePatterns: [],
          targetBranches: ["main"],
          dryRun: true,
          extraInstructions: "",
          maxFindings: 20,
          minSeverity: "low" as const,
          verifyFindings: true,
          enableSuggestions: true,
        },
      })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "head-1", open: true, isFork: false })),
      publish,
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
      publishCheckRun,
    },
    generation: {
      generate: vi.fn(async () => ({
        body: "Dry run summary",
        findings: [{ path: "src/a.ts", line: 1, body: "Potential issue", severity: "medium" as const }],
        partial: false,
        usage: null,
      })),
    },
  });

  expect(run.status).toBe("completed");
  expect(run.output?.dryRun).toBe(true);
  expect(run.output?.findings).toHaveLength(1);
  expect(statuses).toContain("completed:dry_run");
  expect(store.completeDryRun).toHaveBeenCalledTimes(1);
  expect(store.preparePublication).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
  expect(publishCheckRun).not.toHaveBeenCalled();
  expect(recordReview).not.toHaveBeenCalled();
});

test("webhook-to-orchestrator flow skips draft/bot payloads, enforces policy holds, and completes dry_run without GitHub mutations", async () => {
  const config = loadConfig({
    DATABASE_URL: "postgres://fixture@localhost/fixture",
    WEBHOOK_SECRET: "fixture",
    FEATURE_DESCRIBE: "off",
  });

  const makeWebhookBody = (overrides: Record<string, unknown> = {}) =>
    Buffer.from(
      JSON.stringify({
        action: "opened",
        installation: { id: 1 },
        repository: {
          full_name: "acme/repo",
          owner: { login: "acme" },
          name: "repo",
        },
        pull_request: {
          number: 42,
          title: "Improve parser",
          state: "open",
          draft: false,
          user: { login: "alice", type: "User" },
          labels: [],
          head: { sha: "head-42", ref: "feat/x" },
          base: { sha: "base-42", ref: "main" },
          ...overrides,
        },
        sender: { login: "alice" },
      }),
    );

  // 1. Draft PR and Bot PR are skipped at admission before queueing or fetching snapshots.
  const draftPayload = parsePullRequestPayload(makeWebhookBody({ draft: true }));
  expect(planRuns("github.com", { kind: "pull_request", payload: draftPayload }, config)).toEqual(
    [],
  );

  const botPayload = parsePullRequestPayload(
    makeWebhookBody({ user: { login: "dependabot[bot]", type: "Bot" } }),
  );
  expect(planRuns("github.com", { kind: "pull_request", payload: botPayload }, config)).toEqual([]);

  // 2. Policy filters hold matching runs without calling generation or GitHub writes.
  const policyFromYaml = parseRepoPolicyYaml(`
ignore_authors: [contractor-ci]
ignore_labels: [skip-review]
target_branches:
  - main
  - release/*
dry_run: true
`);

  const eligiblePayload = parsePullRequestPayload(
    makeWebhookBody({
      user: { login: "alice", type: "User" },
      labels: [{ name: "enhancement" }],
      base: { sha: "base-42", ref: "develop" },
    }),
  );
  const excludedBranchInputs = planRuns(
    "github.com",
    { kind: "pull_request", payload: eligiblePayload },
    config,
  );
  expect(excludedBranchInputs).toHaveLength(1);

  const excludedBranchStore = makeStore({
    ...excludedBranchInputs[0]!,
    id: "run-e2e-branch",
    status: "queued",
    headSha: null,
    output: null,
    attempts: 0,
  });
  const branchGenerate = vi.fn();
  await executeRun(excludedBranchStore.store, "run-e2e-branch", {
    scm: {
      snapshot: vi.fn(async () => ({
        ...baseSnapshot,
        headSha: eligiblePayload.headSha,
        baseSha: eligiblePayload.baseSha,
        baseBranch: eligiblePayload.baseRef,
        authorLogin: eligiblePayload.authorLogin,
        authorType: eligiblePayload.authorType,
        labels: eligiblePayload.labels,
        repoPolicy: policyFromYaml,
      })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "head-42", open: true, isFork: false })),
      publish: vi.fn(async () => "never"),
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
    },
    generation: { generate: branchGenerate },
  });
  expect(excludedBranchStore.statuses).toContain("held:policy_excluded_branch");
  expect(branchGenerate).not.toHaveBeenCalled();

  const labeledPayload = parsePullRequestPayload(
    makeWebhookBody({
      labels: [{ name: "skip-review" }],
      base: { sha: "base-42", ref: "main" },
    }),
  );
  const labeledInputs = planRuns(
    "github.com",
    { kind: "pull_request", payload: labeledPayload },
    config,
  );
  const labeledStore = makeStore({
    ...labeledInputs[0]!,
    id: "run-e2e-label",
    status: "queued",
    headSha: null,
    output: null,
    attempts: 0,
  });
  await executeRun(labeledStore.store, "run-e2e-label", {
    scm: {
      snapshot: vi.fn(async () => ({
        ...baseSnapshot,
        headSha: labeledPayload.headSha,
        baseSha: labeledPayload.baseSha,
        baseBranch: labeledPayload.baseRef,
        authorLogin: labeledPayload.authorLogin,
        labels: labeledPayload.labels,
        repoPolicy: policyFromYaml,
      })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "head-42", open: true, isFork: false })),
      publish: vi.fn(async () => "never"),
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
    },
    generation: { generate: branchGenerate },
  });
  expect(labeledStore.statuses).toContain("held:policy_ignored_label");
  expect(branchGenerate).not.toHaveBeenCalled();

  // 3. Eligible PR with dry_run: true generates and persists output with zero GitHub mutations.
  const dryPayload = parsePullRequestPayload(
    makeWebhookBody({
      user: { login: "alice", type: "User" },
      labels: [{ name: "ready" }],
      base: { sha: "base-42", ref: "release/v2" },
    }),
  );
  const dryInputs = planRuns("github.com", { kind: "pull_request", payload: dryPayload }, config);
  expect(dryInputs).toHaveLength(1);
  const dryStore = makeStore({
    ...dryInputs[0]!,
    id: "run-e2e-dry",
    status: "queued",
    headSha: null,
    output: null,
    attempts: 0,
  });
  const publish = vi.fn(async () => "never");
  const publishCheckRun = vi.fn<
    (
      run: Run,
      status: "in_progress" | "completed",
      outcome?: CheckRunOutcome,
      signal?: AbortSignal,
    ) => Promise<void>
  >(async () => {});

  await executeRun(dryStore.store, "run-e2e-dry", {
    scm: {
      snapshot: vi.fn(async () => ({
        ...baseSnapshot,
        headSha: dryPayload.headSha,
        baseSha: dryPayload.baseSha,
        baseBranch: dryPayload.baseRef,
        authorLogin: dryPayload.authorLogin,
        authorType: dryPayload.authorType,
        labels: dryPayload.labels,
        repoPolicy: policyFromYaml,
      })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "head-42", open: true, isFork: false })),
      publish,
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
      publishCheckRun,
    },
    generation: {
      generate: vi.fn(async () => ({
        body: "E2E dry run review",
        findings: [{ path: "src/a.ts", line: 1, body: "Note", severity: "low" as const }],
        partial: false,
        usage: null,
      })),
    },
  });

  expect(dryStore.run.status).toBe("completed");
  expect(dryStore.run.output).toMatchObject({
    dryRun: true,
    body: "E2E dry run review",
  });
  expect(dryStore.statuses).toContain("completed:dry_run");
  expect(dryStore.store.preparePublication).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
  expect(publishCheckRun).not.toHaveBeenCalled();
});

test("hygiene bypass keyword is opt-in: unconfigured repos ignore #trivial while explicit bypass_keyword holds automated review", async () => {
  const autoRun: Run = {
    id: "run-trivial-auto",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 20,
    command: "review",
    requestedHead: "head-1",
    headSha: null,
    actor: null,
    question: null,
    dedupeKey: "auto:review:head-1",
    status: "queued",
    output: null,
    attempts: 0,
  };
  const explicitBypassPolicy = parseRepoPolicyYaml('hygiene:\n  bypass_keyword: "#trivial"');

  // 1. Unconfigured repo ignores #trivial in PR title so untrusted authors cannot skip review
  const unconfigured = makeStore({
    ...autoRun,
    id: "run-trivial-unconfigured",
  });
  const unconfiguredGenerate = vi.fn(async () => ({
    body: "Reviewed despite #trivial",
    findings: [],
    partial: false,
    usage: null,
  }));
  await executeRun(unconfigured.store, "run-trivial-unconfigured", {
    scm: {
      snapshot: vi.fn(async () => ({
        ...baseSnapshot,
        title: "docs: #trivial typo fix",
      })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "head-1", open: true, isFork: false })),
      publish: vi.fn(async () => "rev-unconfigured"),
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
    },
    generation: { generate: unconfiguredGenerate },
  });
  expect(unconfiguredGenerate).toHaveBeenCalledTimes(1);
  expect(unconfigured.statuses).toContain("completed");

  // 2. Automated run with explicitly configured #trivial holds before generation or check run
  const autoBypass = makeStore(autoRun);
  const bypassGenerate = vi.fn();
  const bypassCheckRun = vi.fn(async () => {});
  await executeRun(autoBypass.store, autoRun.id, {
    scm: {
      snapshot: vi.fn(async () => ({
        ...baseSnapshot,
        title: "docs: #trivial typo fix",
        repoPolicy: explicitBypassPolicy,
      })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "head-1", open: true, isFork: false })),
      publish: vi.fn(async () => "never"),
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
      publishCheckRun: bypassCheckRun,
    },
    generation: { generate: bypassGenerate },
  });
  expect(autoBypass.statuses).toContain("held:policy_bypass_keyword");
  expect(bypassGenerate).not.toHaveBeenCalled();
  expect(bypassCheckRun).not.toHaveBeenCalled();

  // 3. Manual /review (actor !== null) still runs despite configured #trivial
  const manualBypass = makeStore({
    ...autoRun,
    id: "run-trivial-manual",
    actor: "alice",
    dedupeKey: "manual:review:head-1",
  });
  const manualGenerate = vi.fn(async () => ({
    body: "Manual review ran",
    findings: [],
    partial: false,
    usage: null,
  }));
  await executeRun(manualBypass.store, "run-trivial-manual", {
    scm: {
      snapshot: vi.fn(async () => ({
        ...baseSnapshot,
        title: "docs: #trivial typo fix",
        repoPolicy: explicitBypassPolicy,
      })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "head-1", open: true, isFork: false })),
      publish: vi.fn(async () => "rev-manual"),
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
    },
    generation: { generate: manualGenerate },
  });
  expect(manualGenerate).toHaveBeenCalledTimes(1);
  expect(manualBypass.statuses).toContain("completed");

  // 4. bypass_keyword: none disables #trivial hold for automated runs
  const disabledBypass = makeStore({
    ...autoRun,
    id: "run-trivial-disabled",
  });
  const disabledGenerate = vi.fn(async () => ({
    body: "Reviewed despite #trivial",
    findings: [],
    partial: false,
    usage: null,
  }));
  await executeRun(disabledBypass.store, "run-trivial-disabled", {
    scm: {
      snapshot: vi.fn(async () => ({
        ...baseSnapshot,
        title: "docs: #trivial typo fix",
        repoPolicy: parseRepoPolicyYaml("hygiene:\n  bypass_keyword: none"),
      })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "head-1", open: true, isFork: false })),
      publish: vi.fn(async () => "rev-disabled"),
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
    },
    generation: { generate: disabledGenerate },
  });
  expect(disabledGenerate).toHaveBeenCalledTimes(1);
  expect(disabledBypass.statuses).toContain("completed");
});

test("orchestrator wires snapshot trace sink into recordRunEvent for stage events", async () => {
  const { store } = makeStore({
    id: "run-trace",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 13,
    command: "review",
    requestedHead: "head-1",
    headSha: null,
    actor: null,
    question: null,
    dedupeKey: "auto:review:head-1",
    status: "queued",
    output: null,
    attempts: 0,
  });
  const events: { event: string; payload: Record<string, unknown> }[] = [];
  const generate = vi.fn(async (_run, snapshot) => {
    snapshot.trace?.("agent_turn", { turn: 0, stopReason: "stop", latencyMs: 5 });
    return {
      body: "Review",
      findings: [],
      partial: false,
      usage: null,
    };
  });
  await executeRun(store, "run-trace", {
    scm: {
      snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "head-1" })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "head-1", open: true, isFork: false })),
      publish: vi.fn(async () => "rev-1"),
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
    },
    generation: { generate },
    recordRunEvent: vi.fn(
      async (_runId: string, event: string, payload: Record<string, unknown>) => {
        events.push({ event, payload });
      },
    ),
  });
  expect(events.map((entry) => entry.event)).toEqual([
    "stage_completed",
    "agent_turn",
    "stage_completed",
    "stage_completed",
  ]);
  expect(events[0]?.payload).toMatchObject({ stage: "context" });
  expect(events[2]?.payload).toMatchObject({ stage: "generation" });
  expect(events[3]?.payload).toMatchObject({ stage: "publication" });
});

test("fork PRs stay held until approval policy allows them", async () => {
  async function runFork(overrides: {
    approvedBy?: string;
    actor?: string;
    policyMode?: "forks" | "none" | "all";
    isFork?: boolean;
    dedupeKey?: string;
  }) {
    const { store, statuses } = makeStore({
      id: "run-fork",
      sourceHost: "github.com",
      installationId: 1,
      owner: "acme",
      repository: "repo",
      prNumber: 15,
      command: "review",
      requestedHead: "head-1",
      headSha: null,
      actor: overrides.actor ?? null,
      question: null,
      dedupeKey: overrides.dedupeKey ?? "auto:review:head-1",
      status: "queued",
      output: null,
      attempts: 0,
      ...(overrides.approvedBy ? { approvedBy: overrides.approvedBy } : {}),
    });
    const forkMode = vi.fn(async () => "forks" as const);
    (store as unknown as Record<string, unknown>).repositoryApprovalMode = forkMode;
    const recordForkApproval = vi.fn(async () => {});
    (store as unknown as Record<string, unknown>).recordForkApproval = recordForkApproval;
    const generate = vi.fn(async () => ({
      body: "Review",
      findings: [],
      partial: false,
      usage: null,
    }));
    const publish = vi.fn(async () => "rev-1");
    await executeRun(store, "run-fork", {
      scm: {
        snapshot: vi.fn(async () => ({
          ...baseSnapshot,
          headSha: "head-1",
          isFork: overrides.isFork ?? true,
          ...(overrides.policyMode
            ? { repoPolicy: { approvalMode: overrides.policyMode } as never }
            : {}),
        })),
        canExecute: vi.fn(async () => true),
        currentHead: vi.fn(async () => ({
          headSha: "head-1",
          open: true,
          isFork: overrides.isFork ?? true,
        })),
        publish,
        reconcile: vi.fn(async () => ({ kind: "absent" as const })),
      },
      generation: { generate },
    });
    return { statuses, generate, publish, forkMode, recordForkApproval };
  }

  const held = await runFork({});
  expect(held.statuses).toContain("held:approval_required");
  expect(held.generate).not.toHaveBeenCalled();

  const approved = await runFork({ approvedBy: "alice" });
  expect(approved.publish).toHaveBeenCalledTimes(1);
  expect(approved.generate).toHaveBeenCalledTimes(1);

  const openForks = await runFork({ policyMode: "none" });
  expect(openForks.publish).toHaveBeenCalledTimes(1);
  expect(openForks.forkMode).not.toHaveBeenCalled();

  const allMode = await runFork({ policyMode: "all", isFork: false });
  expect(allMode.statuses).toContain("held:approval_required");
  expect(allMode.generate).not.toHaveBeenCalled();

  const collaborator = await runFork({
    actor: "alice",
    dedupeKey: "comment:55:review",
  });
  expect(collaborator.recordForkApproval).toHaveBeenCalledWith("run-fork", "alice");
  expect(collaborator.publish).toHaveBeenCalledTimes(1);
});

test("failed hygiene gates force Check Run conclusion to failure even with zero findings and failOnSeverity none", async () => {
  const policy = parseRepoPolicyYaml(`
fail_on: none
hygiene:
  require_lockfile_sync: true
`);

  const failingStore = makeStore({
    id: "run-hygiene-fail",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 21,
    command: "review",
    requestedHead: "head-1",
    headSha: null,
    actor: null,
    question: null,
    dedupeKey: "auto:review:head-1",
    status: "queued",
    output: null,
    attempts: 0,
  });
  const publishCheckRun = vi.fn<
    (
      run: Run,
      status: "in_progress" | "completed",
      outcome?: CheckRunOutcome,
      signal?: AbortSignal,
    ) => Promise<void>
  >(async () => {});

  await executeRun(failingStore.store, "run-hygiene-fail", {
    scm: {
      snapshot: vi.fn(async () => ({
        ...baseSnapshot,
        files: [{ path: "package.json", patch: '+  "zod": "^3.0.0"', changedLines: [5] }],
        skippedFiles: [],
        repoPolicy: policy,
      })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "head-1", open: true, isFork: false })),
      publish: vi.fn(async () => "rev-hygiene-fail"),
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
      publishCheckRun,
    },
    generation: {
      generate: vi.fn(async () => ({
        body: "Looks clean otherwise.",
        findings: [],
        partial: false,
        usage: null,
      })),
    },
  });

  expect(failingStore.run.output?.hygiene?.failedCount).toBe(1);
  expect(publishCheckRun).toHaveBeenCalledTimes(2);
  const outcome = publishCheckRun.mock.calls[1]?.[2];
  expect(outcome).toMatchObject({ conclusion: "failure" });
  expect(outcome?.title).toContain("1 hygiene gate failure");
  expect(outcome?.summary).toContain("package.json");

  const passingOutcome = buildCheckRunOutcome(
    {
      body: "Clean",
      findings: [],
      partial: false,
      usage: null,
      hygiene: {
        checks: [
          {
            id: "lockfile_sync",
            label: "Lockfile sync",
            status: "pass",
            detail: "Manifests and lockfiles are in sync",
          },
        ],
        failedCount: 0,
        warnCount: 0,
        bypassed: false,
      },
    },
    policy,
  );
  expect(passingOutcome.conclusion).toBe("success");
});

test("orchestrator persists checkRunId and closes Check Run on failed, held, and superseded exits", async () => {
  // 1. Permanent failure (model_auth) closes Check Run as failure
  const failed = makeStore(testRun("run-cr-fail"));
  const setCheckRunIdFail = vi.fn(async (_l: RunLease, id: string) => {
    failed.run.checkRunId = id;
  });
  (failed.store as unknown as Record<string, unknown>).setCheckRunId = setCheckRunIdFail;
  const publishCheckRunFail = vi.fn<NonNullable<RuntimeDependencies["scm"]["publishCheckRun"]>>(
    async (_run, status) => (status === "in_progress" ? "cr-fail-1" : undefined),
  );
  await expect(
    executeRun(failed.store, "run-cr-fail", {
      scm: {
        snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "h1" })),
        canExecute: vi.fn(async () => true),
        currentHead: vi.fn(async () => ({ headSha: "h1", open: true, isFork: false })),
        publish: vi.fn(async () => "never"),
        reconcile: vi.fn(async () => ({ kind: "absent" as const })),
        publishCheckRun: publishCheckRunFail,
      },
      generation: {
        generate: vi.fn(async () => {
          throw new AppError("model_auth", "bad key");
        }),
      },
    }),
  ).rejects.toMatchObject({ code: "model_auth" });
  expect(setCheckRunIdFail).toHaveBeenCalledWith(expect.anything(), "cr-fail-1");
  expect(publishCheckRunFail).toHaveBeenCalledTimes(2);
  expect(publishCheckRunFail.mock.calls[1]?.[1]).toBe("completed");
  expect(publishCheckRunFail.mock.calls[1]?.[2]).toMatchObject({ conclusion: "failure" });

  // 2. Held exit (budget exceeded after in_progress) closes Check Run as neutral
  const held = makeStore(testRun("run-cr-held"));
  const setCheckRunIdHeld = vi.fn(async (_l: RunLease, id: string) => {
    held.run.checkRunId = id;
  });
  (held.store as unknown as Record<string, unknown>).setCheckRunId = setCheckRunIdHeld;
  (held.store as unknown as Record<string, unknown>).reserveBudget = vi.fn(async () => ({
    allowed: false,
    policy: "hold" as const,
    reason: "monthly_budget_exceeded",
  }));
  const publishCheckRunHeld = vi.fn<NonNullable<RuntimeDependencies["scm"]["publishCheckRun"]>>(
    async (_run, status) => (status === "in_progress" ? "cr-held-1" : undefined),
  );
  await executeRun(held.store, "run-cr-held", {
    scm: {
      snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "h1" })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "h1", open: true, isFork: false })),
      publish: vi.fn(async () => "never"),
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
      publishCheckRun: publishCheckRunHeld,
    },
    generation: {
      generate: vi.fn(async () => ({
        body: "unused",
        findings: [],
        partial: false,
        usage: null,
      })),
    },
  });
  expect(held.statuses).toContain("held:monthly_budget_exceeded");
  expect(setCheckRunIdHeld).toHaveBeenCalledWith(expect.anything(), "cr-held-1");
  expect(publishCheckRunHeld).toHaveBeenCalledTimes(2);
  expect(publishCheckRunHeld.mock.calls[1]?.[2]).toMatchObject({ conclusion: "neutral" });

  // 3. Superseded exit (head moved before publish) closes Check Run as cancelled
  const superseded = makeStore(testRun("run-cr-sup"));
  const setCheckRunIdSup = vi.fn(async (_l: RunLease, id: string) => {
    superseded.run.checkRunId = id;
  });
  (superseded.store as unknown as Record<string, unknown>).setCheckRunId = setCheckRunIdSup;
  const publishCheckRunSup = vi.fn<NonNullable<RuntimeDependencies["scm"]["publishCheckRun"]>>(
    async (_run, status) => (status === "in_progress" ? "cr-sup-1" : undefined),
  );
  await executeRun(superseded.store, "run-cr-sup", {
    scm: {
      snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "h1" })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "h2-moved", open: true, isFork: false })),
      publish: vi.fn(async () => "never"),
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
      publishCheckRun: publishCheckRunSup,
    },
    generation: {
      generate: vi.fn(async () => ({
        body: "Review",
        findings: [],
        partial: false,
        usage: null,
      })),
    },
  });
  expect(superseded.statuses).toContain("superseded:publication_head_changed");
  expect(setCheckRunIdSup).toHaveBeenCalledWith(expect.anything(), "cr-sup-1");
  expect(publishCheckRunSup).toHaveBeenCalledTimes(2);
  expect(publishCheckRunSup.mock.calls[1]?.[2]).toMatchObject({ conclusion: "cancelled" });

  // 4. Definite publication rejection closes Check Run as failure
  const rejected = makeStore(testRun("run-cr-rej"));
  const setCheckRunIdRej = vi.fn(async (_l: RunLease, id: string) => {
    rejected.run.checkRunId = id;
  });
  (rejected.store as unknown as Record<string, unknown>).setCheckRunId = setCheckRunIdRej;
  const publishCheckRunRej = vi.fn<NonNullable<RuntimeDependencies["scm"]["publishCheckRun"]>>(
    async (_run, status) => (status === "in_progress" ? "cr-rej-1" : undefined),
  );
  await expect(
    executeRun(rejected.store, "run-cr-rej", {
      scm: {
        snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "h1" })),
        canExecute: vi.fn(async () => true),
        currentHead: vi.fn(async () => ({ headSha: "h1", open: true, isFork: false })),
        publish: vi.fn(async () => {
          throw new PublicationRejected({
            operation: "review_post",
            status: 422,
            reason: "invalid_anchor",
            retry: "never",
            outcome: "invalid_payload",
          });
        }),
        reconcile: vi.fn(async () => ({ kind: "absent" as const })),
        publishCheckRun: publishCheckRunRej,
      },
      generation: {
        generate: vi.fn(async () => ({
          body: "Review",
          findings: [],
          partial: false,
          usage: null,
        })),
      },
    }),
  ).rejects.toBeDefined();
  expect(setCheckRunIdRej).toHaveBeenCalledWith(expect.anything(), "cr-rej-1");
  expect(publishCheckRunRej).toHaveBeenCalledTimes(2);
  expect(publishCheckRunRej.mock.calls[1]?.[2]).toMatchObject({ conclusion: "failure" });
});

test("orchestrator reserves, settles, and releases budget atomically around generation", async () => {
  // 1. Success settles with actual costUsd
  const ok = makeStore(testRun("run-res-ok"));
  const reserveOk = vi.fn(async () => ({
    allowed: true,
    policy: "hold" as const,
    reservationId: "res-1",
  }));
  const settleOk = vi.fn(async () => {});
  const releaseOk = vi.fn(async () => {});
  Object.assign(ok.store, {
    reserveBudget: reserveOk,
    settleBudget: settleOk,
    releaseBudget: releaseOk,
  });
  await executeRun(ok.store, "run-res-ok", {
    scm: {
      snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "h1" })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "h1", open: true, isFork: false })),
      publish: vi.fn(async () => "rev-1"),
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
    },
    generation: {
      generate: vi.fn(async () => ({
        body: "Review",
        findings: [],
        partial: false,
        usage: {
          provider: "custom",
          model: "m",
          resolvedModel: "m",
          inputTokens: 100,
          outputTokens: 50,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          costUsd: 0.12,
        },
      })),
    },
  });
  expect(reserveOk).toHaveBeenCalledTimes(1);
  expect(settleOk).toHaveBeenCalledWith("res-1", 0.12);
  expect(releaseOk).not.toHaveBeenCalled();

  // 2. Non-abort generation failure settles with null (keeps conservative reserve)
  const failed = makeStore(testRun("run-res-fail"));
  const settleFail = vi.fn(async () => {});
  const releaseFail = vi.fn(async () => {});
  Object.assign(failed.store, {
    reserveBudget: vi.fn(async () => ({
      allowed: true,
      policy: "hold" as const,
      reservationId: "res-2",
    })),
    settleBudget: settleFail,
    releaseBudget: releaseFail,
  });
  await expect(
    executeRun(failed.store, "run-res-fail", {
      scm: {
        snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "h1" })),
        canExecute: vi.fn(async () => true),
        currentHead: vi.fn(async () => ({ headSha: "h1", open: true, isFork: false })),
        publish: vi.fn(async () => "never"),
        reconcile: vi.fn(async () => ({ kind: "absent" as const })),
      },
      generation: {
        generate: vi.fn(async () => {
          throw new AppError("model_request_failed", "upstream 500");
        }),
      },
    }),
  ).rejects.toMatchObject({ code: "model_request_failed" });
  expect(settleFail).toHaveBeenCalledWith("res-2", null);
  expect(releaseFail).not.toHaveBeenCalled();

  // 3. model_aborted releases the reservation
  const aborted = makeStore(testRun("run-res-abort"));
  const settleAbort = vi.fn(async () => {});
  const releaseAbort = vi.fn(async () => {});
  Object.assign(aborted.store, {
    reserveBudget: vi.fn(async () => ({
      allowed: true,
      policy: "hold" as const,
      reservationId: "res-3",
    })),
    settleBudget: settleAbort,
    releaseBudget: releaseAbort,
  });
  await expect(
    executeRun(aborted.store, "run-res-abort", {
      scm: {
        snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "h1" })),
        canExecute: vi.fn(async () => true),
        currentHead: vi.fn(async () => ({ headSha: "h1", open: true, isFork: false })),
        publish: vi.fn(async () => "never"),
        reconcile: vi.fn(async () => ({ kind: "absent" as const })),
      },
      generation: {
        generate: vi.fn(async () => {
          throw new AppError("model_aborted", "cancelled");
        }),
      },
    }),
  ).rejects.toMatchObject({ code: "model_aborted" });
  expect(releaseAbort).toHaveBeenCalledWith("res-3");
  expect(settleAbort).not.toHaveBeenCalled();
});

test("memory loadContext failure sets inventoryComplete false and yields neutral Check Run conclusion", async () => {
  const { store } = makeStore(testRun("run-mem-fail"));
  const publishCheckRun = vi.fn<NonNullable<RuntimeDependencies["scm"]["publishCheckRun"]>>(
    async () => {},
  );
  let capturedMemory: Snapshot["memory"];
  await executeRun(store, "run-mem-fail", {
    memory: {
      loadContext: vi.fn(async () => {
        throw new Error("memory db down");
      }),
      recordReview: vi.fn(async () => ({ resolvedCount: 0 })),
      applyFeedback: vi.fn(async () => ({ handled: false })),
    },
    scm: {
      snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "h1" })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "h1", open: true, isFork: false })),
      publish: vi.fn(async () => "rev-mem-fail"),
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
      publishCheckRun,
    },
    generation: {
      generate: vi.fn(async (_r, snapshot) => {
        capturedMemory = snapshot.memory;
        return {
          body: "Clean",
          findings: [],
          partial: false,
          usage: null,
          verdict: {
            decision: "approve" as const,
            checkConclusion: "success" as const,
            exitCode: 0 as const,
            blockingCount: 0,
            openPriorBlockingCount: 0,
            reasons: ["No blocking findings."],
          },
        };
      }),
    },
  });
  expect(capturedMemory).toEqual({
    prFindings: [],
    repoRules: [],
    inventoryComplete: false,
  });
  expect(publishCheckRun.mock.calls[1]?.[2]).toMatchObject({ conclusion: "neutral" });
});

test("orchestrator dismisses approval review when HEAD moves after APPROVE publish", async () => {
  const moved = makeStore(testRun("run-approve-moved"));
  const dismissReview = vi.fn(async () => {});
  const currentHead = vi
    .fn()
    .mockResolvedValueOnce({ headSha: "h1", open: true, isFork: false })
    .mockResolvedValueOnce({ headSha: "h2-moved", open: true, isFork: false });
  await executeRun(moved.store, "run-approve-moved", {
    scm: {
      snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "h1" })),
      canExecute: vi.fn(async () => true),
      currentHead,
      publish: vi.fn(async () => "rev-approve-1"),
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
      dismissReview,
    },
    generation: {
      generate: vi.fn(async () => ({
        body: "LGTM",
        findings: [],
        partial: false,
        usage: null,
        verdict: {
          decision: "approve" as const,
          checkConclusion: "success" as const,
          exitCode: 0 as const,
          blockingCount: 0,
          openPriorBlockingCount: 0,
          reasons: ["No blocking findings."],
        },
      })),
    },
  });
  expect(currentHead).toHaveBeenCalledTimes(2);
  expect(dismissReview).toHaveBeenCalledWith(
    expect.objectContaining({ id: "run-approve-moved" }),
    "rev-approve-1",
    "HEAD moved or PR closed during approval; approval dismissed.",
    expect.any(AbortSignal),
  );
});

test("orchestrator attaches snapshot.checkpoints on review runs and swallows transient errors", async () => {
  const { store } = makeStore(testRun("run-cp-review"));
  const expectedCheckpoint = {
    bundleIndex: 0,
    headSha: "h1",
    bundleKey: "bundle-0",
    body: "Partial summary",
    findings: [],
    partial: false,
    usage: null,
    toolEvidence: [],
  };
  const loadBundleCheckpoints = vi
    .fn()
    .mockResolvedValueOnce([expectedCheckpoint])
    .mockRejectedValueOnce(new Error("db read timeout"));
  const saveBundleCheckpoint = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error("db write timeout"));
  Object.assign(store, { loadBundleCheckpoints, saveBundleCheckpoint });

  let capturedSnapshot: Snapshot | undefined;
  let loadedOk: unknown;
  let loadedAfterError: unknown;
  await executeRun(store, "run-cp-review", {
    scm: {
      snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "h1" })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "h1", open: true, isFork: false })),
      publish: vi.fn(async () => "rev-cp-1"),
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
    },
    generation: {
      generate: vi.fn(async (_r, snapshot) => {
        capturedSnapshot = snapshot;
        loadedOk = await snapshot.checkpoints!.load("run-cp-review", "h1");
        loadedAfterError = await snapshot.checkpoints!.load("run-cp-review", "h1");
        await snapshot.checkpoints!.save(expectedCheckpoint);
        await expect(snapshot.checkpoints!.save(expectedCheckpoint)).resolves.toBeUndefined();
        return {
          body: "Review",
          findings: [],
          partial: false,
          usage: null,
        };
      }),
    },
  });

  expect(capturedSnapshot?.checkpoints).toBeDefined();
  expect(loadedOk).toEqual([expectedCheckpoint]);
  expect(loadedAfterError).toEqual([]);
  expect(loadBundleCheckpoints).toHaveBeenCalledWith("run-cp-review", "h1");
  expect(loadBundleCheckpoints).toHaveBeenCalledTimes(2);
  expect(saveBundleCheckpoint).toHaveBeenCalledWith(
    expect.objectContaining({
      token: "lease-1",
      fence: 1,
      run: expect.objectContaining({ id: "run-cp-review" }),
    }),
    expectedCheckpoint,
  );
  expect(saveBundleCheckpoint).toHaveBeenCalledTimes(2);

  // Store omitting checkpoint methods leaves snapshot.checkpoints unset.
  const withoutMethods = makeStore(testRun("run-cp-none"));
  let snapshotWithoutMethods: Snapshot | undefined;
  await executeRun(withoutMethods.store, "run-cp-none", {
    scm: {
      snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "h1" })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "h1", open: true, isFork: false })),
      publish: vi.fn(async () => "rev-cp-none"),
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
    },
    generation: {
      generate: vi.fn(async (_r, snapshot) => {
        snapshotWithoutMethods = snapshot;
        return {
          body: "Review",
          findings: [],
          partial: false,
          usage: null,
        };
      }),
    },
  });
  expect(snapshotWithoutMethods?.checkpoints).toBeUndefined();
});

test("orchestrator does not attach snapshot.checkpoints on non-review commands", async () => {
  const { store } = makeStore({
    ...testRun("run-cp-ask"),
    command: "ask",
    question: "What changed?",
  });
  const loadBundleCheckpoints = vi.fn(async () => []);
  const saveBundleCheckpoint = vi.fn(async () => {});
  Object.assign(store, { loadBundleCheckpoints, saveBundleCheckpoint });

  let capturedSnapshot: Snapshot | undefined;
  await executeRun(store, "run-cp-ask", {
    scm: {
      snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "h1" })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "h1", open: true, isFork: false })),
      publish: vi.fn(async () => "comment-cp-ask"),
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
    },
    generation: {
      generate: vi.fn(async (_r, snapshot) => {
        capturedSnapshot = snapshot;
        return {
          body: "Answer",
          findings: [],
          partial: false,
          usage: null,
        };
      }),
    },
  });

  expect(capturedSnapshot?.checkpoints).toBeUndefined();
  expect(loadBundleCheckpoints).not.toHaveBeenCalled();
  expect(saveBundleCheckpoint).not.toHaveBeenCalled();
});

test("orchestrator settles unknown cost as null, uses incrementalCostUsd on replay, and wires usageJournal", async () => {
  // 1. Unknown pricing (costUsd: null) must settle as null, never 0.
  const unknown = makeStore(testRun("run-cost-null"));
  const settleUnknown = vi.fn(async () => {});
  const recordSent = vi.fn(async () => {});
  const settleAttempt = vi.fn(async () => {});
  Object.assign(unknown.store, {
    reserveBudget: vi.fn(async () => ({
      allowed: true,
      policy: "hold" as const,
      reservationId: "res-null",
    })),
    settleBudget: settleUnknown,
    releaseBudget: vi.fn(async () => {}),
    recordUsageAttemptSent: recordSent,
    settleUsageAttempt: settleAttempt,
  });
  let seenJournal = false;
  await executeRun(unknown.store, "run-cost-null", {
    scm: {
      snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "h1" })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "h1", open: true, isFork: false })),
      publish: vi.fn(async () => "rev-null"),
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
    },
    generation: {
      generate: vi.fn(async (_r, snap) => {
        seenJournal = Boolean(snap.usageJournal);
        return {
          body: "Review",
          findings: [],
          partial: false,
          usage: {
            provider: "custom",
            model: "m",
            resolvedModel: "m",
            inputTokens: 100,
            outputTokens: 50,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            costUsd: null,
          },
        };
      }),
    },
  });
  expect(seenJournal).toBe(true);
  expect(settleUnknown).toHaveBeenCalledWith("res-null", null);

  // 2. Replayed checkpoint settles incrementalCostUsd (0.02) rather than logical total (0.05).
  const replay = makeStore(testRun("run-cost-replay"));
  const settleReplay = vi.fn(async () => {});
  Object.assign(replay.store, {
    reserveBudget: vi.fn(async () => ({
      allowed: true,
      policy: "hold" as const,
      reservationId: "res-replay",
    })),
    settleBudget: settleReplay,
    releaseBudget: vi.fn(async () => {}),
  });
  await executeRun(replay.store, "run-cost-replay", {
    scm: {
      snapshot: vi.fn(async () => ({ ...baseSnapshot, headSha: "h1" })),
      canExecute: vi.fn(async () => true),
      currentHead: vi.fn(async () => ({ headSha: "h1", open: true, isFork: false })),
      publish: vi.fn(async () => "rev-replay"),
      reconcile: vi.fn(async () => ({ kind: "absent" as const })),
    },
    generation: {
      generate: vi.fn(async () => ({
        body: "Review",
        findings: [],
        partial: false,
        usage: {
          provider: "custom",
          model: "m",
          resolvedModel: "m",
          inputTokens: 500,
          outputTokens: 100,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          costUsd: 0.05,
        },
        incrementalCostUsd: 0.02,
      })),
    },
  });
  expect(settleReplay).toHaveBeenCalledWith("res-replay", 0.02);
});
