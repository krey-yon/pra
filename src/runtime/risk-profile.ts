import type { SnapshotFile } from "../execution/contracts.ts";

export type RiskCategory =
  | "security_auth"
  | "concurrency_state"
  | "api_contract"
  | "test_gaps";

export type RiskProfile = {
  categories: RiskCategory[];
  summary: string;
  guidance: string[];
};

const categoryRules: {
  category: RiskCategory;
  label: string;
  pathMatch: RegExp;
  patchMatch: RegExp;
  instruction: string;
}[] = [
  {
    category: "security_auth",
    label: "auth/security",
    pathMatch: /(auth|oauth|jwt|session|crypto|secret|permission|acl|rbac|security|webhook|proxy|ssrf)/i,
    patchMatch: /\b(hmac|timingSafeEqual|verify|authorize|permission|sql|SELECT\b|INSERT\b|UPDATE\b|DELETE\b|fetch\(|exec\(|spawn\()/i,
    instruction:
      "SECURITY PASS: Verify authentication, actor permission checks, signature verification, SQL parameterization, SSRF guards, and secret redaction on every modified trust boundary.",
  },
  {
    category: "concurrency_state",
    label: "concurrency/state",
    pathMatch: /(worker|queue|store|lock|lease|orchestrat|migration|cache|transaction|pool)/i,
    patchMatch: /\b(Promise\.all|Promise\.race|mutex|semaphore|lease|fence|FOR UPDATE|BEGIN|COMMIT|setInterval|setTimeout|Map\b|new Set\()/i,
    instruction:
      "CONCURRENCY & STATE PASS: Trace concurrent executions, lease/lock expiry, transaction boundaries, TOCTOU races, partial writes, and error-path cleanup.",
  },
  {
    category: "api_contract",
    label: "api/schema-contract",
    pathMatch: /(contract|schema|route|api|controller|endpoint|migration|types\.ts|cli)/i,
    patchMatch: /\b(export (type|interface|function|class|const)|ALTER TABLE|CREATE TABLE|JSON\.parse|status\(?\d{3})/i,
    instruction:
      "CONTRACT PASS: Check backward compatibility of changed exports, API payloads, schemas, null/undefined handling, and caller assumptions across files.",
  },
];

function isTestFile(path: string): boolean {
  return (
    /\.(test|spec)\.[cm]?[jt]sx?$/i.test(path) ||
    /_test\.(go|py|rs)$/i.test(path) ||
    path.includes("/__tests__/") ||
    path.startsWith("tests/")
  );
}

/**
 * Deterministic pre-review classifier that activates domain-specific review instructions
 * only for risk profiles actually present in the PR diff.
 */
export function buildRiskProfile(files: readonly SnapshotFile[]): RiskProfile {
  const active = new Map<RiskCategory, { label: string; instruction: string }>();

  let touchedCodeFiles = 0;
  let touchedTestFiles = 0;

  for (const file of files) {
    if (isTestFile(file.path)) {
      touchedTestFiles++;
      continue;
    }
    const lower = file.path.toLowerCase();
    const isDocOrConfig =
      lower.endsWith(".md") || lower.endsWith(".txt") || lower.startsWith("docs/");
    if (!isDocOrConfig) touchedCodeFiles++;

    for (const rule of categoryRules) {
      if (active.has(rule.category)) continue;
      if (rule.pathMatch.test(file.path) || rule.patchMatch.test(file.patch)) {
        active.set(rule.category, { label: rule.label, instruction: rule.instruction });
      }
    }
  }

  if (touchedCodeFiles >= 2 && touchedTestFiles === 0) {
    active.set("test_gaps", {
      label: "untested-logic-changes",
      instruction:
        "TESTING PASS: Multiple runtime files changed with no test files in this PR; verify whether critical branches or regressions lack test assertions.",
    });
  }

  const categories = [...active.keys()];
  const labels = [...active.values()].map((v) => v.label);
  const guidance = [...active.values()].map((v) => v.instruction);

  return {
    categories,
    summary: labels.length > 0 ? labels.join(", ") : "standard-correctness",
    guidance,
  };
}
