import { AppError } from "../errors/app-error.ts";
import { logError, logInfo } from "../log/log.ts";
import { evaluateHygieneGates, hasHygieneBypassKeyword } from "../runtime/hygiene-gates.ts";
import { matchGlob, severityAtLeast } from "../runtime/repo-policy.ts";
import { PublicationNotSent } from "./publication-error.ts";
import type {
  CheckRunOutcome,
  GeneratedOutput,
  RepoPolicy,
  Run,
  RuntimeDependencies,
  RunLease,
  Snapshot,
} from "./contracts.ts";
import type { ExecutionStore } from "./store.ts";

const permanentErrors = new Set([
  "invalid_model_output",
  "invalid_runtime_config",
  "scm_auth",
  "scm_permission",
  "model_auth",
  "model_config",
  "model_context_limit",
]);

function runTag(run: RunLease["run"]): string {
  return `${run.owner}/${run.repository}#${run.prNumber}:${run.command}:${run.id.slice(0, 8)}`;
}

function safeDetail(error: unknown): string {
  if (!(error instanceof Error) || !error.message) return "";
  return error.message.replace(/\s+/g, " ").trim().slice(0, 180);
}

/** One claim, persisted output, and at most one new remote publication per invocation. */
export async function executeRun(
  store: ExecutionStore,
  runId: string,
  dependencies: RuntimeDependencies,
  parentSignal?: AbortSignal,
): Promise<void> {
  const lease = await store.claimRun(runId);
  if (!lease) return;
  logInfo(`run_claimed:${runTag(lease.run)}:attempt=${lease.run.attempts}`);
  const controller = new AbortController();
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(120_000),
    ...(parentSignal ? [parentSignal] : []),
  ]);
  let renewal: Promise<unknown> | undefined;
  const heartbeat = setInterval(() => {
    if (renewal) return;
    renewal = store
      .renew(lease)
      .then((ok) => {
        if (!ok) controller.abort();
      })
      .catch(() => controller.abort())
      .finally(() => {
        renewal = undefined;
      });
  }, 10_000);
  heartbeat.unref();
  try {
    await performRun(store, lease, dependencies, signal);
  } catch (error) {
    const code =
      error instanceof AppError
        ? error.code
        : signal.aborted
          ? "execution_aborted"
          : "execution_failed";
    const detail = safeDetail(error);
    logError(`run_error:${runTag(lease.run)}:${code}${detail ? `:${detail}` : ""}`);
    // A lost owner cannot mutate state; a successor will recover the durable intent.
    if (code !== "lease_lost") {
      try {
        const publication = await store.getPublication(lease.run.id);
        if (error instanceof PublicationNotSent) await store.rejectPublication(lease, error.reason);
        else if (publication && publication.status !== "acknowledged") await store.unknown(lease);
        else if (["repository_disabled", "setup_incomplete"].includes(code))
          await store.finish(lease, "held", code);
        else if (permanentErrors.has(code)) await store.finish(lease, "failed", code);
        else await store.releaseRun(lease, code);
      } catch {
        /* Ownership may have expired; never bypass its fence. */
      }
    }
    throw new AppError(code, "run execution failed");
  } finally {
    clearInterval(heartbeat);
    await renewal;
  }
}

