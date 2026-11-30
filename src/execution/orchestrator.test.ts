import { expect, test, vi } from "vitest";
import type {
  GeneratedOutput,
  MemoryGateway,
  Run,
  RunLease,
  RuntimeDependencies,
  Snapshot,
} from "./contracts.ts";
import { buildCheckRunOutcome, executeRun } from "./orchestrator.ts";
import type { ExecutionStore } from "./store.ts";

function makeStore(initialRun: Run) {
  const run: Run = { ...initialRun };
  const lease: RunLease = { run, token: "lease-1", fence: 1 };
  const statuses: string[] = [];
  const store = {
    claimRun: vi.fn(async () => lease),
    renew: vi.fn(async () => true),
    getPublication: vi.fn(async () => null),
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
    preparePublication: vi.fn(async () => ({
      id: "pub-1",
      runId: run.id,
      marker: "<!-- strivon:run:11111111-1111-4111-8111-111111111111 -->",
      status: "inflight" as const,
      externalId: null,
    })),
    acknowledge: vi.fn(async () => {
      run.status = "completed";
      statuses.push("completed");
    }),
    releaseRun: vi.fn(async () => {}),
    rejectPublication: vi.fn(async () => {}),
    unknown: vi.fn(async () => {}),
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
