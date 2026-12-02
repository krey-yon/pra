import { extractJsonObject } from "../line-anchor.ts";

export const MAX_GRAPH_GROUPS = 8;
export const MAX_GRAPH_NODES = 24;
export const MAX_GRAPH_EDGES = 40;
export const MAX_GRAPH_LABEL_LENGTH = 64;
export const MAX_GRAPH_DESCRIPTION_LENGTH = 200;
export const MAX_GRAPH_PATH_LENGTH = 512;

export type DiagramNodeShape = "box" | "database" | "queue" | "document" | "circle" | "hexagon";
export type DiagramEdgeStyle = "solid" | "dashed";

export type DiagramGroup = {
  id: string;
  label: string;
  description: string | null;
};

export type DiagramNode = {
  id: string;
  label: string;
  type: string;
  description: string | null;
  groupId: string | null;
  path: string | null;
  shape: DiagramNodeShape;
  changed?: boolean;
};

export type DiagramEdge = {
  from: string;
  to: string;
  label: string | null;
  style: DiagramEdgeStyle;
  evidencePath: string | null;
};

export type DiagramGraph = {
  groups: DiagramGroup[];
  nodes: DiagramNode[];
  edges: DiagramEdge[];
};

export type DiagramPayload = {
  explanation: string;
  graph: DiagramGraph;
};

const VALID_ID = /^[a-z][a-z0-9_]{0,48}$/;
const VALID_SHAPES = new Set<DiagramNodeShape>([
  "box",
  "database",
  "queue",
  "document",
  "circle",
  "hexagon",
]);

/** Normalizes diagram labels/descriptions by stripping control characters and excess whitespace. */
export function normalizeDiagramText(value: string, maxLength = MAX_GRAPH_LABEL_LENGTH): string {
  const clean = [...value.replace(/[\r\n\t]+/g, " ")]
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, Math.max(1, maxLength - 3)).trimEnd()}...`;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return VALID_ID.test(trimmed) ? trimmed : null;
}

function readOptionalString(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const norm = normalizeDiagramText(value, maxLength);
  return norm.length > 0 ? norm : null;
}

/** Parses and normalizes a GitDiagram-compatible JSON response into a typed `DiagramPayload`. */
export function parseDiagramPayload(rawOutput: string): {
  payload: DiagramPayload | null;
  errors: string[];
} {
  let rootRaw: unknown;
  try {
    rootRaw = extractJsonObject(rawOutput);
  } catch {
    return { payload: null, errors: ["Output was not a valid JSON object."] };
  }

  const root = asRecord(rootRaw);
  if (!root) return { payload: null, errors: ["Diagram payload must be a JSON object."] };

  const graphObj = asRecord(root.graph) ?? root;
  const explanation =
    readOptionalString(root.explanation, 800) ??
    readOptionalString(root.summary, 800) ??
    "Architecture and module flow across the pull request changes.";

  if (!Array.isArray(graphObj.nodes) || graphObj.nodes.length === 0) {
    return { payload: null, errors: ["Diagram graph must include at least one node."] };
  }

  const errors: string[] = [];
  const groups: DiagramGroup[] = [];
  const rawGroups = Array.isArray(graphObj.groups) ? graphObj.groups : [];
  for (const g of rawGroups.slice(0, MAX_GRAPH_GROUPS)) {
    const rec = asRecord(g);
    const id = readId(rec?.id);
    const label = readOptionalString(rec?.label, MAX_GRAPH_LABEL_LENGTH);
    if (!id || !label) {
      errors.push("Invalid group entry in diagram graph.");
      continue;
    }
    groups.push({
      id,
      label,
      description: readOptionalString(rec?.description, MAX_GRAPH_DESCRIPTION_LENGTH),
    });
  }

  const nodes: DiagramNode[] = [];
  for (const n of graphObj.nodes.slice(0, MAX_GRAPH_NODES)) {
    const rec = asRecord(n);
    const id = readId(rec?.id);
    const label = readOptionalString(rec?.label, MAX_GRAPH_LABEL_LENGTH);
    if (!id || !label) {
      errors.push("Invalid node entry in diagram graph.");
      continue;
    }
    const shapeRaw = typeof rec?.shape === "string" ? rec.shape.trim() : "box";
    const shape: DiagramNodeShape = VALID_SHAPES.has(shapeRaw as DiagramNodeShape)
      ? (shapeRaw as DiagramNodeShape)
      : "box";
    const pathRaw = readOptionalString(rec?.path, MAX_GRAPH_PATH_LENGTH);
    nodes.push({
      id,
      label,
      type: readOptionalString(rec?.type, MAX_GRAPH_LABEL_LENGTH) ?? "module",
      description: readOptionalString(rec?.description, MAX_GRAPH_DESCRIPTION_LENGTH),
      groupId: readId(rec?.groupId),
      path: pathRaw ? pathRaw.replace(/^\.\//, "") : null,
      shape,
      changed: rec?.changed === true,
    });
  }

  if (nodes.length === 0) {
    return { payload: null, errors: ["Diagram graph contained no valid nodes."] };
  }

  const edges: DiagramEdge[] = [];
  const rawEdges = Array.isArray(graphObj.edges) ? graphObj.edges : [];
  for (const e of rawEdges.slice(0, MAX_GRAPH_EDGES)) {
    const rec = asRecord(e);
    const from = readId(rec?.from);
    const to = readId(rec?.to);
    if (!from || !to) {
      errors.push("Invalid edge endpoint in diagram graph.");
      continue;
    }
    const style: DiagramEdgeStyle = rec?.style === "dashed" ? "dashed" : "solid";
    const evidenceRaw = readOptionalString(rec?.evidencePath, MAX_GRAPH_PATH_LENGTH);
    edges.push({
      from,
      to,
      label: readOptionalString(rec?.label, MAX_GRAPH_LABEL_LENGTH),
      style,
      evidencePath: evidenceRaw ? evidenceRaw.replace(/^\.\//, "") : null,
    });
  }

  return {
    payload: {
      explanation,
      graph: { groups, nodes, edges },
    },
    errors,
  };
}
