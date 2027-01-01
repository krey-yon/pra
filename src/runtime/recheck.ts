import type { RememberedFinding } from "../execution/contracts.ts";

export type RecheckEventKind =
  | "carried_forward"
  | "reproduced"
  | "fix_verified"
  | "unknown"
  | "regressed"
  | "human_disposition_retained";

export type RecheckPublicationAction =
  | "carry_forward_silent"
  | "update_summary_keep_open"
  | "acknowledge_no_auto_resolve"
  | "mark_recheck_preserve_disposition"
  | "notify_once_regression"
  | "retain_disposition_silent";

export type RecheckEvent = Readonly<{
  issueId: string;
  evaluatedHead: string;
  originalTrigger: string;
  dependencyVersionIds: readonly string[];
  result: RecheckEventKind;
  publicationAction: RecheckPublicationAction;
  supportingReceiptIds: readonly string[];
  contradictingReceiptIds: readonly string[];
  verificationPolicy: string;
  priorThreadLink: string | null;
  preservedDisposition: RememberedFinding["status"] | null;
  preservedConfidenceBasis: RememberedFinding["decisionBasis"] | null;
  originalVerifiedAt: string | null;
  reason: string;
  autoExternalResolutionAllowed: false;
}>;

export type RecheckEvaluationInput = {
  issueId: string;
  evaluatedHead: string;
  originalTrigger: string;
  priorDependencyVersionIds?: readonly string[];
  currentDependencyVersionIds: readonly string[];
  supportingReceiptIds?: readonly string[];
  contradictingReceiptIds?: readonly string[];
  verificationPolicy: string;
  priorThreadLink?: string | null;
  preservedDisposition?: RememberedFinding["status"] | null;
  preservedConfidenceBasis?: RememberedFinding["decisionBasis"] | null;
  originalVerifiedAt?: string | null;
  priorFixVerified?: boolean;
  historyIntact: boolean;
  partialSnapshot?: boolean;
  dependencyCoverageComplete: boolean;
  uncertaintyReason?: string | null;
  triggerReproduced?: boolean;
  triggerFailedBeforeAndSucceededAfter?: boolean;
  allAffectedPathsProvedSafe?: boolean;
  materialChangeUnderPolicy?: boolean;
};

function sameVersionSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) return false;
  const setA = new Set(a);
  if (setA.size !== b.length) return false;
  return b.every((id) => setA.has(id));
}

function isHumanRejection(status: RememberedFinding["status"] | null | undefined): boolean {
  return status === "dismissed" || status === "false_positive" || status === "wontfix";
}

/**
 * Deterministically evaluates one issue against a new push without mutating
 * external thread state or resolving issues from silence.
 */
export function evaluateIssueRecheck(input: RecheckEvaluationInput): RecheckEvent {
  const base = {
    issueId: input.issueId,
    evaluatedHead: input.evaluatedHead,
    originalTrigger: input.originalTrigger,
    dependencyVersionIds: [...input.currentDependencyVersionIds],
    supportingReceiptIds: [...(input.supportingReceiptIds ?? [])],
    contradictingReceiptIds: [...(input.contradictingReceiptIds ?? [])],
    verificationPolicy: input.verificationPolicy,
    priorThreadLink: input.priorThreadLink ?? null,
    preservedDisposition: input.preservedDisposition ?? null,
    preservedConfidenceBasis: input.preservedConfidenceBasis ?? null,
    originalVerifiedAt: input.originalVerifiedAt ?? null,
    autoExternalResolutionAllowed: false as const,
  };

  // 1. Preserve explicit human rejections unless policy flags a material change.
  if (isHumanRejection(input.preservedDisposition) && !input.materialChangeUnderPolicy) {
    return {
      ...base,
      result: "human_disposition_retained",
      publicationAction: "retain_disposition_silent",
      reason: `retained_human_${input.preservedDisposition}`,
    };
  }

  // 2. Reproduction takes precedence over missing optional context: issue is still active (or regressed).
  if (input.triggerReproduced === true) {
    if (input.priorFixVerified === true) {
      return {
        ...base,
        result: "regressed",
        publicationAction: "notify_once_regression",
        reason: "verified_failure_returned_after_fix",
      };
    }
    return {
      ...base,
      result: "reproduced",
      publicationAction: "update_summary_keep_open",
      reason: "trigger_reproduced_on_new_head",
    };
  }

  // 3. History divergence, partial snapshot, missing adapter, or moved caller -> unknown.
  if (
    !input.historyIntact ||
    input.partialSnapshot === true ||
    Boolean(input.uncertaintyReason?.trim())
  ) {
    return {
      ...base,
      result: "unknown",
      publicationAction: "mark_recheck_preserve_disposition",
      reason: input.uncertaintyReason?.trim() || (!input.historyIntact ? "history_diverged" : "partial_snapshot"),
    };
  }

  // 4. Positive fix proof requires full dependency coverage, intact history, and receipts.
  if (
    input.dependencyCoverageComplete &&
    base.supportingReceiptIds.length > 0 &&
    (input.triggerFailedBeforeAndSucceededAfter === true || input.allAffectedPathsProvedSafe === true)
  ) {
    return {
      ...base,
      result: "fix_verified",
      publicationAction: "acknowledge_no_auto_resolve",
      reason: input.triggerFailedBeforeAndSucceededAfter
        ? "equivalent_trigger_fixed_with_receipts"
        : "all_affected_paths_proved_safe",
    };
  }

  // 5. Unchanged dependencies with intact history carry forward silently.
  if (
    input.priorDependencyVersionIds &&
    sameVersionSet(input.priorDependencyVersionIds, input.currentDependencyVersionIds)
  ) {
    return {
      ...base,
      result: "carried_forward",
      publicationAction: "carry_forward_silent",
      reason: "dependencies_unchanged_history_intact",
    };
  }

  // 6. Never resolve from silence when dependency coverage or proof is incomplete.
  return {
    ...base,
    result: "unknown",
    publicationAction: "mark_recheck_preserve_disposition",
    reason: input.dependencyCoverageComplete ? "insufficient_positive_proof" : "incomplete_dependency_coverage",
  };
}

/** Guards against stale workers overwriting newer heads or dispositions. */
export function canApplyRecheckTransition(input: {
  evaluatedHead: string;
  currentPrHead: string;
  prOpen: boolean;
  latestEventHead?: string | null;
}): { allowed: boolean; reason: string } {
  if (!input.prOpen) return { allowed: false, reason: "pr_closed" };
  if (!input.evaluatedHead || input.evaluatedHead !== input.currentPrHead) {
    return { allowed: false, reason: "stale_head" };
  }
  if (input.latestEventHead && input.latestEventHead !== input.evaluatedHead && input.latestEventHead !== input.currentPrHead) {
    // Allow newer current PR head to proceed; caller rejects only if evaluatedHead !== currentPrHead.
    return { allowed: true, reason: "head_matches_current" };
  }
  return { allowed: true, reason: "head_matches_current" };
}

/** Renders a private Markdown evaluation report for append-only recheck events. */
export function renderPrivateRecheckReport(events: readonly RecheckEvent[]): string {
  if (events.length === 0) return "No recheck events recorded.";
  const lines = [
    "| Issue | Head | Result | Action | Auto-resolve | Reason |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  for (const event of events) {
    const shortHead = event.evaluatedHead.slice(0, 8);
    lines.push(
      `| \`${event.issueId}\` | \`${shortHead}\` | ${event.result} | ${event.publicationAction} | disabled | ${event.reason} |`,
    );
  }
  return lines.join("\n");
}
