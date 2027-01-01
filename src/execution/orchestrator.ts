import { AppError } from "../errors/app-error.ts";
import { logError, logInfo } from "../log/log.ts";
import { evaluateHygieneGates, hasHygieneBypassKeyword } from "../runtime/hygiene-gates.ts";
import { confidenceAtLeast, matchGlob, severityAtLeast } from "../runtime/repo-policy.ts";
import {
  allObservations,
  findingMatchesPrior,
  partitionCheckAnnotations,
} from "../runtime/review-views.ts";
import {
  computeReviewVerdict,
  isFindingEligibleToBlock,
  isPriorFindingEligibleToBlock,
} from "../runtime/verdict.ts";
import { PublicationNotSent, PublicationRejected } from "./publication-error.ts";
import type {
  BudgetReservation,
  CheckAnnotation,
  CheckRunOutcome,
  Finding,
  GeneratedOutput,
  PrMemoryContext,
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

async function closeCheckRunIfOpen(
  deps: RuntimeDependencies,
  run: Run,
  outcome: CheckRunOutcome,
): Promise<void> {
  if (run.command !== "review" || !run.checkRunId || !deps.scm.publishCheckRun) return;
  await deps.scm
    .publishCheckRun(run, "completed", outcome, AbortSignal.timeout(10_000))
    .catch(() => {});
}

async function finishAndCloseCheckRun(
  store: ExecutionStore,
  lease: RunLease,
  deps: RuntimeDependencies,
  status: "held" | "superseded" | "failed",
  reason: string,
  conclusion: CheckRunOutcome["conclusion"],
  title?: string,
  summary?: string,
): Promise<void> {
  await store.finish(lease, status, reason);
  const defaultTitle =
    conclusion === "cancelled"
      ? "Review superseded"
      : conclusion === "failure"
        ? "Review failed"
        : "Review held";
  await closeCheckRunIfOpen(deps, lease.run, {
    conclusion,
    title: title ?? defaultTitle,
    summary: summary ?? `Run ${status}: ${reason}.`,
  });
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
        if (error instanceof PublicationRejected) {
          await store.recordPublicationRejection(lease, error);
          await closeCheckRunIfOpen(dependencies, lease.run, {
            conclusion: "failure",
            title: "Review failed",
            summary: `Publication rejected: ${error.reason}.`,
          });
        } else if (error instanceof PublicationNotSent)
          await store.rejectPublication(lease, error.reason);
        else if (publication && publication.status !== "acknowledged")
          await store.recordReconciliation(lease, { kind: "error" });
        else if (["repository_disabled", "setup_incomplete"].includes(code))
          await finishAndCloseCheckRun(store, lease, dependencies, "held", code, "neutral");
        else if (permanentErrors.has(code))
          await finishAndCloseCheckRun(store, lease, dependencies, "failed", code, "failure");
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
    // A proven-safe refusal schedules a bounded retry that reuses the same intent. Anything
    // else may have reached the remote and must be reconciled, never resent.
    const retryDue = existing.status === "inflight" && (await store.publicationRetryDue(run.id));
    if (!retryDue) {
      // Absence in a remote list cannot prove an earlier request will never land.
      const result = await deps.scm
        .reconcile(run, existing.marker, signal)
        .catch(() => ({ kind: "error" as const }));
      await store.recordReconciliation(lease, result);
      return;
    }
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
  if (snapshot.draft && snapshot.repoPolicy?.skipDrafts !== false) {
    await store.finish(lease, "held", "untrusted_fork_or_draft");
    return;
  }
  const holdReason = policyHoldReason(run, snapshot);
  if (holdReason) {
    await store.finish(lease, "held", holdReason);
    return;
  }
  let precheckedCanExecute: boolean | undefined;
  if (snapshot.isFork || snapshot.repoPolicy?.approvalMode === "all") {
    const configuredMode =
      snapshot.repoPolicy?.approvalMode ??
      (store.repositoryApprovalMode
        ? await store.repositoryApprovalMode(run).catch(() => "forks" as const)
        : "forks");
    const needsApproval = snapshot.isFork ? configuredMode !== "none" : configuredMode === "all";
    if (snapshot.isFork && !needsApproval && !run.approvedBy) {
      run.approvedBy = "policy:approval_mode_none";
    }
    if (needsApproval && !run.approvedBy) {
      // Collaborator `/review` comments act as durable approval for fork PRs.
      if (run.command === "review" && run.actor && run.dedupeKey.startsWith("comment:")) {
        precheckedCanExecute = await deps.scm.canExecute(run, signal);
        if (!precheckedCanExecute) {
          await store.finish(lease, "held", "actor_permission_denied");
          return;
        }
        await store.recordForkApproval?.(run.id, run.actor).catch(() => {});
        run.approvedBy = run.actor;
      } else {
        await store.finish(lease, "held", "approval_required");
        return;
      }
    }
  }
  let traceChain: Promise<void> = Promise.resolve();
  const traceSink = deps.recordRunEvent
    ? (event: string, payload: Record<string, unknown>) => {
        traceChain = traceChain
          .then(() => deps.recordRunEvent!(run.id, event, payload))
          .catch(() => {});
      }
    : undefined;
  const emitStage = (stage: string, startedAt: number, extra: Record<string, unknown> = {}) => {
    traceSink?.("stage_completed", {
      stage,
      latencyMs: Date.now() - startedAt,
      ...extra,
    });
  };
  const flushTrace = () => traceChain.catch(() => {});
  const performStartedAt = Date.now();
  snapshot.trace = traceSink;
  emitStage("context", performStartedAt, {
    files: snapshot.files.length,
    partial: snapshot.partial,
  });

  if (run.command === "checks" && run.dedupeKey.startsWith("auto:checks:")) {
    const policy = snapshot.repoPolicy;
    if (!policy?.autoDiagnoseCi) {
      await store.finish(lease, "held", "ci_diagnosis_disabled");
      return;
    }
    const workflowName = (run.question ?? "").replace(/^CI workflow failure:\s*/, "").trim();
    const excluded = (policy.excludedChecks ?? []).some(
      (pattern) =>
        workflowName.length > 0 &&
        (pattern.toLowerCase() === workflowName.toLowerCase() || matchGlob(pattern, workflowName)),
    );
    if (excluded) {
      await store.finish(lease, "held", "ci_check_excluded");
      return;
    }
  }
  const canExecute = precheckedCanExecute ?? (await deps.scm.canExecute(run, signal));
  if (!canExecute) {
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
    await finishAndCloseCheckRun(
      store,
      lease,
      deps,
      "superseded",
      "prepared_head_changed",
      "cancelled",
    );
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
      const checkRunId = await deps.scm.publishCheckRun?.(run, "in_progress", undefined, signal);
      if (typeof checkRunId === "string" && checkRunId.trim()) {
        run.checkRunId = checkRunId;
        await store.setCheckRunId?.(lease, checkRunId).catch(() => {});
      }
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
        snapshot.memory = await deps.memory.loadContext(run, snapshot.files).catch(() => ({
          prFindings: [],
          repoRules: [],
          inventoryComplete: false,
        }));
      }
    }
    if (!run.output) {
      const budget: BudgetReservation = store.reserveBudget
        ? await store.reserveBudget(run).catch(() => ({
            allowed: false,
            policy: "hold" as const,
            reason: "budget_check_unavailable",
          }))
        : store.checkBudgetCap
          ? await store.checkBudgetCap(run).catch(() => ({
              allowed: false,
              policy: "hold" as const,
              reason: "budget_check_unavailable",
            }))
          : { allowed: true, policy: "hold" };
      if (!budget.allowed) {
        await finishAndCloseCheckRun(
          store,
          lease,
          deps,
          "held",
          budget.reason ?? "monthly_budget_exceeded",
          "neutral",
        );
        await flushTrace();
        return;
      }
      const reservationId = budget.reservationId;
      const generationStartedAt = Date.now();
      let generated: GeneratedOutput;
      if (run.command === "review" && store.loadBundleCheckpoints && store.saveBundleCheckpoint) {
        snapshot.checkpoints = {
          load: (runId, headSha) => store.loadBundleCheckpoints!(runId, headSha).catch(() => []),
          save: (checkpoint) => store.saveBundleCheckpoint!(lease, checkpoint).catch(() => {}),
        };
      }
      if (store.loadRunUsageLedgerState) {
        const ledgerState = await store.loadRunUsageLedgerState(run.id).catch(() => null);
        if (ledgerState) {
          snapshot.priorUsageMicros = (
            BigInt(ledgerState.knownMicros) + BigInt(ledgerState.uncertainHoldMicros)
          ).toString();
          snapshot.priorOptionalCallsUsed = ledgerState.optionalAttemptsUsed;
          snapshot.priorAttemptIds = ledgerState.attemptIds;
          snapshot.usageAccountingComplete = true;
        } else {
          snapshot.usageAccountingComplete = false;
        }
      } else if (store.loadRunUsageJournalSummary) {
        const journalSummary = await store.loadRunUsageJournalSummary(run.id).catch(() => null);
        if (journalSummary) {
          snapshot.priorUsageMicros = (
            BigInt(journalSummary.knownMicros) + BigInt(journalSummary.uncertainHoldMicros)
          ).toString();
          snapshot.usageAccountingComplete = true;
        } else {
          snapshot.usageAccountingComplete = false;
        }
      }
      if (store.recordUsageAttemptSent && store.settleUsageAttempt) {
        snapshot.usageJournal = {
          onBeforeSend: (event, reservedMicros) =>
            store
              .recordUsageAttemptSent!(lease, reservationId ?? null, event, reservedMicros)
              .catch((error) => ({
                ok: false as const,
                error: error instanceof Error ? error.message : "journal_unavailable",
              })),
          onSettled: (event) => {
            if (
              event.status !== "known" &&
              event.status !== "uncertain" &&
              event.status !== "released"
            ) {
              return;
            }
            return store
              .settleUsageAttempt!(event.runId || run.id, event.callId, {
                status: event.status,
                measuredInput: event.measuredInput,
                ordinary: event.ordinary,
                read: event.read,
                write: event.write,
                generated: event.generated,
                costMicros: event.costMicros,
                pricingVersion: event.pricingVersion ?? null,
                failurePhase: event.failurePhase ?? null,
              })
              .catch(() => ({ updated: false }));
          },
        };
      }
      try {
        generated = await deps.generation.generate(run, snapshot, signal);
      } catch (error) {
        if (reservationId) {
          if (error instanceof AppError && error.code === "model_aborted") {
            await store.releaseBudget?.(reservationId).catch(() => {});
          } else {
            await store.settleBudget?.(reservationId, null).catch(() => {});
          }
        }
        throw error;
      }
      if (reservationId) {
        // Never treat unknown pricing (null) as $0.00; preserve the conservative reserve.
        const settleUsd =
          generated.incrementalCostUsd !== undefined
            ? generated.incrementalCostUsd
            : (generated.usage?.costUsd ?? null);
        await store.settleBudget?.(reservationId, settleUsd).catch(() => {});
      }
      emitStage("generation", generationStartedAt, {
        findings: generated.findings.length,
        annotations: generated.annotationFindings?.length ?? 0,
        inputTokens: generated.usage?.inputTokens ?? null,
        outputTokens: generated.usage?.outputTokens ?? null,
        costUsd: generated.usage?.costUsd ?? null,
      });
      await flushTrace();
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
  if (!head.open || head.headSha !== run.headSha || (head.isFork && !run.approvedBy)) {
    await finishAndCloseCheckRun(
      store,
      lease,
      deps,
      "superseded",
      "publication_head_changed",
      "cancelled",
    );
    return;
  }
  if (!(await deps.scm.canExecute(run, signal))) {
    await finishAndCloseCheckRun(
      store,
      lease,
      deps,
      "held",
      "publication_permission_revoked",
      "neutral",
    );
    return;
  }
  signal.throwIfAborted();
  if (!(await store.renew(lease))) throw new AppError("lease_lost", "run ownership expired");
  const publication = await store.preparePublication(lease);
  if (!publication) throw new AppError("publication_blocked", "publication gate is occupied");
  if (signal.aborted) throw new PublicationNotSent("execution_aborted");
  const publishStartedAt = Date.now();
  const externalId = await deps.scm.publish(run, run.output!, publication.marker, signal);
  emitStage("publication", publishStartedAt, { command: run.command });
  await flushTrace();
  await store.acknowledge(lease, externalId);
  if (
    run.command === "review" &&
    run.output?.verdict?.decision === "approve" &&
    deps.scm.dismissReview
  ) {
    const postHead = await deps.scm.currentHead(run, signal).catch(() => null);
    if (!postHead || !postHead.open || postHead.headSha !== run.headSha) {
      await deps.scm
        .dismissReview(
          run,
          externalId,
          "HEAD moved or PR closed during approval; approval dismissed.",
          signal,
        )
        .catch(() => {});
    }
  }
  logInfo(`run_completed:${runTag(run)}:findings=${run.output?.findings.length ?? 0}`);
  if (run.command === "review" && deps.memory && run.output && run.headSha) {
    const recorded = await deps.memory
      .recordReview(
        run,
        run.headSha,
        run.output.observations ?? run.output.findings,
        snapshot.files,
      )
      .catch(() => null);
    if (recorded?.resolvedFindings?.length && deps.scm.resolveReviewThreads) {
      await deps.scm.resolveReviewThreads(run, recorded.resolvedFindings, signal).catch(() => {});
    }
  }
  if (run.command === "review" && run.output) {
    if (deps.scm.listBotReviewThreads && deps.memory?.linkFindingThread) {
      await deps.scm
        .listBotReviewThreads(run, signal)
        .then(async (threads) => {
          for (const finding of run.output!.findings) {
            const thread = threads.find(
              (candidate) =>
                candidate.path === finding.path &&
                candidate.line !== null &&
                Math.abs(candidate.line - finding.line) <= 1,
            );
            if (thread) {
              await deps.memory!.linkFindingThread!(
                run,
                finding.path,
                finding.line,
                thread.commentId,
                thread.threadNodeId,
              );
            }
          }
        })
        .catch(() => {});
    }
    await deps.scm.publishCheckRun?.(
      run,
      "completed",
      buildCheckRunOutcome(run.output, snapshot.repoPolicy, snapshot.memory),
      signal,
    );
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
  memory?: PrMemoryContext,
): CheckRunOutcome {
  const failOn = policy?.failOnSeverity ?? "none";
  const minConfidence = policy?.minConfidence ?? "low";
  const outcomeFindings = allObservations(output);
  const dismissedPriors = (memory?.prFindings ?? []).filter(
    (prior) =>
      prior.status === "dismissed" ||
      prior.status === "false_positive" ||
      prior.status === "wontfix",
  );
  const degraded = Boolean(output.degradedVerification);
  const policyMatchingCurrent =
    failOn === "none"
      ? []
      : outcomeFindings.filter(
          (f) =>
            severityAtLeast(f.severity, failOn) &&
            confidenceAtLeast(f.confidence, minConfidence) &&
            !dismissedPriors.some((prior) => findingMatchesPrior(f, prior)),
        );
  const blockingFindings = policyMatchingCurrent.filter((f) =>
    isFindingEligibleToBlock(f, degraded),
  );
  const heldUnverifiedCount = policyMatchingCurrent.length - blockingFindings.length;
  const priorOnlyBlocking =
    failOn === "none"
      ? []
      : (memory?.prFindings ?? []).filter(
          (prior) =>
            isPriorFindingEligibleToBlock(prior, failOn, minConfidence) &&
            !outcomeFindings.some((current) => findingMatchesPrior(current, prior)),
        );
  const hygieneFailures = output.hygiene?.checks.filter((c) => c.status === "fail") ?? [];
  const total = outcomeFindings.length;
  const signalTag = output.mergeSignal
    ? ` · Grade ${output.mergeSignal.grade} (${output.mergeSignal.score}/100)`
    : "";
  const hygieneTag =
    hygieneFailures.length > 0 && total > 0
      ? ` · ${hygieneFailures.length} hygiene failure${hygieneFailures.length === 1 ? "" : "s"}`
      : "";
  const combinedBlockingTotal = blockingFindings.length + priorOnlyBlocking.length;
  const baseTitle =
    blockingFindings.length > 0 && priorOnlyBlocking.length > 0
      ? `${blockingFindings.length} new + ${priorOnlyBlocking.length} unresolved prior blocking finding${combinedBlockingTotal === 1 ? "" : "s"} (${total} current)`
      : blockingFindings.length > 0
        ? `${blockingFindings.length} blocking finding${blockingFindings.length === 1 ? "" : "s"} (${total} total)`
        : priorOnlyBlocking.length > 0
          ? `${priorOnlyBlocking.length} unresolved issue${priorOnlyBlocking.length === 1 ? "" : "s"} from an earlier push`
          : total > 0
            ? heldUnverifiedCount > 0
              ? `${total} advisory finding${total === 1 ? "" : "s"} (${heldUnverifiedCount} unverified)`
              : `${total} advisory finding${total === 1 ? "" : "s"}`
            : hygieneFailures.length > 0
              ? `${hygieneFailures.length} hygiene gate failure${hygieneFailures.length === 1 ? "" : "s"}`
              : "No findings";
  const title = `${baseTitle}${hygieneTag}${signalTag}`;

  const inventoryComplete = memory?.inventoryComplete ?? true;
  const verdict = output.verdict
    ? undefined
    : computeReviewVerdict({
        findings: outcomeFindings,
        observations: outcomeFindings,
        priorFindings: memory?.prFindings,
        hygiene: output.hygiene,
        partial: output.partial,
        degradedVerification: output.degradedVerification,
        inventoryComplete,
        policy,
      });
  const conclusion: CheckRunOutcome["conclusion"] = output.verdict
    ? !inventoryComplete && output.verdict.checkConclusion === "success"
      ? "neutral"
      : output.verdict.checkConclusion
    : verdict!.checkConclusion;

  const hygieneLines = hygieneFailures.map(
    (c) => `- **Hygiene failed**: **${c.label}** — ${c.detail}`,
  );
  const lines = outcomeFindings
    .slice(0, 12)
    .map((f) => `- **${f.severity}** \`${f.path}:${f.line}\` — ${f.body}`);
  const priorLines = priorOnlyBlocking.slice(0, 12).map((p) => {
    const headTag = p.headSha ? ` (last verified head \`${p.headSha.slice(0, 7)}\`)` : "";
    const commentTag = p.externalCommentId ? ` [comment #${p.externalCommentId}]` : "";
    return `- **${p.severity}** \`${p.path}:${p.line}\`${headTag}${commentTag} — ${p.body}`;
  });
  const summaryParts = [
    output.partial
      ? "Partial review completed under diff budget limits."
      : "Strivon review completed.",
    ...(hygieneLines.length ? ["", ...hygieneLines] : []),
    ...(lines.length ? ["", ...lines] : []),
    ...(priorLines.length
      ? ["", "### Unresolved issues from earlier pushes", "", ...priorLines]
      : []),
  ];
  const annotationSources: Finding[] = partitionCheckAnnotations(output);
  const annotations: CheckAnnotation[] = annotationSources.map((finding) => ({
    path: finding.path,
    start_line: finding.line,
    end_line: finding.line,
    annotation_level:
      finding.severity === "high"
        ? "failure"
        : finding.severity === "medium"
          ? "warning"
          : "notice",
    message: finding.body.slice(0, 2_000),
    ...(finding.title ? { title: finding.title.slice(0, 64) } : {}),
  }));
  return {
    conclusion,
    title,
    summary: summaryParts.join("\n"),
    ...(annotations.length ? { annotations } : {}),
  };
}
