import { expect, test, vi } from "vitest";
import type {
  GeneratedOutput,
  MemoryGateway,
  Run,
  RunLease,
  RuntimeDependencies,
  Snapshot,
} from "./contracts.ts";
import { AppError } from "../errors/app-error.ts";
import { PublicationNotSent } from "./publication-error.ts";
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
    unknown: vi.fn(async () => {
      if (publicationState) publicationState.status = "uncertain";
    }),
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

  expect(store.unknown).toHaveBeenCalledTimes(1);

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
  expect(store.acknowledge).toHaveBeenCalledWith(expect.anything(), "remote-77");
});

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
