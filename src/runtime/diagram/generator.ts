import type { Api, Model } from "@earendil-works/pi-ai";
import type { DiagramOutput, ModelUsage, Run, Snapshot } from "../../execution/contracts.ts";
import { runBoundedAgentLoop, type CompleteFn } from "../agent-loop.ts";
import type { RunBudget } from "../tools/budget.ts";
import { resolveToolAllowlist } from "../tools/registry.ts";
import { formatContextPrompt } from "../prompts.ts";
import { cleanHtmlComments } from "../line-anchor.ts";
import { parseDiagramPayload, type DiagramGraph, type DiagramNode } from "./graph.ts";
import {
  buildDiagramModuleTree,
  buildDiagramSourceLinks,
  compileDiagramToMermaid,
} from "./mermaid.ts";
import { buildPrSourceIndex } from "./source-index.ts";
import { buildKnownPathSet, validateAndSanitizeDiagramGraph } from "./validator.ts";

export function buildDiagramSystemPrompt(hasTools: boolean, focus?: string | null): string {
  return [
    "You are Strivon's Architecture Diagram Planner (inspired by GitDiagram).",
    "Analyze the pull request diff, <pr_source_index>, <change_impact_summary>, and repository files to produce an accurate component & data-flow architecture map of what this PR changes and how it connects to surrounding modules.",
    focus?.trim() ? `USER FOCUS: ${focus.trim().slice(0, 400)}` : "",
    "",
    "DIAGRAM EVIDENCE RULES:",
    "- Cite ONLY exact repository paths present in <pr_source_index>, <changed_files>, or tool outputs. Never invent paths.",
    "- Group related components into 1-5 cohesive subsystem `groups` (e.g. intake, runtime, storage, ui).",
    "- Keep node labels concise (2-4 words) and edge labels to 1-3 action verbs.",
    "- Shapes: `database` for stores/tables/caches, `queue` for job queues/brokers, `circle` for external actors/APIs, `hexagon` for routers/gates, `box` for modules/services.",
    '- Set `evidencePath` on each edge to the caller/wiring file that proves the relationship, or use `style: "dashed"` if inferred.',
    "- Exclude test files unless the PR primarily modifies test harnesses; focus on runtime/product architecture (5-14 nodes).",
    hasTools
      ? "- Use `read_file` or `search_code` sparingly only if caller relationships are unclear from the diff."
      : "- Rely strictly on the provided snapshot and source index.",
    "",
    'OUTPUT FORMAT — Return ONLY valid JSON (no prose outside JSON): {"explanation":"60-100 word architecture overview","graph":{"groups":[{"id":"snake_id","label":"Group Label","description":null}],"nodes":[{"id":"snake_id","label":"Component","type":"service","description":"short role","groupId":"snake_id","path":"exact/repo/path.ts","shape":"box","changed":true}],"edges":[{"from":"a","to":"b","label":"calls","style":"solid","evidencePath":"exact/caller.ts"}]}}',
    "Never emit HTML comments (`<!-- ... -->`) in any field.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Deterministic fallback graph built directly from PR snapshot files if model output fails. */
export function buildFallbackDiagramGraph(snapshot: Snapshot): DiagramGraph {
  const dirs = new Map<string, typeof snapshot.files>();
  for (const file of snapshot.files.slice(0, 12)) {
    const dir = file.path.includes("/") ? file.path.split("/").slice(0, -1).join("/") : "root";
    const list = dirs.get(dir) ?? [];
    list.push(file);
    dirs.set(dir, list);
  }

  const groups = [...dirs.keys()].slice(0, 6).map((dir, i) => ({
    id: `grp_${i}`,
    label: dir === "root" ? "Repository Root" : dir,
    description: null,
  }));

  const nodes: DiagramNode[] = [];
  let idx = 0;
  for (const [dirIdx, [, files]] of [...dirs.entries()].slice(0, 6).entries()) {
    for (const f of files.slice(0, 3)) {
      const baseName = f.path.split("/").at(-1) ?? f.path;
      nodes.push({
        id: `n_${idx++}`,
        label: baseName.replace(/\.[^.]+$/, ""),
        type: "module",
        description: `${f.status ?? "modified"} (+${f.additions ?? 0}/-${f.deletions ?? 0})`,
        groupId: `grp_${dirIdx}`,
        path: f.path,
        shape: /\b(store|db|migration|cache|artifacts)\b/i.test(f.path)
          ? "database"
          : /\b(queue|worker|boss)\b/i.test(f.path)
            ? "queue"
            : "box",
        changed: true,
      });
    }
  }

  if (nodes.length === 0) {
    nodes.push({
      id: "pr_root",
      label: "PR Changes",
      type: "module",
      description: snapshot.title.slice(0, 120),
      groupId: null,
      path: null,
      shape: "box",
      changed: true,
    });
  }

  return { groups, nodes, edges: [] };
}

function addUsage(
  base: ModelUsage | null,
  extra: ModelUsage | null | undefined,
): ModelUsage | null {
  if (!extra) return base;
  if (!base) return extra;
  const sum = (a: number | null, b: number | null) =>
    a === null && b === null ? null : (a ?? 0) + (b ?? 0);
  return {
    provider: base.provider,
    model: base.model,
    resolvedModel: extra.resolvedModel || base.resolvedModel,
    inputTokens: sum(base.inputTokens, extra.inputTokens),
    outputTokens: sum(base.outputTokens, extra.outputTokens),
    cacheReadTokens: sum(base.cacheReadTokens, extra.cacheReadTokens),
    cacheWriteTokens: sum(base.cacheWriteTokens, extra.cacheWriteTokens),
  };
}

/**
 * Generates a validated GitDiagram-style architecture graph, Mermaid diagram with clickable
 * PR source links, mdxcn module tree, and source index for `/diagram` runs.
 */
export async function generatePrDiagram(options: {
  run: Run;
  snapshot: Snapshot;
  model: Model<Api>;
  complete: CompleteFn;
  provider: string;
  modelId: string;
  budget: number;
  maxTokens: number;
  compactionThresholdBytes: number;
  runBudget?: RunBudget;
  signal: AbortSignal;
}): Promise<{ diagram: DiagramOutput; partial: boolean; usage: ModelUsage | null }> {
  const {
    run,
    snapshot,
    model,
    complete,
    provider,
    modelId,
    budget,
    maxTokens,
    compactionThresholdBytes,
    signal,
  } = options;

  const sourceIndex = buildPrSourceIndex(snapshot);
  const { knownPaths, changedFiles } = buildKnownPathSet(snapshot, sourceIndex.extraKnownPaths);
  const toolAllowlist = resolveToolAllowlist({
    phase: "investigation",
    repoPolicy: snapshot.repoPolicy,
  });
  const hasTools = snapshot.repoTools !== undefined && toolAllowlist.size > 0;
  const systemPrompt = buildDiagramSystemPrompt(hasTools, run.question);

  const packed = formatContextPrompt({
    run,
    snapshot,
    files: snapshot.files,
    budgetBytes: Math.max(
      4_000,
      budget - Buffer.byteLength(sourceIndex.formattedBlock, "utf8") - 512,
    ),
  });
  const basePrompt = `${packed.text}\n\n<pr_source_index>\n${sourceIndex.formattedBlock}\n</pr_source_index>`;

  let totalUsage: ModelUsage | null = null;
  let chosenExplanation = "";
  let chosenGraph: DiagramGraph | null = null;
  let feedback = "";

  for (let attempt = 0; attempt < 2 && !signal.aborted; attempt++) {
    const userPrompt = feedback
      ? `${basePrompt}\n\n<previous_validation_errors>\n${feedback}\nFix these issues and return ONLY valid JSON.\n</previous_validation_errors>`
      : basePrompt;

    const res = await runBoundedAgentLoop({
      model,
      complete,
      systemPrompt,
      userPrompt,
      maxTokens,
      compactionThresholdBytes,
      maxTurns: hasTools && attempt === 0 ? 3 : 1,
      provider,
      modelId,
      repoTools: snapshot.repoTools,
      allowedTools: toolAllowlist,
      runBudget: options.runBudget,
      reviewScope: {
        runId: run.id,
        headSha: snapshot.headSha,
        bundleKey: "diagram",
        pass: 0,
        role: "review",
        attempt: run.attempts,
      },
      trace: snapshot.trace,
      sessionId: `${run.owner}/${run.repository}#${run.prNumber}:${snapshot.headSha}`,
      cacheRetention: "short",
      signal,
    });
    totalUsage = addUsage(totalUsage, res.usage);

    const parsed = parseDiagramPayload(res.text);
    if (!parsed.payload) {
      feedback = parsed.errors.join(" ");
      continue;
    }

    const validated = validateAndSanitizeDiagramGraph(
      parsed.payload.graph,
      knownPaths,
      changedFiles,
    );
    chosenExplanation = cleanHtmlComments(parsed.payload.explanation).trim();
    chosenGraph = validated.sanitized;
    if (validated.valid) break;
    feedback = validated.issues
      .map((i) => i.message)
      .slice(0, 6)
      .join(" ");
  }

  if (!chosenGraph || chosenGraph.nodes.length === 0) {
    chosenGraph = buildFallbackDiagramGraph(snapshot);
    chosenExplanation =
      chosenExplanation ||
      `Architecture overview across ${snapshot.files.length} changed file${snapshot.files.length === 1 ? "" : "s"} in PR #${run.prNumber}.`;
  }

  const target = {
    owner: run.owner,
    repository: run.repository,
    headSha: snapshot.headSha,
    sourceHost: run.sourceHost,
  };

  return {
    diagram: {
      explanation: chosenExplanation,
      mermaid: compileDiagramToMermaid(chosenGraph, target),
      tree: buildDiagramModuleTree(chosenGraph),
      sourceLinks: buildDiagramSourceLinks(chosenGraph, target).map((l) => ({
        label: l.label,
        path: l.path,
        changed: l.changed,
        description: l.description,
      })),
    },
    partial: snapshot.partial || packed.partial,
    usage: totalUsage,
  };
}
