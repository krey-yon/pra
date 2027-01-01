import type {
  Finding,
  HygieneGateReport,
  RememberedFinding,
  RepoPolicy,
  ReviewVerdict,
} from "../execution/contracts.ts";
import { confidenceAtLeast, severityAtLeast } from "./repo-policy.ts";
import { allObservations } from "./review-views.ts";

export type ComputeReviewVerdictOptions = {
  findings: readonly Finding[];
  observations?: readonly Finding[];
  annotationFindings?: readonly Finding[];
  priorFindings?: readonly RememberedFinding[];
  hygiene?: HygieneGateReport;
  partial: boolean;
  degradedVerification?: boolean;
  inventoryComplete?: boolean;
  headSha?: string | null;
  reviewedHeadSha?: string | null;
  policy?: RepoPolicy;
  allowApprove?: boolean;
};

/**
 * Deterministic single authority for review decisions, check conclusions, and CLI exit codes.
 */
export function computeReviewVerdict(options: ComputeReviewVerdictOptions): ReviewVerdict {
  const failOn = options.policy?.failOnSeverity ?? "none";
  const minConfidence = options.policy?.minConfidence ?? "low";

  const currentFindings = allObservations({
    findings: options.findings as Finding[],
    observations: options.observations as Finding[] | undefined,
    annotationFindings: options.annotationFindings as Finding[] | undefined,
  });
  const blockingCount =
    failOn === "none"
      ? 0
      : currentFindings.filter(
          (finding) =>
            severityAtLeast(finding.severity, failOn) &&
            confidenceAtLeast(finding.confidence, minConfidence),
        ).length;

  const openPriorBlockingCount =
    failOn === "none"
      ? 0
      : (options.priorFindings ?? []).filter(
          (finding) => finding.status === "open" && severityAtLeast(finding.severity, failOn),
        ).length;

  const hygieneFailures = (options.hygiene?.checks ?? []).filter(
    (check) => check.status === "fail",
  );
  const headMismatch = Boolean(
    options.headSha && options.reviewedHeadSha && options.headSha !== options.reviewedHeadSha,
  );

  const reasons: string[] = [];

  if (blockingCount > 0 || openPriorBlockingCount > 0 || hygieneFailures.length > 0) {
    if (blockingCount > 0) {
      reasons.push(
        `${blockingCount} blocking finding${blockingCount === 1 ? "" : "s"} at or above ${failOn} severity.`,
      );
    }
    if (openPriorBlockingCount > 0) {
      reasons.push(
        `${openPriorBlockingCount} unresolved prior finding${openPriorBlockingCount === 1 ? "" : "s"} at or above ${failOn} severity.`,
      );
    }
    if (hygieneFailures.length > 0) {
      reasons.push(
        `${hygieneFailures.length} hygiene check failure${hygieneFailures.length === 1 ? "" : "s"}: ${hygieneFailures.map((check) => check.label).join(", ")}.`,
      );
    }
    return {
      decision: "request_changes",
      checkConclusion: "failure",
      exitCode: 1,
      blockingCount,
      openPriorBlockingCount,
      reasons,
    };
  }

  if (
    options.partial ||
    options.degradedVerification ||
    options.inventoryComplete === false ||
    headMismatch
  ) {
    if (options.partial) {
      reasons.push("Review coverage is partial.");
    }
    if (options.degradedVerification) {
      reasons.push("Finding verification was degraded.");
    }
    if (options.inventoryComplete === false) {
      reasons.push("Prior finding inventory is incomplete.");
    }
    if (headMismatch) {
      reasons.push("Reviewed head SHA does not match the current head SHA.");
    }
    return {
      decision: "comment",
      checkConclusion: "neutral",
      exitCode: 0,
      blockingCount,
      openPriorBlockingCount,
      reasons,
    };
  }

  reasons.push(
    failOn === "none"
      ? "No blocking threshold configured and all hygiene checks passed."
      : `No blocking findings at or above ${failOn} severity.`,
  );
  return {
    decision: options.allowApprove ? "approve" : "comment",
    checkConclusion: "success",
    exitCode: 0,
    blockingCount,
    openPriorBlockingCount,
    reasons,
  };
}
