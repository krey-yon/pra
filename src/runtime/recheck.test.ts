import { expect, test } from "vitest";
import {
  canApplyRecheckTransition,
  evaluateIssueRecheck,
  renderPrivateRecheckReport,
} from "./recheck.ts";

test("evaluateIssueRecheck handles all six Guide 05 PR 3 table transitions and never resolves from silence", () => {
  // 1. Carried forward when dependencies unchanged and history intact.
  const carried = evaluateIssueRecheck({
    issueId: "issue:1",
    evaluatedHead: "head-2",
    originalTrigger: "cursor=0",
    priorDependencyVersionIds: ["src/a.ts@v1", "src/b.ts@v1"],
    currentDependencyVersionIds: ["src/b.ts@v1", "src/a.ts@v1"],
    verificationPolicy: "strict",
    originalVerifiedAt: "2027-01-01T00:00:00Z",
    historyIntact: true,
    dependencyCoverageComplete: true,
  });
  expect(carried.result).toBe("carried_forward");
  expect(carried.publicationAction).toBe("carry_forward_silent");
  expect(carried.originalVerifiedAt).toBe("2027-01-01T00:00:00Z");

  // 2. Reproduced on new head keeps one open issue.
  const reproduced = evaluateIssueRecheck({
    issueId: "issue:1",
    evaluatedHead: "head-2",
    originalTrigger: "cursor=0",
    currentDependencyVersionIds: ["src/a.ts@v2"],
    verificationPolicy: "strict",
    historyIntact: true,
    dependencyCoverageComplete: true,
    triggerReproduced: true,
  });
  expect(reproduced.result).toBe("reproduced");
  expect(reproduced.publicationAction).toBe("update_summary_keep_open");

  // 3. Fix verified requires complete coverage + receipts + positive proof, and disables auto-resolve.
  const fixed = evaluateIssueRecheck({
    issueId: "issue:1",
    evaluatedHead: "head-3",
    originalTrigger: "cursor=0",
    currentDependencyVersionIds: ["src/a.ts@v3"],
    supportingReceiptIds: ["rcpt-1"],
    verificationPolicy: "strict",
    historyIntact: true,
    dependencyCoverageComplete: true,
    triggerFailedBeforeAndSucceededAfter: true,
  });
  expect(fixed.result).toBe("fix_verified");
  expect(fixed.publicationAction).toBe("acknowledge_no_auto_resolve");
  expect(fixed.autoExternalResolutionAllowed).toBe(false);

  // 4. Silence or incomplete coverage stays unknown (never resolves from silence).
  const silent = evaluateIssueRecheck({
    issueId: "issue:1",
    evaluatedHead: "head-4",
    originalTrigger: "cursor=0",
    currentDependencyVersionIds: ["src/a.ts@v4"],
    supportingReceiptIds: [],
    verificationPolicy: "strict",
    historyIntact: true,
    dependencyCoverageComplete: false,
  });
  expect(silent.result).toBe("unknown");
  expect(silent.publicationAction).toBe("mark_recheck_preserve_disposition");

  // Partial snapshot / diverged history -> unknown preserving disposition.
  const partial = evaluateIssueRecheck({
    issueId: "issue:1",
    evaluatedHead: "head-5",
    originalTrigger: "cursor=0",
    currentDependencyVersionIds: ["src/a.ts@v5"],
    verificationPolicy: "strict",
    preservedDisposition: "open",
    historyIntact: false,
    dependencyCoverageComplete: true,
  });
  expect(partial.result).toBe("unknown");
  expect(partial.preservedDisposition).toBe("open");

  // 5. Verified failure returning after fix -> regressed, notify once.
  const regressed = evaluateIssueRecheck({
    issueId: "issue:1",
    evaluatedHead: "head-6",
    originalTrigger: "cursor=0",
    currentDependencyVersionIds: ["src/a.ts@v6"],
    verificationPolicy: "strict",
    historyIntact: true,
    dependencyCoverageComplete: true,
    priorFixVerified: true,
    triggerReproduced: true,
  });
  expect(regressed.result).toBe("regressed");
  expect(regressed.publicationAction).toBe("notify_once_regression");

  // 6. Explicit human dismissal without material change stays silent.
  const retained = evaluateIssueRecheck({
    issueId: "issue:2",
    evaluatedHead: "head-6",
    originalTrigger: "cursor=0",
    currentDependencyVersionIds: ["src/a.ts@v6"],
    verificationPolicy: "strict",
    preservedDisposition: "false_positive",
    preservedConfidenceBasis: "verified_model",
    historyIntact: true,
    dependencyCoverageComplete: true,
    triggerReproduced: true,
  });
  expect(retained.result).toBe("human_disposition_retained");
  expect(retained.publicationAction).toBe("retain_disposition_silent");
  expect(retained.preservedConfidenceBasis).toBe("verified_model");

  const report = renderPrivateRecheckReport([carried, fixed, regressed, retained]);
  expect(report).toContain("fix_verified");
  expect(report).toContain("disabled");
  expect(report).toContain("human_disposition_retained");
});

test("canApplyRecheckTransition rejects stale workers and closed pull requests", () => {
  expect(
    canApplyRecheckTransition({
      evaluatedHead: "old-sha",
      currentPrHead: "new-sha",
      prOpen: true,
    }),
  ).toEqual({ allowed: false, reason: "stale_head" });

  expect(
    canApplyRecheckTransition({
      evaluatedHead: "head-1",
      currentPrHead: "head-1",
      prOpen: false,
    }),
  ).toEqual({ allowed: false, reason: "pr_closed" });

  expect(
    canApplyRecheckTransition({
      evaluatedHead: "head-2",
      currentPrHead: "head-2",
      prOpen: true,
      latestEventHead: "head-1",
    }),
  ).toEqual({ allowed: true, reason: "head_matches_current" });
});
