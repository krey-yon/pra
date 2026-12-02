import type { Snapshot } from "../../execution/contracts.ts";
import type { DiagramGraph } from "./graph.ts";

export type GraphValidationIssue = {
  category:
    | "duplicate_group_id"
    | "duplicate_node_id"
    | "unknown_group_id"
    | "missing_repository_path"
    | "missing_evidence_path"
    | "unknown_edge_source"
    | "unknown_edge_target";
  path: string;
  message: string;
};

export type GraphValidationResult = {
  valid: boolean;
  issues: GraphValidationIssue[];
  sanitized: DiagramGraph;
  strippedPathCount: number;
  strippedEvidenceCount: number;
};

/** Collects valid file and enclosing directory paths from the PR snapshot and corpus. */
export function buildKnownPathSet(
  snapshot: Pick<Snapshot, "files" | "skippedFiles" | "impactSummary">,
  extraKnownPaths: readonly string[] = [],
): { knownPaths: Set<string>; changedFiles: Set<string> } {
  const knownPaths = new Set<string>();
  const changedFiles = new Set<string>();

  const addWithParents = (filePath: string) => {
    const clean = filePath.trim().replace(/^\.\//, "").replace(/\/+$/, "");
    if (!clean) return;
    knownPaths.add(clean);
    const parts = clean.split("/");
    for (let i = 1; i < parts.length; i++) {
      knownPaths.add(parts.slice(0, i).join("/"));
    }
  };

  for (const f of snapshot.files) {
    changedFiles.add(f.path.replace(/^\.\//, ""));
    addWithParents(f.path);
  }
  for (const s of snapshot.skippedFiles ?? []) {
    addWithParents(s.path);
  }
  for (const p of extraKnownPaths) {
    addWithParents(p);
  }
  if (snapshot.impactSummary) {
    const matches = snapshot.impactSummary.match(/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+/g) ?? [];
    for (const m of matches) addWithParents(m);
  }

  return { knownPaths, changedFiles };
}

/**
 * Validates a DiagramGraph against the real PR/repository paths, strips unverified paths
 * or dangling edges, and tags changed PR nodes deterministically.
 */
export function validateAndSanitizeDiagramGraph(
  graph: DiagramGraph,
  knownPaths: Set<string>,
  changedFiles: Set<string>,
): GraphValidationResult {
  const issues: GraphValidationIssue[] = [];
  const groupIds = new Set<string>();
  const validGroups = [];

  for (let i = 0; i < graph.groups.length; i++) {
    const g = graph.groups[i]!;
    if (groupIds.has(g.id)) {
      issues.push({
        category: "duplicate_group_id",
        path: `groups.${i}.id`,
        message: `Duplicate group id "${g.id}".`,
      });
      continue;
    }
    groupIds.add(g.id);
    validGroups.push(g);
  }

  const nodeIds = new Set<string>();
  const validNodes = [];
  let strippedPathCount = 0;

  for (let i = 0; i < graph.nodes.length; i++) {
    const n = graph.nodes[i]!;
    if (nodeIds.has(n.id)) {
      issues.push({
        category: "duplicate_node_id",
        path: `nodes.${i}.id`,
        message: `Duplicate node id "${n.id}".`,
      });
      continue;
    }
    nodeIds.add(n.id);

    let groupId = n.groupId;
    if (groupId && !groupIds.has(groupId)) {
      issues.push({
        category: "unknown_group_id",
        path: `nodes.${i}.groupId`,
        message: `Unknown group id "${groupId}" for node "${n.id}".`,
      });
      groupId = null;
    }

    let path = n.path ? n.path.replace(/\/+$/, "") : null;
    if (path && !knownPaths.has(path)) {
      issues.push({
        category: "missing_repository_path",
        path: `nodes.${i}.path`,
        message: `Path "${path}" does not exist in known PR/repository paths.`,
      });
      path = null;
      strippedPathCount++;
    }

    const isChanged =
      n.changed === true ||
      (path !== null &&
        (changedFiles.has(path) || [...changedFiles].some((cf) => cf.startsWith(`${path}/`))));

    validNodes.push({ ...n, groupId, path, changed: isChanged });
  }

  const validEdges = [];
  let strippedEvidenceCount = 0;

  for (let i = 0; i < graph.edges.length; i++) {
    const e = graph.edges[i]!;
    if (!nodeIds.has(e.from)) {
      issues.push({
        category: "unknown_edge_source",
        path: `edges.${i}.from`,
        message: `Unknown source node "${e.from}".`,
      });
      continue;
    }
    if (!nodeIds.has(e.to)) {
      issues.push({
        category: "unknown_edge_target",
        path: `edges.${i}.to`,
        message: `Unknown target node "${e.to}".`,
      });
      continue;
    }
    let evidencePath = e.evidencePath ? e.evidencePath.replace(/\/+$/, "") : null;
    if (evidencePath && !knownPaths.has(evidencePath)) {
      issues.push({
        category: "missing_evidence_path",
        path: `edges.${i}.evidencePath`,
        message: `Evidence path "${evidencePath}" is not in known PR/repository paths.`,
      });
      evidencePath = null;
      strippedEvidenceCount++;
    }
    validEdges.push({ ...e, evidencePath });
  }

  const fatalCategories = new Set([
    "duplicate_node_id",
    "unknown_edge_source",
    "unknown_edge_target",
  ]);
  const valid =
    validNodes.length > 0 && !issues.some((issue) => fatalCategories.has(issue.category));

  return {
    valid,
    issues,
    sanitized: {
      groups: validGroups,
      nodes: validNodes,
      edges: validEdges,
    },
    strippedPathCount,
    strippedEvidenceCount,
  };
}
