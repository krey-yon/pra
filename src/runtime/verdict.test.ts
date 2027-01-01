import { expect, test } from "vitest";
import type {
  Finding,
  HygieneGateReport,
  RememberedFinding,
  RepoPolicy,
} from "../execution/contracts.ts";
import { DEFAULT_REPO_POLICY } from "./repo-policy.ts";
import { fingerprintFinding } from "./memory.ts";
import { computeReviewVerdict } from "./verdict.ts";

function policy(overrides: Partial<RepoPolicy> = {}): RepoPolicy {
  return { ...DEFAULT_REPO_POLICY, ...overrides };
}

const highFinding: Finding = {
  path: "src/auth.ts",
  line: 12,
  severity: "high",
  confidence: "high",
  body: "Missing authorization guard",
};

const mediumFinding: Finding = {
  path: "src/app.ts",
  line: 20,
  severity: "medium",
  confidence: "medium",
  body: "Unhandled rejection",
};

const openPriorHigh: RememberedFinding = {
  fingerprint: "src/auth.ts#abc",
  path: "src/auth.ts",
  line: 12,
  severity: "high",
  body: "Unresolved auth bypass",
  status: "open",
  headSha: "prev-sha",
};

test("requests changes when current findings meet failOnSeverity and minConfidence", () => {
  const verdict = computeReviewVerdict({
    findings: [highFinding, { ...mediumFinding, severity: "low" }],
    partial: false,
    policy: policy({ failOnSeverity: "high", minConfidence: "medium" }),
  });

  expect(verdict.decision).toBe("request_changes");
  expect(verdict.checkConclusion).toBe("failure");
  expect(verdict.exitCode).toBe(1);
  expect(verdict.blockingCount).toBe(1);
  expect(verdict.openPriorBlockingCount).toBe(0);
  expect(verdict.reasons.some((reason) => reason.includes("1 blocking finding"))).toBe(true);
});

test("ignores current findings below minConfidence", () => {
  const verdict = computeReviewVerdict({
    findings: [{ ...highFinding, confidence: "low" }],
    partial: false,
    policy: policy({ failOnSeverity: "high", minConfidence: "high" }),
    allowApprove: true,
  });

  expect(verdict.decision).toBe("approve");
  expect(verdict.checkConclusion).toBe("success");
  expect(verdict.exitCode).toBe(0);
  expect(verdict.blockingCount).toBe(0);
});

test("requests changes for blocking annotation findings", () => {
  const verdict = computeReviewVerdict({
    findings: [],
    annotationFindings: [mediumFinding],
    partial: false,
    policy: policy({ failOnSeverity: "medium" }),
  });

  expect(verdict.decision).toBe("request_changes");
  expect(verdict.checkConclusion).toBe("failure");
  expect(verdict.exitCode).toBe(1);
  expect(verdict.blockingCount).toBe(1);
  expect(verdict.reasons.length).toBeGreaterThan(0);
});

test("requests changes for unresolved open prior findings meeting failOnSeverity", () => {
  const verdict = computeReviewVerdict({
    findings: [],
    priorFindings: [
      openPriorHigh,
      { ...openPriorHigh, fingerprint: "src/auth.ts#resolved", status: "resolved" },
      { ...openPriorHigh, fingerprint: "src/auth.ts#dismissed", status: "dismissed" },
    ],
    partial: false,
    policy: policy({ failOnSeverity: "high" }),
  });

  expect(verdict.decision).toBe("request_changes");
  expect(verdict.checkConclusion).toBe("failure");
  expect(verdict.exitCode).toBe(1);
  expect(verdict.blockingCount).toBe(0);
  expect(verdict.openPriorBlockingCount).toBe(1);
  expect(verdict.reasons.some((reason) => reason.includes("1 unresolved prior finding"))).toBe(
    true,
  );
});

