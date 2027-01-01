import type {
  Finding,
  GeneratedOutput,
  HygieneCheckResult,
  HygieneGateReport,
  Run,
  SnapshotFile,
} from "../execution/contracts.ts";
import { buildClaudeFixUrl, buildCodexFixUrl, formatPromptToggleBlock } from "./fix-links.ts";
import { enforceGitHubCommentBudget } from "./mdxcn/composer.ts";
import { fence } from "./mdxcn/frame.ts";
import { asciiCheck, type CheckLine } from "./mdxcn/graphs.ts";
import { asciiMergeSignal, asciiModuleTree, type GradeLetter } from "./mdxcn/strivon-components.ts";
import { computeMergeSignal } from "./merge-signal.ts";
import type { RiskCategory } from "./risk-profile.ts";
import { buildTriggerActionUrl, type TriggerAction } from "./triggers/token.ts";
import { buildGithubBlobUrl } from "./diagram/mermaid.ts";
import { renderBadgePictureHtml } from "./visuals/badges.ts";
import { buildVerdictCardPictureHtml } from "./visuals/cards.ts";
import { decideCommentVisuals, type VisualDirectorDecision } from "./visuals/director.ts";

export type RenderCommentContext = {
  run: Run;
  output: GeneratedOutput;
  headSha: string;
  headBranch?: string | null;
  files?: readonly SnapshotFile[];
  marker: string;
  publicBaseUrl?: string | null;
  triggerSecret?: string | null;
  enableTriggers?: boolean;
  enableFixLinks?: boolean;
};

function severityToPriority(severity: Finding["severity"]): {
  slug: "p0" | "p1" | "p2";
  label: "P0" | "P1" | "P2";
  glyph: string;
} {
  if (severity === "high") return { slug: "p0", label: "P0", glyph: "🔴" };
  if (severity === "medium") return { slug: "p1", label: "P1", glyph: "🟠" };
  return { slug: "p2", label: "P2", glyph: "🟡" };
}

function normalizeCategorySlug(
  category?: string,
): "security" | "concurrency" | "reliability" | "contract" | null {
  if (!category) return null;
  const lower = category.toLowerCase();
  if (lower.includes("sec") || lower.includes("auth")) return "security";
  if (lower.includes("concur") || lower.includes("race") || lower.includes("state"))
    return "concurrency";
  if (lower.includes("contract") || lower.includes("api") || lower.includes("schema"))
    return "contract";
  if (lower.includes("reliab") || lower.includes("error") || lower.includes("resource"))
    return "reliability";
  return null;
}

function buildTriggerBar(ctx: RenderCommentContext, decision: VisualDirectorDecision): string {
  const actions: { action: TriggerAction; slug: string; label: string; cmd: string }[] = [
    { action: "review", slug: "re-review", label: "Re-review", cmd: "/review" },
    { action: "improve", slug: "improve", label: "Improve", cmd: "/improve" },
    { action: "describe", slug: "describe", label: "Describe", cmd: "/describe" },
    { action: "diagram", slug: "diagram", label: "Diagram", cmd: "/diagram" },
  ];

  if (
    decision.triggerMode === "signed_links" &&
    ctx.publicBaseUrl &&
    ctx.triggerSecret &&
    /^[a-fA-F0-9]{7,64}$/.test(ctx.headSha)
  ) {
    const base = ctx.publicBaseUrl;
    const secret = ctx.triggerSecret;
    const links = actions.map((item) => {
      const url = buildTriggerActionUrl(
        base,
        {
          installationId: ctx.run.installationId,
          owner: ctx.run.owner,
          repository: ctx.run.repository,
          prNumber: ctx.run.prNumber,
          headSha: ctx.headSha,
          action: item.action,
        },
        secret,
      );
      if (decision.badgeMode === "svg_picture") {
        return `<a href="${url}">${renderBadgePictureHtml(base, item.slug, item.label)}</a>`;
      }
      return `[${item.label}](${url})`;
    });
    return decision.badgeMode === "svg_picture" ? links.join(" ") : links.join(" · ");
  }

  return "";
}

function renderFooter(ctx: RenderCommentContext, decision: VisualDirectorDecision): string {
  const shortSha = ctx.headSha.slice(0, 7);
  const triggerPart =
    decision.triggerMode === "signed_links"
      ? ""
      : " · Commands: `/review` · `/improve` · `/describe` · `/diagram` · `/ask <question>`";
  return `---\n<sub>Reviewed by <b>Strivon</b> at <code>${shortSha}</code>${triggerPart}</sub>`;
}

