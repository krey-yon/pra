import {
  col,
  colWidth,
  fillTrack,
  frameAscii,
  rule,
  sanitizeAsciiText,
  wrapText,
  type AsciiFrame,
} from "./frame.ts";

const SPARK = ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"] as const;

export type GraphRenderOptions = { frame?: AsciiFrame };

export function asciiMeter(
  input: { title: string; value: number; ticks?: number; caption?: string } & GraphRenderOptions,
): string {
  const ticks = input.ticks ?? 16;
  const clamped = Math.min(1, Math.max(0, input.value));
  const filled = Math.round(clamped * ticks);
  const lines = [`[${fillTrack(filled, ticks)}]  ${Math.round(clamped * 100)}%`];
  if (input.caption) lines.push(...wrapText(input.caption, 56));
  return frameAscii(input.title, lines, { frame: input.frame });
}

export function asciiRank(
  input: {
    title: string;
    items: readonly { label: string; value: number; display?: string }[];
    max?: number;
    ticks?: number;
  } & GraphRenderOptions,
): string {
  const ticks = input.ticks ?? 16;
  const peak = input.max ?? Math.max(...input.items.map((i) => i.value), 1);
  const labels = colWidth(input.items.map((i) => sanitizeAsciiText(i.label)));
  const values = input.items.map(
    (i) => i.display ?? i.value.toLocaleString("en-US", { maximumFractionDigits: 1 }),
  );
  const valueWidth = colWidth(values);
  const lines = input.items.map((item, idx) => {
    const filled = Math.min(ticks, Math.round((Math.max(item.value, 0) / peak) * ticks));
    return `${col(sanitizeAsciiText(item.label), labels)}  [${fillTrack(filled, ticks)}]  ${col(values[idx] ?? "", valueWidth, "right")}`;
  });
  return frameAscii(input.title, lines, { frame: input.frame });
}

export function asciiSpark(
  input: { title: string; data: readonly number[]; caption?: string } & GraphRenderOptions,
): string {
  const max = Math.max(...input.data, 1);
  const glyphs = input.data
    .map((v) => SPARK[Math.round((Math.max(0, v) / max) * (SPARK.length - 1))] ?? "▁")
    .join("");
  const lines = [glyphs];
  if (input.caption) lines.push(...wrapText(input.caption, 56));
  return frameAscii(input.title, lines, { frame: input.frame });
}

export type DiffRow = { label: string; value: string; sign?: "add" | "remove" | "keep" };

export function asciiDiff(
  input: { title: string; rows: readonly DiffRow[]; footer?: DiffRow } & GraphRenderOptions,
): string {
  const all = input.footer ? [...input.rows, input.footer] : [...input.rows];
  const labels = Math.min(38, colWidth(all.map((r) => sanitizeAsciiText(r.label))));
  const values = colWidth(all.map((r) => sanitizeAsciiText(r.value)));
  const renderRow = (row: DiffRow) => {
    const sign = row.sign === "add" ? "+" : row.sign === "remove" ? "-" : " ";
    return `${sign} ${col(sanitizeAsciiText(row.label), labels)}  ${col(sanitizeAsciiText(row.value), values, "right")}`;
  };
  const lines = input.rows.map(renderRow);
  if (input.footer) {
    lines.push(rule(2 + labels + 2 + values), renderRow(input.footer));
  }
  return frameAscii(input.title, lines, { frame: input.frame });
}

export type TimelineEvent = {
  date: string;
  label: string;
  state?: "done" | "now" | "next";
  note?: string;
};

export function asciiTimeline(
  input: { title: string; events: readonly TimelineEvent[] } & GraphRenderOptions,
): string {
  const dates = Math.min(20, colWidth(input.events.map((e) => sanitizeAsciiText(e.date))));
  const lines: string[] = [];
  const indent = " ".repeat(3 + dates + 2);
  const noteWidth = Math.max(24, 60 - indent.length);

  input.events.forEach((event, index) => {
    const mark = event.state === "next" ? "○" : event.state === "now" ? "◐" : "●";
    const last = index === input.events.length - 1;
    lines.push(
      `${mark}  ${col(sanitizeAsciiText(event.date), dates)}  ${sanitizeAsciiText(event.label)}`,
    );
    if (event.note) {
      wrapText(event.note, noteWidth).forEach((line) =>
        lines.push(`${last ? " " : "│"}${indent.slice(1)}${line}`),
      );
    }
    if (!last) lines.push("│");
  });

  return frameAscii(input.title, lines, { frame: input.frame });
}

export type CheckLine = {
  label: string;
  done?: boolean;
  note?: string;
  items?: readonly CheckLine[];
};