test("requests changes when any hygiene check fails even if failOnSeverity is none", () => {
  const hygiene: HygieneGateReport = {
    checks: [
      { id: "diff_lines", label: "Diff size", status: "fail", detail: "Too large" },
      { id: "description", label: "PR description", status: "warn", detail: "Short" },
    ],
    failedCount: 1,
    warnCount: 1,
    bypassed: false,
  };

  const verdict = computeReviewVerdict({
    findings: [],
    hygiene,
    partial: false,
    policy: policy({ failOnSeverity: "none" }),
  });

  expect(verdict.decision).toBe("request_changes");
  expect(verdict.checkConclusion).toBe("failure");
  expect(verdict.exitCode).toBe(1);
  expect(verdict.reasons.some((reason) => reason.includes("Diff size"))).toBe(true);
});

test("returns neutral comment verdict on partial, degraded, incomplete inventory, or head mismatch", () => {
  const partialVerdict = computeReviewVerdict({
    findings: [],
    partial: true,
    policy: policy({ failOnSeverity: "high" }),
    allowApprove: true,
  });
  expect(partialVerdict).toMatchObject({
    decision: "comment",
    checkConclusion: "neutral",
    exitCode: 0,
  });
  expect(partialVerdict.reasons.some((reason) => reason.toLowerCase().includes("partial"))).toBe(
    true,
  );

  const degradedVerdict = computeReviewVerdict({
    findings: [],
    partial: false,
    degradedVerification: true,
    policy: policy({ failOnSeverity: "high" }),
    allowApprove: true,
  });
  expect(degradedVerdict).toMatchObject({
    decision: "comment",
    checkConclusion: "neutral",
    exitCode: 0,
  });
  expect(degradedVerdict.reasons.some((reason) => reason.toLowerCase().includes("degraded"))).toBe(
    true,
  );

  const incompleteVerdict = computeReviewVerdict({
    findings: [],
    partial: false,
    inventoryComplete: false,
    policy: policy({ failOnSeverity: "high" }),
    allowApprove: true,
  });
  expect(incompleteVerdict).toMatchObject({
    decision: "comment",
    checkConclusion: "neutral",
    exitCode: 0,
  });
  expect(
    incompleteVerdict.reasons.some((reason) => reason.toLowerCase().includes("incomplete")),
  ).toBe(true);

  const mismatchVerdict = computeReviewVerdict({
    findings: [],
    partial: false,
    headSha: "sha-new",
    reviewedHeadSha: "sha-old",
    policy: policy({ failOnSeverity: "high" }),
    allowApprove: true,
  });
  expect(mismatchVerdict).toMatchObject({
    decision: "comment",
    checkConclusion: "neutral",
    exitCode: 0,
  });
  expect(
    mismatchVerdict.reasons.some((reason) => reason.toLowerCase().includes("head sha")),
  ).toBe(true);
});

test("returns success approve when clean and allowApprove is true, comment otherwise", () => {
  const approved = computeReviewVerdict({
    findings: [mediumFinding],
    partial: false,
    policy: policy({ failOnSeverity: "high" }),
    allowApprove: true,
  });
  expect(approved.decision).toBe("approve");
  expect(approved.checkConclusion).toBe("success");
  expect(approved.exitCode).toBe(0);
  expect(approved.reasons.length).toBeGreaterThan(0);

  const commented = computeReviewVerdict({
    findings: [mediumFinding],
    partial: false,
    policy: policy({ failOnSeverity: "high" }),
    allowApprove: false,
  });
  expect(commented.decision).toBe("comment");
  expect(commented.checkConclusion).toBe("success");
  expect(commented.exitCode).toBe(0);
});