/** Renders an inline diff finding card with optional AI prompt toggle and Fix in Claude/Codex buttons. */
export function renderInlineFindingComment(options: {
  run: Run;
  finding: Finding;
  headBranch?: string | null;
  publicBaseUrl?: string | null;
  useSvgBadges?: boolean;
  enableFixLinks?: boolean;
}): string {
  const { run, finding, headBranch, publicBaseUrl, useSvgBadges, enableFixLinks = true } = options;
  const prio = severityToPriority(finding.severity);
  const catSlug = normalizeCategorySlug(finding.category);

  const sevBadge =
    useSvgBadges && publicBaseUrl
      ? renderBadgePictureHtml(publicBaseUrl, prio.slug, prio.label, true)
      : `${prio.glyph} **${prio.label}**`;

  const catBadge = catSlug
    ? useSvgBadges && publicBaseUrl
      ? ` ${renderBadgePictureHtml(publicBaseUrl, catSlug, catSlug, true)}`
      : ` · \`${catSlug}\``
    : "";

  const heading = finding.title ? ` **${finding.title.trim()}**` : "";
  const header = `${sevBadge}${catBadge}${heading}`;

  const sections: string[] = [header, "", finding.body.trim()];

  if (enableFixLinks) {
    const fixCtx = {
      owner: run.owner,
      repository: run.repository,
      prNumber: run.prNumber,
      headBranch,
      finding,
    };
    sections.push("", formatPromptToggleBlock(fixCtx));
    const claudeUrl = buildClaudeFixUrl(fixCtx);
    const codexUrl = buildCodexFixUrl(fixCtx);
    if (useSvgBadges && publicBaseUrl) {
      sections.push(
        "",
        `<a href="${claudeUrl}">${renderBadgePictureHtml(publicBaseUrl, "fix-claude", "Fix in Claude")}</a> <a href="${codexUrl}">${renderBadgePictureHtml(publicBaseUrl, "fix-codex", "Fix in Codex")}</a>`,
      );
    } else {
      sections.push("", `[Fix in Claude](${claudeUrl}) · [Fix in Codex](${codexUrl})`);
    }
  }

  return sections.join("\n");
}

function renderFilesTable(
  ctx: RenderCommentContext,
  fileGrades: {
    path: string;
    grade: string;
    reason: string;
    additions: number;
    deletions: number;
  }[],
  maxVisible: number,
): string {
  if (fileGrades.length === 0) return "";
  const formatRow = (f: (typeof fileGrades)[number]) => {
    const url = buildGithubBlobUrl(
      {
        owner: ctx.run.owner,
        repository: ctx.run.repository,
        headSha: ctx.headSha,
        sourceHost: ctx.run.sourceHost,
      },
      f.path,
    );
    return `| **${f.grade}** | [\`${f.path}\`](${url}) | ${f.reason} | \`+${f.additions} / -${f.deletions}\` |`;
  };

  const visible = fileGrades.slice(0, maxVisible);
  const hidden = fileGrades.slice(maxVisible);
  const tableHeader = ["| Grade | File | Assessment | Diff |", "| :---: | :--- | :--- | ---: |"];
  const lines = ["### Important Files Changed", "", ...tableHeader, ...visible.map(formatRow)];

  if (hidden.length > 0) {
    lines.push(
      "",
      "<details>",
      `<summary>Show ${hidden.length} additional file${hidden.length === 1 ? "" : "s"}</summary>`,
      "",
      ...tableHeader,
      ...hidden.map(formatRow),
      "",
      "</details>",
    );
  }
  return lines.join("\n");
}

function slotMarkerFor(run: Run): string {
  if (run.command === "ask" && run.replyToCommentId) return "";
  const slot =
    run.command === "describe" ? "describe" : run.command === "diagram" ? "diagram" : "summary";
  return `<!-- strivon:slot:${slot} -->`;
}

function renderHygieneTable(hygiene: HygieneGateReport | undefined): string {
  if (!hygiene || hygiene.checks.length === 0) return "";
  const statusLabel: Record<HygieneCheckResult["status"], string> = {
    pass: "✅ Pass",
    warn: "⚠️ Warn",
    fail: "❌ Fail",
  };
  const rows = hygiene.checks.map((check) => {
    const detail = check.detail.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
    return `| ${check.label} | ${statusLabel[check.status]} | ${detail} |`;
  });
  return [
    "### PR Hygiene Gates",
    "",
    "| Gate | Status | Details |",
    "| :--- | :---: | :--- |",
    ...rows,
  ].join("\n");
}