export function asciiCheck(
  input: { title: string; items: readonly CheckLine[] } & GraphRenderOptions,
): string {
  const flat: { item: CheckLine; depth: number }[] = [];
  const walk = (list: readonly CheckLine[], depth: number) => {
    for (const item of list) {
      flat.push({ item, depth });
      if (item.items?.length) walk(item.items, depth + 1);
    }
  };
  walk(input.items, 0);
  const labels = Math.min(
    42,
    colWidth(flat.map(({ item, depth }) => " ".repeat(depth * 4) + sanitizeAsciiText(item.label))),
  );
  const lines = flat.map(({ item, depth }) => {
    const mark = item.done ? "[x]" : "[ ]";
    const note = item.note ? `  ${sanitizeAsciiText(item.note)}` : "";
    const pad = " ".repeat(depth * 4);
    return `${pad}${mark}  ${col(sanitizeAsciiText(item.label), Math.max(8, labels - pad.length))}${note}`;
  });
  return frameAscii(input.title, lines, { frame: input.frame });
}

export type TreeNode = { label: string; note?: string; children?: readonly TreeNode[] };

export function asciiTree(
  input: { title: string; root: string; nodes: readonly TreeNode[] } & GraphRenderOptions,
): string {
  const lines: string[] = [sanitizeAsciiText(input.root)];
  const rawEntries: { prefix: string; label: string; note?: string }[] = [];

  const walk = (nodes: readonly TreeNode[], prefix: string) => {
    nodes.forEach((node, index) => {
      const last = index === nodes.length - 1;
      const branch = last ? "└── " : "├── ";
      const nextPrefix = prefix + (last ? "    " : "│   ");
      rawEntries.push({
        prefix: prefix + branch,
        label: sanitizeAsciiText(node.label),
        note: node.note,
      });
      if (node.children?.length) walk(node.children, nextPrefix);
    });
  };
  walk(input.nodes, "");

  const labelCol = Math.min(36, colWidth(rawEntries.map((entry) => entry.prefix + entry.label)));
  for (const entry of rawEntries) {
    const left = entry.prefix + entry.label;
    if (entry.note) {
      lines.push(`${col(left, labelCol)}  ${sanitizeAsciiText(entry.note)}`);
    } else {
      lines.push(left);
    }
  }
  return frameAscii(input.title, lines, { frame: input.frame });
}

export function asciiSpec(
  input: {
    title: string;
    rows: readonly { label: string; value: string; note?: string }[];
  } & GraphRenderOptions,
): string {
  const labels = Math.min(18, colWidth(input.rows.map((r) => sanitizeAsciiText(r.label))));
  const lines = input.rows.flatMap((row) => [
    `${col(sanitizeAsciiText(row.label), labels)}  ${sanitizeAsciiText(row.value)}`,
    ...(row.note ? wrapText(row.note, 40).map((l) => `${" ".repeat(labels + 2)}${l}`) : []),
  ]);
  return frameAscii(input.title, lines, { frame: input.frame });
}

export function asciiTable(
  input: {
    title: string;
    headers: readonly string[];
    rows: readonly (readonly string[])[];
    footer?: readonly string[];
    align?: readonly ("left" | "right")[];
  } & GraphRenderOptions,
): string {
  const all = [input.headers, ...input.rows, ...(input.footer ? [input.footer] : [])];
  const count = Math.max(1, ...all.map((r) => r.length));
  const widths = Array.from({ length: count }, (_, idx) =>
    Math.min(28, colWidth(all.map((r) => sanitizeAsciiText(r[idx] ?? "")))),
  );
  const side = (idx: number): "left" | "right" =>
    input.align?.[idx] ?? (idx === 0 ? "left" : "right");
  const cells = (row: readonly string[]) =>
    Array.from({ length: count }, (_, idx) =>
      col(sanitizeAsciiText(row[idx] ?? ""), widths[idx] ?? 0, side(idx)),
    ).join(" | ");
  const sep = widths.map((w) => rule(w)).join("-+-");
  const lines = [cells(input.headers), sep, ...input.rows.map(cells)];
  if (input.footer) lines.push(sep, cells(input.footer));
  return frameAscii(input.title, lines, { frame: input.frame });
}

export function asciiCompare(
  input: {
    title: string;
    columns: readonly string[];
    rows: readonly { label: string; values: readonly (string | boolean)[] }[];
  } & GraphRenderOptions,
): string {
  return asciiTable({
    title: input.title,
    headers: ["", ...input.columns],
    rows: input.rows.map((row) => [
      row.label,
      ...row.values.map((v) => (typeof v === "boolean" ? (v ? "✓" : "–") : v)),
    ]),
    align: ["left", ...input.columns.map(() => "right" as const)],
    frame: input.frame,
  });
}
