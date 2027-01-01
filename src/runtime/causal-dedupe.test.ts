import { expect, test } from "vitest";
import {
  areCausallyEquivalentFindings,
  deriveStableIssueKey,
} from "./causal-dedupe.ts";
import { computeCandidateId } from "./evidence-receipts.ts";
import { computeReviewVerdict } from "./verdict.ts";
import { DEFAULT_REPO_POLICY } from "./repo-policy.ts";

test("Probe 10: distinct adjacent claims in same file and category are both retained", () => {
  const first = {
    path: "list.ts",
    line: 11,
    severity: "high" as const,
    category: "contract" as const,
    body: "Empty result skips reset",
  };
  const second = {
    path: "list.ts",
    line: 12,
    severity: "high" as const,
    category: "contract" as const,
    body: "Cursor skips next page",
  };
  expect(areCausallyEquivalentFindings(first, second)).toBe("distinct");
});

test("two-stage dedupe matches equivalent paraphrases, handles corroborated renames, and leaves uncertain separate", () => {
  const a = {
    path: "src/list.ts",
    line: 11,
    severity: "high" as const,
    category: "contract" as const,
    body: "Cursor zero terminates loop early and skips page",
  };
  const b = {
    path: "src/list.ts",
    line: 12,
    severity: "high" as const,
    category: "contract" as const,
    body: "When cursor is zero the loop terminates early and skips the next page",
  };
  expect(areCausallyEquivalentFindings(a, b)).toBe("equivalent");

  const moved = { ...b, path: "src/pagination/list.ts" };
  // Uncorroborated different paths stay distinct.
  expect(areCausallyEquivalentFindings(a, moved)).toBe("distinct");
  // Corroborated rename alias from diff previousPath matches.
  expect(
    areCausallyEquivalentFindings(a, moved, {
      renameAliases: new Map([["src/list.ts", "src/pagination/list.ts"]]),
    }),
  ).toBe("equivalent");

  // Same predicate/nearby line with ambiguous partial overlap returns uncertain (kept for verifier).
  const partialOverlap = {
    path: "src/list.ts",
    line: 12,
    severity: "medium" as const,
    category: "contract" as const,
    body: "Cursor validation rejects string header tokens",
  };
  expect(areCausallyEquivalentFindings(a, partialOverlap)).toBe("uncertain");
});

test("deriveStableIssueKey ignores head/line shifts while computeCandidateId stays exact per run", () => {
  const keyA = deriveStableIssueKey({
    repository: "acme/app",
    scopedSymbol: "listPages",
    operation: "paginate",
    predicate: "cursor_zero",
    failureType: "early_termination",
  });
  const keyB = deriveStableIssueKey({
    repository: "ACME/app",
    scopedSymbol: "listPages",
    operation: "paginating",
    predicate: "cursor_zero",
    failureType: "early_termination",
  });
  expect(keyA).toBe(keyB);
  expect(keyA.startsWith("issue:")).toBe(true);

  const cand1 = computeCandidateId({ path: "src/list.ts", line: 10, body: "bug" });
  const cand2 = computeCandidateId({ path: "src/list.ts", line: 12, body: "bug" });
  expect(cand1).not.toBe(cand2);
});

test("incomplete verification decision never auto-blocks in computeReviewVerdict", () => {
  const verdict = computeReviewVerdict({
    findings: [
      {
        path: "src/list.ts",
        line: 10,
        severity: "high",
        confidence: "high",
        origin: "model",
        verificationDecision: "incomplete",
        body: "Joint context was dropped",
      },
    ],
    policy: { ...DEFAULT_REPO_POLICY, failOnSeverity: "high" },
    partial: false,
    degradedVerification: true,
  });
  expect(verdict.decision).not.toBe("request_changes");
});