/** Renders the top-level GitHub comment for `review`, `describe`, `diagram`, or `ask`. */
export function renderPrComment(ctx: RenderCommentContext): string {
  const { run, output, headSha, marker, publicBaseUrl } = ctx;
  const files = ctx.files ?? [];
  const activeFindings = output.observations ?? output.findings;
  const riskCategories = (output.riskCategories ?? []) as RiskCategory[];
  const decision = decideCommentVisuals({
    command: run.command,
    files,
    findings: activeFindings,
    riskCategories,
    publicBaseUrl,
    hasTriggerSecret: Boolean(ctx.triggerSecret),
    enableTriggers: ctx.enableTriggers,
    partial: output.partial,
  });

  if (run.command === "diagram") {
    return renderDiagramComment(ctx, decision);
  }

  if (run.command === "describe") {
    return renderDescribeComment(ctx, decision);
  }

  if (run.command === "ask") {
    const parts = [output.body.trim()];
    const bar = buildTriggerBar(ctx, decision);
    if (bar && !run.replyToCommentId) parts.push("", bar);
    if (!run.replyToCommentId) parts.push("", renderFooter(ctx, decision));
    const slot = slotMarkerFor(run);
    return enforceGitHubCommentBudget(
      slot ? `${slot}\n${parts.join("\n")}` : parts.join("\n"),
      marker,
    );
  }

  // Review / Improve summary comment
  const signal =
    output.mergeSignal ??
    computeMergeSignal({
      files,
      findings: activeFindings,
      riskCategories,
      partial: output.partial,
    });

  const sections: string[] = [];
  const bar = buildTriggerBar(ctx, decision);
  if (bar) sections.push(bar);

  sections.push(
    `### Strivon Review · Merge Signal \`Grade ${signal.grade}\` (${signal.score}/100)`,
  );

  if (decision.verdictMode === "svg_card" && publicBaseUrl) {
    sections.push(
      buildVerdictCardPictureHtml(publicBaseUrl, {
        score: signal.score,
        grade: signal.grade,
        verdictLabel: signal.verdictLabel,
        filesCount: files.length || signal.fileGrades.length,
        additions: files.reduce((s, f) => s + (f.additions ?? 0), 0),
        deletions: files.reduce((s, f) => s + (f.deletions ?? 0), 0),
        findingsCount: activeFindings.length,
        riskTags: signal.riskTags,
      }),
    );
  } else if (decision.verdictMode === "mdxcn_meter") {
    sections.push(
      fence(
        asciiMergeSignal({
          score: signal.score,
          grade: signal.grade as GradeLetter,
          filesCount: files.length || signal.fileGrades.length,
          additions: files.reduce((s, f) => s + (f.additions ?? 0), 0),
          deletions: files.reduce((s, f) => s + (f.deletions ?? 0), 0),
          testFilesCount: files.filter((f) => /\.(test|spec)\.|_test\./i.test(f.path)).length,
          riskTags: signal.riskTags,
        }),
      ),
    );
  } else {
    sections.push(`**${signal.verdictLabel}** · ${activeFindings.length} findings`);
  }

  sections.push(output.body.trim());

  const filesTable = renderFilesTable(ctx, signal.fileGrades, decision.maxFilesShown);
  if (filesTable) sections.push(filesTable);

  const hygieneTable = renderHygieneTable(output.hygiene);
  if (hygieneTable) sections.push(hygieneTable);

  if (output.sarifAdjudication && output.sarifAdjudication.totalAlerts > 0) {
    const { confirmedCount, uncorroboratedCount, totalAlerts } = output.sarifAdjudication;
    sections.push(
      `Static analysis adjudication: **${confirmedCount}** confirmed, **${uncorroboratedCount}** uncorroborated of **${totalAlerts}** external alerts.`,
    );
  }

  if (decision.plan.includeVerificationCheck && files.length > 0) {
    const checkItems: CheckLine[] = [
      { label: "diff lines anchored", done: true },
      {
        label: "partial coverage",
        done: !output.partial,
        note: output.partial ? "diff limits hit" : "full scope",
      },
      {
        label: "blocking issues",
        done: activeFindings.every((f) => f.severity !== "high"),
        note: `${activeFindings.length} finding${activeFindings.length === 1 ? "" : "s"}`,
      },
    ];
    sections.push(
      [
        "<details>",
        `<summary>Verification Matrix (mdxcn)</summary>`,
        "",
        fence(asciiCheck({ title: "verification", items: checkItems })),
        "",
        "</details>",
      ].join("\n"),
    );
  }

  if (output.annotationFindings?.length) {
    const rows = output.annotationFindings
      .slice(0, 20)
      .map(
        (f) =>
          `| **${f.severity}** | \`${f.path}:${f.line}\` | ${f.body.replace(/\s+/g, " ").slice(0, 240)} |`,
      );
    sections.push(
      [
        "<details>",
        `<summary>Out-of-diff findings (${output.annotationFindings.length}) — annotations on untouched files</summary>`,
        "",
        "| Severity | Location | Finding |",
        "| :--- | :--- | :--- |",
        ...rows,
        "",
        "</details>",
      ].join("\n"),
    );
  }

  if (output.findings.length > 0) {
    const highCount = output.findings.filter((f) => f.severity === "high").length;
    const alertType = highCount > 0 ? "CAUTION" : "WARNING";
    sections.push(
      `> [!${alertType}]\n> **${output.findings.length} inline finding${output.findings.length === 1 ? "" : "s"}** posted on changed lines — expand **Prompt To Fix With AI** or use **Fix in Claude / Codex** inside any comment.`,
    );
  } else if (activeFindings.length > 0) {
    const highCount = activeFindings.filter((f) => f.severity === "high").length;
    const alertType = highCount > 0 ? "CAUTION" : "WARNING";
    sections.push(
      `> [!${alertType}]\n> **${activeFindings.length} open finding${activeFindings.length === 1 ? "" : "s"}** ${activeFindings.length === 1 ? "remains" : "remain"} active from earlier review comments.`,
    );
  } else if (output.partial) {
    sections.push(
      `> [!NOTE]\n> Coverage is partial: some files or diff patches exceeded configured review limits.`,
    );
  }

  sections.push(renderFooter(ctx, decision));
  void headSha;
  const slot = slotMarkerFor(run);
  return enforceGitHubCommentBudget(
    slot ? `${slot}\n${sections.join("\n\n")}` : sections.join("\n\n"),
    marker,
  );
}

