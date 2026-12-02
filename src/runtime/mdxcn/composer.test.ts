import { expect, test } from "vitest";
import { enforceGitHubCommentBudget, selectCommentPlan } from "./composer.ts";

test("selectCommentPlan keeps trivial PRs minimal and prevents dual verdict banners", () => {
  const trivial = selectCommentPlan({
    command: "review",
    files: [
      {
        path: "README.md",
        patch: "@@ -1 +1 @@\n-a\n+b",
        changedLines: [1],
        additions: 1,
        deletions: 1,
      },
    ],
    findings: [],
    riskCategories: [],
    hasPublicAssetHost: true,
    partial: false,
  });
  expect(trivial.tier).toBe("trivial");
  expect(trivial.includeAsciiMergeSignal).toBe(false);
  expect(trivial.useSvgVerdictBanner).toBe(false);

  const highRiskHosted = selectCommentPlan({
    command: "review",
    files: [{ path: "src/auth.ts", patch: "", changedLines: [1], additions: 20, deletions: 5 }],
    findings: [{ path: "src/auth.ts", line: 1, body: "Bypass", severity: "high" }],
    riskCategories: ["security_auth"],
    hasPublicAssetHost: true,
    partial: false,
  });
  expect(highRiskHosted.tier).toBe("high_risk");
  expect(highRiskHosted.useSvgVerdictBanner).toBe(true);
  expect(highRiskHosted.includeAsciiMergeSignal).toBe(false);

  const highRiskLocal = selectCommentPlan({
    command: "review",
    files: [{ path: "src/auth.ts", patch: "", changedLines: [1], additions: 20, deletions: 5 }],
    findings: [{ path: "src/auth.ts", line: 1, body: "Bypass", severity: "high" }],
    riskCategories: ["security_auth"],
    hasPublicAssetHost: false,
    partial: false,
  });
  expect(highRiskLocal.useSvgVerdictBanner).toBe(false);
  expect(highRiskLocal.includeAsciiMergeSignal).toBe(true);
});

test("enforceGitHubCommentBudget drops details first and always preserves reconciliation marker", () => {
  const marker = "<!-- strivon:run:11111111-1111-4111-8111-111111111111 -->";
  const body = `## Summary\nShort overview.\n\n<details>\n<summary>Big</summary>\n${"x".repeat(900)}\n</details>`;
  const result = enforceGitHubCommentBudget(body, marker, 400);
  expect(result.length).toBeLessThanOrEqual(400);
  expect(result.endsWith(marker)).toBe(true);
  expect(result).toContain("Short overview.");
  expect(result).not.toContain("xxxxxxxx");
});
