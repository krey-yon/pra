import { asciiModuleTree } from "../mdxcn/strivon-components.ts";
import type { DiagramGraph, DiagramNode } from "./graph.ts";

export type RepoBlobTarget = {
  owner: string;
  repository: string;
  headSha: string;
  sourceHost?: string;
};

export type CompiledSourceLink = {
  label: string;
  path: string;
  url: string;
  changed: boolean;
  description?: string;
};

function escapeMermaidText(text: string): string {
  return text
    .replace(/["`<>]/g, "")
    .replace(/[[\]{}()]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function encodeGithubPath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

export function buildGithubBlobUrl(target: RepoBlobTarget, repoPath: string): string {
  const host =
    target.sourceHost === "github.com" || !target.sourceHost ? "github.com" : target.sourceHost;
  const clean = repoPath.replace(/^\/+/, "");
  return `https://${host}/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repository)}/blob/${encodeURIComponent(target.headSha)}/${encodeGithubPath(clean)}`;
}

function formatNodeShape(node: DiagramNode): string {
  const label = escapeMermaidText(node.label);
  const subtitle = node.path
    ? `<br/>${escapeMermaidText(node.path.split("/").slice(-2).join("/"))}`
    : "";
  const full = `"${label}${subtitle}"`;
  switch (node.shape) {
    case "database":
      return `${node.id}[(${full})]`;
    case "circle":
      return `${node.id}((${full}))`;
    case "hexagon":
      return `${node.id}{{${full}}}`;
    case "queue":
      return `${node.id}[[${full}]]`;
    default:
      return `${node.id}[${full}]`;
  }
}

/** Compiles a validated DiagramGraph into GitHub-safe Mermaid with clickable source links. */
export function compileDiagramToMermaid(graph: DiagramGraph, target: RepoBlobTarget): string {
  const direction = graph.nodes.length > 10 ? "TD" : "LR";
  const lines: string[] = [`flowchart ${direction}`];

  const grouped = new Map<string, DiagramNode[]>();
  const ungrouped: DiagramNode[] = [];
  for (const node of graph.nodes) {
    if (node.groupId) {
      const list = grouped.get(node.groupId) ?? [];
      list.push(node);
      grouped.set(node.groupId, list);
    } else {
      ungrouped.push(node);
    }
  }

  for (const group of graph.groups) {
    const members = grouped.get(group.id) ?? [];
    if (members.length === 0) continue;
    lines.push(`  subgraph ${group.id}["${escapeMermaidText(group.label)}"]`);
    for (const node of members) {
      lines.push(`    ${formatNodeShape(node)}`);
    }
    lines.push("  end");
  }

  for (const node of ungrouped) {
    lines.push(`  ${formatNodeShape(node)}`);
  }

  for (const edge of graph.edges) {
    const arrow = edge.style === "dashed" ? "-.->" : "-->";
    const label = edge.label ? `|"${escapeMermaidText(edge.label)}"|` : "";
    lines.push(`  ${edge.from} ${arrow}${label} ${edge.to}`);
  }

  const changedIds: string[] = [];
  const existingIds: string[] = [];
  const externalIds: string[] = [];

  for (const node of graph.nodes) {
    if (node.path) {
      const url = buildGithubBlobUrl(target, node.path);
      lines.push(`  click ${node.id} "${url}" "Open ${escapeMermaidText(node.path)}"`);
      if (node.changed) changedIds.push(node.id);
      else existingIds.push(node.id);
    } else {
      externalIds.push(node.id);
    }
  }

  lines.push("  classDef modified fill:#fff7ed,stroke:#d5683e,stroke-width:2px,color:#18181b;");
  lines.push("  classDef existing fill:#f4f4f5,stroke:#52525b,stroke-width:1px,color:#18181b;");
  lines.push(
    "  classDef external fill:#eef2ff,stroke:#6366f1,stroke-width:1px,stroke-dasharray:4 2,color:#18181b;",
  );

  if (changedIds.length > 0) lines.push(`  class ${changedIds.join(",")} modified;`);
  if (existingIds.length > 0) lines.push(`  class ${existingIds.join(",")} existing;`);
  if (externalIds.length > 0) lines.push(`  class ${externalIds.join(",")} external;`);

  return lines.join("\n");
}

/** Extracts clickable source index entries for the Markdown fallback table. */
export function buildDiagramSourceLinks(
  graph: DiagramGraph,
  target: RepoBlobTarget,
): CompiledSourceLink[] {
  const seen = new Set<string>();
  const links: CompiledSourceLink[] = [];
  for (const node of graph.nodes) {
    if (!node.path) continue;
    const key = `${node.label}::${node.path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    links.push({
      label: node.label,
      path: node.path,
      url: buildGithubBlobUrl(target, node.path),
      changed: Boolean(node.changed),
      description: node.description ?? undefined,
    });
  }
  return links;
}

/** Compiles node paths from the DiagramGraph into an mdxcn MODULE TREE block. */
export function buildDiagramModuleTree(graph: DiagramGraph): string {
  const files = graph.nodes
    .filter((n): n is DiagramNode & { path: string } => Boolean(n.path))
    .map((n) => ({
      path: n.path,
      note: n.changed ? `${n.label} (PR)` : n.label,
    }));
  if (files.length === 0) return "";
  return asciiModuleTree({ title: "module tree", files });
}