async function performRun(
  store: ExecutionStore,
  lease: RunLease,
  deps: RuntimeDependencies,
  signal: AbortSignal,
): Promise<void> {
  const run = lease.run;
  const existing = await store.getPublication(run.id);
  if (existing) {
    if (existing.status === "acknowledged") return;
    // Absence in a remote list cannot prove an earlier request will never land.
    const result = await deps.scm.reconcile(run, existing.marker, signal);
    if (result.kind === "found") await store.acknowledge(lease, result.externalId);
    else await store.unknown(lease);
    return;
  }
  signal.throwIfAborted();
  if (run.command === "review" && run.reviewMode !== "full" && !run.previousReviewedHead) {
    run.previousReviewedHead = await store.lastCompletedReviewHead(run).catch(() => null);
  }
  const snapshot: Snapshot = await deps.scm.snapshot(run, signal);
  if (
    snapshot.state !== "open" ||
    (run.requestedHead !== null && run.requestedHead !== snapshot.headSha)
  ) {
    await store.finish(lease, "superseded", "head_changed_or_closed");
    return;
  }
  // Fork approval needs its own durable policy. Until then all fork work is held.
  if (snapshot.isFork || (snapshot.draft && snapshot.repoPolicy?.skipDrafts !== false)) {
    await store.finish(lease, "held", "untrusted_fork_or_draft");
    return;
  }
  const holdReason = policyHoldReason(run, snapshot);
  if (holdReason) {
    await store.finish(lease, "held", holdReason);
    return;
  }
  if (!(await deps.scm.canExecute(run, signal))) {
    await store.finish(lease, "held", "actor_permission_denied");
    return;
  }
  if (run.replyToCommentId && run.dedupeKey.endsWith(":reply")) {
    const parentComment = snapshot.priorReviewComments?.find((c) => c.id === run.replyToCommentId);
    const mentionsBot = Boolean(run.question && /\b@?strivon\b/i.test(run.question));
    if (!parentComment?.isBot && !mentionsBot) {
      await store.finish(lease, "held", "reply_not_addressed_to_agent");
      return;
    }
  }
  if (run.output && run.headSha !== snapshot.headSha) {
    await store.finish(lease, "superseded", "prepared_head_changed");
    return;
  }
  const isDryRun = snapshot.repoPolicy?.dryRun === true;
  if (!run.output) {
    await store.setHead(lease, snapshot.headSha);
    if (run.reviewMode === "cancel") {
      const count = await store.cancelActiveRuns(run);
      await store.saveOutput(lease, {
        body:
          count > 0
            ? `Cancelled ${count} active Strivon run${count === 1 ? "" : "s"} on PR #${run.prNumber}.`
            : `No active Strivon review runs were queued or in progress on PR #${run.prNumber}.`,
        findings: [],
        partial: false,
        usage: null,
        ...(isDryRun ? { dryRun: true } : {}),
      });
    } else if (run.command === "review" && !isDryRun) {
      await deps.scm.publishCheckRun?.(run, "in_progress", undefined, signal);
    }
    if (!run.output && deps.memory) {
      const feedback = await deps.memory.applyFeedback(run).catch(() => ({
        handled: false,
        responseBody: undefined,
      }));
      if (feedback.handled && feedback.responseBody) {
        await store.saveOutput(lease, {
          body: feedback.responseBody,
          findings: [],
          partial: false,
          usage: null,
          ...(isDryRun ? { dryRun: true } : {}),
        });
      } else {
        snapshot.memory = await deps.memory.loadContext(run).catch(() => ({
          prFindings: [],
          repoRules: [],
        }));
      }
    }
    if (!run.output) {
      const generated = await deps.generation.generate(run, snapshot, signal);
      signal.throwIfAborted();
      let finalOutput = generated;
      if (run.command === "review" && !finalOutput.hygiene) {
        const hygiene = evaluateHygieneGates(snapshot, snapshot.repoPolicy);
        if (hygiene.checks.length > 0) {
          finalOutput = { ...finalOutput, hygiene };
        }
      }
      await store.saveOutput(lease, isDryRun ? { ...finalOutput, dryRun: true } : finalOutput);
    }
  }
  if (isDryRun || run.output?.dryRun) {
    await store.completeDryRun(lease);
    logInfo(`run_dry_run_completed:${runTag(run)}:findings=${run.output?.findings.length ?? 0}`);
    return;
  }
  const head = await deps.scm.currentHead(run, signal);
  if (!head.open || head.headSha !== run.headSha || head.isFork) {
    await store.finish(lease, "superseded", "publication_head_changed");
    return;
  }
  if (!(await deps.scm.canExecute(run, signal))) {
    await store.finish(lease, "held", "publication_permission_revoked");
    return;
  }
  signal.throwIfAborted();
  if (!(await store.renew(lease))) throw new AppError("lease_lost", "run ownership expired");
  const publication = await store.preparePublication(lease);
  if (!publication) throw new AppError("publication_blocked", "publication gate is occupied");
  if (signal.aborted) throw new PublicationNotSent("execution_aborted");
  const externalId = await deps.scm.publish(run, run.output!, publication.marker, signal);
  await store.acknowledge(lease, externalId);
  logInfo(`run_completed:${runTag(run)}:findings=${run.output?.findings.length ?? 0}`);
  if (run.command === "review" && run.output) {
    await deps.scm.publishCheckRun?.(
      run,
      "completed",
      buildCheckRunOutcome(run.output, snapshot.repoPolicy),
      signal,
    );
  }
  if (run.command === "review" && deps.memory && run.output && run.headSha) {
    await deps.memory
      .recordReview(run, run.headSha, run.output.findings, snapshot.files)
      .catch(() => {});
  }
}

