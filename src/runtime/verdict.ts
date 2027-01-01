import type {
  Finding,
  FindingConfidence,
  HygieneGateReport,
  RememberedFinding,
  RepoPolicy,
  ReviewVerdict,
} from "../execution/contracts.ts";
import { confidenceAtLeast, severityAtLeast } from "./repo-policy.ts";
import { allObservations, findingMatchesPrior } from "./review-views.ts";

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
 * Determines whether a current finding is eligible to block under verification policy.
 * Deterministic rule failures remain effective even when model verification is degraded.
 * Unverified, incomplete, refuted, or unavailable model claims cannot block.
 */
export function isFindingEligibleToBlock(
  finding: Finding,
  degradedVerification: boolean,
): boolean {
  if (finding.origin === "deterministic") return true;
  if (
    finding.verificationDecision === "refuted" ||
    finding.verificationDecision === "unavailable" ||
    finding.verificationDecision === "incomplete"
  ) {
    return false;
  }
  if (degradedVerification && finding.verificationDecision !== "confirmed") {
    return false;
  }
  return true;
}

/**
 * Determines whether a remembered open finding may block under the current policy.
 * Respects persisted confidence and decision basis so previously advisory findings
 * do not silently turn into blockers on later pushes.
 */
export function isPriorFindingEligibleToBlock(
  prior: RememberedFinding,
  failOn: Finding["severity"],
  minConfidence: FindingConfidence,
): boolean {
  if (prior.status !== "open") return false;
  if (!severityAtLeast(prior.severity, failOn)) return false;
  if (prior.decisionBasis === "unverified_model") return false;
  if (prior.confidence && !confidenceAtLeast(prior.confidence, minConfidence)) {
    return false;
  }
  return true;
}

/**
 * Deterministic single authority for review decisions, check conclusions, and CLI exit codes.
 */
export function computeReviewVerdict(options: ComputeReviewVerdictOptions): ReviewVerdict {
  const failOn = options.policy?.failOnSeverity ?? "none";
  const minConfidence = options.policy?.minConfidence ?? "low";
  const degraded = Boolean(options.degradedVerification);

  const currentFindings = allObservations({
    findings: options.findings as Finding[],
    observations: options.observations as Finding[] | undefined,
    annotationFindings: options.annotationFindings as Finding[] | undefined,
  });
  const dismissedPriors = (options.priorFindings ?? []).filter(
    (finding) =>
      finding.status === "dismissed" ||
      finding.status === "false_positive" ||
      finding.status === "wontfix",
  );
  const policyMatchingCurrent =
    failOn === "none"
      ? []
      : currentFindings.filter(
          (finding) =>
            severityAtLeast(finding.severity, failOn) &&
            confidenceAtLeast(finding.confidence, minConfidence) &&
            !dismissedPriors.some((prior) => findingMatchesPrior(finding, prior)),
        );
  const blockingCount = policyMatchingCurrent.filter((finding) =>
    isFindingEligibleToBlock(finding, degraded),
  ).length;
  const heldUnverifiedBlockingCount = policyMatchingCurrent.length - blockingCount;

  const openPriorBlockingCount =
    failOn === "none"
      ? 0
      : (options.priorFindings ?? []).filter((finding) =>
          isPriorFindingEligibleToBlock(finding, failOn, minConfidence),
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
    heldUnverifiedBlockingCount > 0 ||
    options.partial ||
    options.degradedVerification ||
    options.inventoryComplete === false ||
    headMismatch
  ) {
    if (heldUnverifiedBlockingCount > 0) {
      reasons.push(
        `${heldUnverifiedBlockingCount} unverified model finding${heldUnverifiedBlockingCount === 1 ? "" : "s"} held from blocking because verification was degraded or incomplete.`,
      );
    }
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