test("does not block on findings or prior findings when failOn is none", () => {
  const verdict = computeReviewVerdict({
    findings: [highFinding],
    annotationFindings: [highFinding],
    priorFindings: [openPriorHigh],
    partial: false,
    policy: policy({ failOnSeverity: "none" }),
  });

  expect(verdict.decision).toBe("comment");
  expect(verdict.checkConclusion).toBe("success");
  expect(verdict.exitCode).toBe(0);
  expect(verdict.blockingCount).toBe(0);
  expect(verdict.openPriorBlockingCount).toBe(0);
  expect(verdict.reasons.some((reason) => reason.includes("No blocking threshold"))).toBe(true);
});

test("degraded verification holds unverified model blockers while preserving verified and deterministic blockers (Probe 4)", () => {
  const held = computeReviewVerdict({
    findings: [highFinding],
    partial: false,
    degradedVerification: true,
    policy: policy({ failOnSeverity: "high" }),
  });
  expect(held.decision).toBe("comment");
  expect(held.checkConclusion).toBe("neutral");
  expect(held.exitCode).toBe(0);
  expect(held.blockingCount).toBe(0);
  expect(held.reasons.some((reason) => reason.includes("held from blocking"))).toBe(true);

  const verifiedStillBlocks = computeReviewVerdict({
    findings: [{ ...highFinding, verificationDecision: "confirmed" }],
    partial: true,
    inventoryComplete: false,
    degradedVerification: true,
    headSha: "new",
    reviewedHeadSha: "old",
    policy: policy({ failOnSeverity: "high" }),
  });
  expect(verifiedStillBlocks.decision).toBe("request_changes");
  expect(verifiedStillBlocks.checkConclusion).toBe("failure");
  expect(verifiedStillBlocks.exitCode).toBe(1);
  expect(verifiedStillBlocks.blockingCount).toBe(1);

  const deterministicStillBlocks = computeReviewVerdict({
    findings: [{ ...highFinding, origin: "deterministic", verificationDecision: "unavailable" }],
    partial: false,
    degradedVerification: true,
    policy: policy({ failOnSeverity: "high" }),
  });
  expect(deterministicStillBlocks.decision).toBe("request_changes");
  expect(deterministicStillBlocks.checkConclusion).toBe("failure");
  expect(deterministicStillBlocks.exitCode).toBe(1);
});

test("explicit human dismissals suppress repeated blocks and prior low-confidence findings stay advisory", () => {
  const dismissedPrior: RememberedFinding = {
    fingerprint: fingerprintFinding(highFinding.path, highFinding.body),
    path: highFinding.path,
    line: highFinding.line,
    severity: "high",
    body: highFinding.body,
    status: "dismissed",
    headSha: "prev-sha",
  };
  const suppressed = computeReviewVerdict({
    findings: [{ ...highFinding, verificationDecision: "confirmed" }],
    priorFindings: [dismissedPrior],
    partial: false,
    policy: policy({ failOnSeverity: "high" }),
    allowApprove: true,
  });
  expect(suppressed.decision).toBe("approve");
  expect(suppressed.checkConclusion).toBe("success");
  expect(suppressed.blockingCount).toBe(0);

  const lowConfidencePrior: RememberedFinding = {
    ...openPriorHigh,
    confidence: "low",
    decisionBasis: "verified_model",
  };
  const priorAdvisory = computeReviewVerdict({
    findings: [],
    priorFindings: [lowConfidencePrior],
    partial: false,
    policy: policy({ failOnSeverity: "high", minConfidence: "high" }),
    allowApprove: true,
  });
  expect(priorAdvisory.decision).toBe("approve");
  expect(priorAdvisory.openPriorBlockingCount).toBe(0);

  const unverifiedPrior: RememberedFinding = {
    ...openPriorHigh,
    confidence: "high",
    decisionBasis: "unverified_model",
  };
  const priorUnverified = computeReviewVerdict({
    findings: [],
    priorFindings: [unverifiedPrior],
    partial: false,
    policy: policy({ failOnSeverity: "high", minConfidence: "medium" }),
    allowApprove: true,
  });
  expect(priorUnverified.decision).toBe("approve");
  expect(priorUnverified.openPriorBlockingCount).toBe(0);
});
