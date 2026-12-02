import type { Command, Finding, SnapshotFile } from "../../execution/contracts.ts";
import { selectCommentPlan, type CommentVisualPlan } from "../mdxcn/composer.ts";
import type { RiskCategory } from "../risk-profile.ts";
import { isPublicCamoReachableUrl } from "./badges.ts";

export type VisualDirectorDecision = {
  plan: CommentVisualPlan;
  assetMode: "self_hosted_svg" | "text_only";
  verdictMode: "svg_card" | "mdxcn_meter" | "compact_line";
  badgeMode: "svg_picture" | "text_pill";
  triggerMode: "signed_links" | "command_hints";
  maxFilesShown: number;
};

/**
 * Visual Director: chooses the highest-signal, lowest-noise visual composition for each PR
 * command based on diff complexity, risk profile, and whether public HTTPS assets are reachable.
 */
export function decideCommentVisuals(options: {
  command: Command;
  files: readonly SnapshotFile[];
  findings: readonly Finding[];
  riskCategories: readonly RiskCategory[];
  publicBaseUrl?: string | null;
  hasTriggerSecret?: boolean;
  enableTriggers?: boolean;
  partial: boolean;
}): VisualDirectorDecision {
  const hasPublicAssetHost = isPublicCamoReachableUrl(options.publicBaseUrl);
  const plan = selectCommentPlan({
    command: options.command,
    files: options.files,
    findings: options.findings,
    riskCategories: options.riskCategories,
    hasPublicAssetHost,
    partial: options.partial,
  });

  const verdictMode: VisualDirectorDecision["verdictMode"] = plan.useSvgVerdictBanner
    ? "svg_card"
    : plan.includeAsciiMergeSignal
      ? "mdxcn_meter"
      : "compact_line";

  const badgeMode: VisualDirectorDecision["badgeMode"] = hasPublicAssetHost
    ? "svg_picture"
    : "text_pill";

  const canSignTriggers =
    hasPublicAssetHost &&
    Boolean(options.hasTriggerSecret) &&
    options.enableTriggers !== false;

  return {
    plan,
    assetMode: hasPublicAssetHost ? "self_hosted_svg" : "text_only",
    verdictMode,
    badgeMode,
    triggerMode: canSignTriggers ? "signed_links" : "command_hints",
    maxFilesShown: plan.tier === "trivial" ? 5 : 8,
  };
}
