import {
  col,
  colWidth,
  fillTrack,
  frameAscii,
  sanitizeAsciiText,
  truncateToWidth,
  type AsciiFrame,
} from "./frame.ts";
import { asciiTree, type TreeNode } from "./graphs.ts";

export type GradeLetter = "A+" | "A" | "A-" | "B+" | "B" | "B-" | "C+" | "C" | "D" | "F";

export type MergeSignalInput = {
  score: number;
  grade: GradeLetter;
  filesCount: number;
  additions: number;
  deletions: number;
  testFilesCount: number;
  riskTags: readonly string[];
  frame?: AsciiFrame;
};

/** Custom Strivon mdxcn card: readiness meter, letter grade, blast radius, and risk tags. */
export function asciiMergeSignal(input: MergeSignalInput): string {
  const clamped = Math.min(100, Math.max(0, Math.round(input.score)));
  const filled = Math.round((clamped / 100) * 18);
  const meter = `[${fillTrack(filled, 18)}]`;
  const blast = `${input.filesCount} file${input.filesCount === 1 ? "" : "s"} · +${input.additions} / -${input.deletions} · ${input.testFilesCount} test${input.testFilesCount === 1 ? "" : "s"}`;
  const risks = input.riskTags.length > 0 ? input.riskTags.join(" · ") : "standard-change";

  const lines = [
    `${col("Signal", 8)}  ${meter}  ${col(`${clamped}%`, 4, "right")}  Grade ${input.grade}`,
    `${col("Blast", 8)}  ${blast}`,
    `${col("Risk", 8)}  ${risks}`,
  ];
  return frameAscii("merge signal", lines, { frame: input.frame });
}

export type FileGradeEntry = {
  path: string;
  grade: GradeLetter;
  summary: string;
  additions?: number;
  deletions?: number;
};

/** Custom Strivon mdxcn table: highlights highest-attention files with A-F grades. */
export function asciiFileGrades(input: {
  files: readonly FileGradeEntry[];
  frame?: AsciiFrame;
}): string {
  const rows = input.files.slice(0, 8);
  const gradeW = Math.max(5, colWidth(rows.map((r) => r.grade)));
  const pathW = Math.min(26, Math.max(8, colWidth(rows.map((r) => basenameOrShortPath(r.path)))));
  const deltaW = Math.max(
    5,
    colWidth(rows.map((r) => formatDelta(r.additions, r.deletions))),
  );
  const noteW = Math.max(12, 60 - gradeW - pathW - deltaW - 6);

  const lines = rows.map((row) => {
    const shortPath = truncateToWidth(basenameOrShortPath(row.path), pathW);
    const delta = formatDelta(row.additions, row.deletions);
    const note = truncateToWidth(sanitizeAsciiText(row.summary), noteW);
    return `${col(row.grade, gradeW)}  ${col(shortPath, pathW)}  ${col(note, noteW)}  ${col(delta, deltaW, "right")}`;
  });
  return frameAscii("file grades", lines, { frame: input.frame });
}

export type BlastImpactEntry = {
  symbol: string;
  callers: number;
  tests: number;
};

/** Custom Strivon mdxcn impact card: summarizes modified symbols and downstream references. */
export function asciiBlastRadius(input: {
  entries: readonly BlastImpactEntry[];
  frame?: AsciiFrame;
}): string {
  const rows = input.entries.slice(0, 6);
  const symW = Math.min(24, Math.max(8, colWidth(rows.map((r) => sanitizeAsciiText(r.symbol)))));
  const lines = rows.map((entry) => {
    const sym = truncateToWidth(sanitizeAsciiText(entry.symbol), symW);
    const bar = fillTrack(Math.min(10, entry.callers), 10, "█", "·");
    return `${col(sym, symW)}  ${bar}  ${entry.callers} caller${entry.callers === 1 ? "" : "s"} · ${entry.tests} test${entry.tests === 1 ? "" : "s"}`;
  });
  return frameAscii("blast radius", lines, { frame: input.frame });
}

export type ModuleTreeFile = {
  path: string;
  note?: string;
};

/** Custom Strivon mdxcn component: groups PR files into a compact directory tree. */
export function asciiModuleTree(input: {
  title?: string;
  files: readonly ModuleTreeFile[];
  frame?: AsciiFrame;
}): string {
  const groups = new Map<string, ModuleTreeFile[]>();
  for (const file of input.files.slice(0, 16)) {
    const parts = file.path.split("/");
    const dir = parts.length > 1 ? `${parts.slice(0, -1).join("/")}/` : "./";
    const list = groups.get(dir) ?? [];
    list.push({ path: parts.at(-1) ?? file.path, note: file.note });
    groups.set(dir, list);
  }

  const nodes: TreeNode[] = [...groups.entries()].map(([dir, items]) => ({
    label: dir,
    children: items.map((item) => ({ label: item.path, note: item.note })),
  }));

  return asciiTree({
    title: input.title ?? "module tree",
    root: "repo/",
    nodes,
    frame: input.frame,
  });
}

function basenameOrShortPath(path: string): string {
  const parts = path.split("/");
  if (parts.length <= 2) return path;
  return `…/${parts.slice(-2).join("/")}`;
}

function formatDelta(additions?: number, deletions?: number): string {
  if (additions === undefined && deletions === undefined) return "—";
  return `+${additions ?? 0}/-${deletions ?? 0}`;
}
