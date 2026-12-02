import type { Command, Finding, SnapshotFile } from "../../execution/contracts.ts";
import type { RiskCategory } from "../risk-profile.ts";

export type PrComplexityTier = "trivial" | "standard" | "high_risk";

export type CommentVisualPlan = {
  tier: PrComplexityTier;
  useSvgVerdictBanner: boolean;
  includeAsciiMergeSignal: boolean;
  includeWalkthrough: boolean;
  includeVerificationCheck: boolean;
  includeModuleTree: boolean;
  collapseWalkthrough: boolean;
  maxMdxcnFigures: number;
};

/**
 * Product-engineering component selector: decides which visuals earn space in a PR comment
 * so small PRs stay crisp while large/risky PRs surface blast radius without clutter.
 */
export function selectCommentPlan(options: {
  command: Command | "diagram";
  files: readonly SnapshotFile[];
  findings: readonly Finding[];
  riskCategories: readonly RiskCategory[];
  hasPublicAssetHost: boolean;
  partial: boolean;
}): CommentVisualPlan {
  const { command, files, findings, riskCategories, hasPublicAssetHost, partial } = options;
  const totalChurn = files.reduce((sum, f) => sum + (f.additions ?? 0) + (f.deletions ?? 0), 0);
  const hasHighFinding = findings.some((f) => f.severity === "high");
  const hasSecurityOrConcurrency =
    riskCategories.includes("security_auth") || riskCategories.includes("concurrency_state");

  const isTrivial =
    command === "review" &&
    files.length <= 3 &&
    findings.length === 0 &&
    totalChurn <= 60 &&
    !hasSecurityOrConcurrency &&
    !partial;

  const isHighRisk =
    hasHighFinding ||
    findings.length >= 3 ||
    files.length >= 8 ||
    hasSecurityOrConcurrency ||
    totalChurn >= 350;

  const tier: PrComplexityTier = isHighRisk ? "high_risk" : isTrivial ? "trivial" : "standard";

  if (command === "diagram") {
    return {
      tier,
      useSvgVerdictBanner: false,
      includeAsciiMergeSignal: false,
      includeWalkthrough: false,
      includeVerificationCheck: false,
      includeModuleTree: true,
      collapseWalkthrough: false,
      maxMdxcnFigures: 1,
    };
  }

  if (command === "describe") {
    return {
      tier,
      useSvgVerdictBanner: false,
      includeAsciiMergeSignal: false,
      includeWalkthrough: files.length >= 2,
      includeVerificationCheck: files.length >= 3 || partial,
      includeModuleTree: files.length >= 5,
      collapseWalkthrough: false,
      maxMdxcnFigures: 2,
    };
  }

  if (command === "ask") {
    return {
      tier,
      useSvgVerdictBanner: false,
      includeAsciiMergeSignal: false,
      includeWalkthrough: false,
      includeVerificationCheck: false,
      includeModuleTree: false,
      collapseWalkthrough: false,
      maxMdxcnFigures: 1,
    };
  }

  if (tier === "trivial") {
    return {
      tier,
      useSvgVerdictBanner: false,
      includeAsciiMergeSignal: false,
      includeWalkthrough: false,
      includeVerificationCheck: false,
      includeModuleTree: false,
      collapseWalkthrough: false,
      maxMdxcnFigures: 0,
    };
  }

  // Never render both an SVG verdict card and an ASCII Merge Signal box simultaneously.
  const useSvgVerdictBanner = tier === "high_risk" && hasPublicAssetHost;
  return {
    tier,
    useSvgVerdictBanner,
    includeAsciiMergeSignal: !useSvgVerdictBanner,
    includeWalkthrough: files.length >= 3,
    includeVerificationCheck: findings.length > 0 || files.length >= 3 || partial,
    includeModuleTree: false,
    collapseWalkthrough: true,
    maxMdxcnFigures: 2,
  };
}

/**
 * Enforces GitHub's 65,536-character comment ceiling by trimming collapsed `<details>`
 * sections first and always preserving the trailing reconciliation marker.
 */
export function enforceGitHubCommentBudget(
  bodyWithoutMarker: string,
  marker: string,
  maxChars = 60_000,
): string {
  const suffix = marker ? `\n\n${marker}` : "";
  const available = Math.max(256, maxChars - suffix.length);
  let current = bodyWithoutMarker.trim();

  if (current.length <= available) {
    return `${current}${suffix}`;
  }

  // Drop collapsible <details> blocks from last to first before truncating visible prose.
  const detailsRe = /<details>[\s\S]*?<\/details>/g;
  const matches = [...current.matchAll(detailsRe)];
  for (let i = matches.length - 1; i >= 0 && current.length > available; i--) {
    const m = matches[i]!;
    if (m.index !== undefined) {
      current =
        `${current.slice(0, m.index).trimEnd()}\n\n${current.slice(m.index + m[0].length).trimStart()}`.trim();
    }
  }

  if (current.length > available) {
    const notice = "\n\n_(Truncated to fit GitHub comment size limits.)_";
    const sliceLen = Math.max(0, available - notice.length);
    current = `${current.slice(0, sliceLen).trimEnd()}${notice}`;
  }

  return `${current}${suffix}`;
}