function renderDescribeComment(
  ctx: RenderCommentContext,
  decision: VisualDirectorDecision,
): string {
  const files = ctx.files ?? [];
  const sections: string[] = [`## Proposed PR description`, ctx.output.body.trim()];

  if (decision.plan.includeModuleTree && files.length > 0) {
    sections.push(
      fence(
        asciiModuleTree({
          title: "module tree",
          files: files.slice(0, 14).map((f) => ({
            path: f.path,
            note: `+${f.additions ?? 0}/-${f.deletions ?? 0}`,
          })),
        }),
      ),
    );
  }

  sections.push(`Reviewed commit: \`${ctx.headSha}\``);
  const bar = buildTriggerBar(ctx, decision);
  if (bar) sections.push(bar);
  sections.push(renderFooter(ctx, decision));
  const slot = slotMarkerFor(ctx.run);
  return enforceGitHubCommentBudget(
    slot ? `${slot}\n${sections.join("\n\n")}` : sections.join("\n\n"),
    ctx.marker,
  );
}

function renderDiagramComment(ctx: RenderCommentContext, decision: VisualDirectorDecision): string {
  const diagram = ctx.output.diagram;
  const shortSha = ctx.headSha.slice(0, 7);
  const sections: string[] = [];
  const bar = buildTriggerBar(ctx, decision);
  if (bar) sections.push(bar);

  sections.push(`### Strivon Architecture Diagram · \`${shortSha}\``);

  if (!diagram) {
    sections.push(ctx.output.body.trim());
    sections.push(renderFooter(ctx, decision));
    const slot = slotMarkerFor(ctx.run);
    return enforceGitHubCommentBudget(
      slot ? `${slot}\n${sections.join("\n\n")}` : sections.join("\n\n"),
      ctx.marker,
    );
  }

  if (diagram.explanation) sections.push(diagram.explanation);

  sections.push(`\`\`\`mermaid\n${diagram.mermaid}\n\`\`\``);

  if (diagram.tree) {
    sections.push(fence(diagram.tree));
  }

  if (diagram.sourceLinks.length > 0) {
    const rows = diagram.sourceLinks.map((link) => {
      const url = buildGithubBlobUrl(
        {
          owner: ctx.run.owner,
          repository: ctx.run.repository,
          headSha: ctx.headSha,
          sourceHost: ctx.run.sourceHost,
        },
        link.path,
      );
      const badge = link.changed ? "PR modified" : "context";
      const desc = link.description ?? "—";
      return `| **${link.label}** | [\`${link.path}\`](${url}) | ${badge} — ${desc} |`;
    });
    sections.push(
      [
        "<details>",
        "<summary>Source Links — click any node above or jump directly below</summary>",
        "",
        "| Component | File | Scope |",
        "| :--- | :--- | :--- |",
        ...rows,
        "",
        "</details>",
      ].join("\n"),
    );
  }

  sections.push(renderFooter(ctx, decision));
  const slot = slotMarkerFor(ctx.run);
  return enforceGitHubCommentBudget(
    slot ? `${slot}\n${sections.join("\n\n")}` : sections.join("\n\n"),
    ctx.marker,
  );
}