export function policyHoldReason(run: Run, snapshot: Snapshot): string | null {
  if (run.actor !== null) return null;
  const policy = snapshot.repoPolicy;

  if (hasHygieneBypassKeyword(snapshot, policy)) {
    return "policy_bypass_keyword";
  }

  if (!policy) return null;

  if (policy.ignoreAuthors?.length && snapshot.authorLogin) {
    const author = snapshot.authorLogin.trim().toLowerCase();
    if (policy.ignoreAuthors.some((entry) => entry.trim().toLowerCase() === author)) {
      return "policy_ignored_author";
    }
  }

  if (policy.ignoreLabels?.length && snapshot.labels?.length) {
    const ignored = new Set(policy.ignoreLabels.map((l) => l.trim().toLowerCase()).filter(Boolean));
    if (snapshot.labels.some((label) => ignored.has(label.trim().toLowerCase()))) {
      return "policy_ignored_label";
    }
  }

  if (policy.targetBranches?.length && snapshot.baseBranch) {
    if (!policy.targetBranches.some((pattern) => matchGlob(pattern, snapshot.baseBranch!))) {
      return "policy_excluded_branch";
    }
  }

  return null;
}

export function buildCheckRunOutcome(
  output: GeneratedOutput,
  policy?: RepoPolicy,
): CheckRunOutcome {
  const failOn = policy?.failOnSeverity ?? "none";
  const blockingFindings =
    failOn === "none" ? [] : output.findings.filter((f) => severityAtLeast(f.severity, failOn));
  const hygieneFailures = output.hygiene?.checks.filter((c) => c.status === "fail") ?? [];
  const total = output.findings.length;
  const signalTag = output.mergeSignal
    ? ` · Grade ${output.mergeSignal.grade} (${output.mergeSignal.score}/100)`
    : "";
  const hygieneTag =
    hygieneFailures.length > 0 && total > 0
      ? ` · ${hygieneFailures.length} hygiene failure${hygieneFailures.length === 1 ? "" : "s"}`
      : "";
  const baseTitle =
    blockingFindings.length > 0
      ? `${blockingFindings.length} blocking finding${blockingFindings.length === 1 ? "" : "s"} (${total} total)`
      : total > 0
        ? `${total} advisory finding${total === 1 ? "" : "s"}`
        : hygieneFailures.length > 0
          ? `${hygieneFailures.length} hygiene gate failure${hygieneFailures.length === 1 ? "" : "s"}`
          : "No findings";
  const title = `${baseTitle}${hygieneTag}${signalTag}`;

  const conclusion: CheckRunOutcome["conclusion"] =
    blockingFindings.length > 0 || hygieneFailures.length > 0
      ? "failure"
      : output.partial
        ? "neutral"
        : "success";

  const hygieneLines = hygieneFailures.map(
    (c) => `- **Hygiene failed**: **${c.label}** — ${c.detail}`,
  );
  const lines = output.findings
    .slice(0, 12)
    .map((f) => `- **${f.severity}** \`${f.path}:${f.line}\` — ${f.body}`);
  const summaryParts = [
    output.partial
      ? "Partial review completed under diff budget limits."
      : "Strivon review completed.",
    ...(hygieneLines.length ? ["", ...hygieneLines] : []),
    ...(lines.length ? ["", ...lines] : []),
  ];
  return {
    conclusion,
    title,
    summary: summaryParts.join("\n"),
  };
}
