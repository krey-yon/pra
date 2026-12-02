export type AsciiFrame = "box" | "corners" | "rule" | "none";

export const DEFAULT_MIN_INNER = 44;
export const GITHUB_MAX_INNER = 64; // Keeps framed box <= 68 total columns (`| ` + inner + ` |`).

/** Clamps and normalizes visible ASCII text so control chars never break alignment. */
export function sanitizeAsciiText(text: string): string {
  return [...text.replace(/[\r\n\t]+/g, " ")]
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
    .join("")
    .trim();
}

export function widthOf(text: string): number {
  return [...text].length;
}

export function truncateToWidth(text: string, maxWidth: number): string {
  if (maxWidth <= 0) return "";
  const chars = [...text];
  if (chars.length <= maxWidth) return text;
  if (maxWidth <= 3) return chars.slice(0, maxWidth).join("");
  return `${chars.slice(0, maxWidth - 3).join("")}...`;
}

export function padEnd(text: string, size: number): string {
  const len = widthOf(text);
  if (len < size) return text + " ".repeat(size - len);
  return truncateToWidth(text, size);
}

export function padStart(text: string, size: number): string {
  const len = widthOf(text);
  if (len < size) return " ".repeat(size - len) + text;
  return [...text].slice(-size).join("");
}

export function dash(count: number): string {
  return "-".repeat(Math.max(0, count));
}

export function rule(size: number): string {
  return dash(size);
}

export function col(text: string, size: number, align: "left" | "right" = "left"): string {
  return align === "right" ? padStart(text, size) : padEnd(text, size);
}

export function colWidth(values: readonly string[]): number {
  return Math.max(0, ...values.map(widthOf));
}

export function fillTrack(filled: number, total: number, on = "=", off = "-"): string {
  const count = Math.min(total, Math.max(0, filled));
  return on.repeat(count) + off.repeat(Math.max(0, total - count));
}

export function wrapText(text: string, width = 56): string[] {
  const words = sanitizeAsciiText(text).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (current && widthOf(next) > width) {
      lines.push(current);
      current = widthOf(word) > width ? truncateToWidth(word, width) : word;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** Wraps inner lines in an mdxcn-style dashed ASCII frame capped for GitHub Markdown width. */
export function frameAscii(
  title: string | undefined,
  lines: readonly string[],
  options: { minInner?: number; maxInner?: number; frame?: AsciiFrame } = {},
): string {
  const minInner = options.minInner ?? DEFAULT_MIN_INNER;
  const maxInner = options.maxInner ?? GITHUB_MAX_INNER;
  const cleanLines = lines.map((line) => truncateToWidth(line.replace(/[\r\n]+/g, " "), maxInner));
  const caption = title?.trim()
    ? `[ ${truncateToWidth(sanitizeAsciiText(title).toUpperCase(), Math.max(8, maxInner - 6))} ]`
    : "";
  const contentWidth = Math.max(0, ...cleanLines.map(widthOf));
  const inner = Math.min(
    maxInner,
    Math.max(minInner, contentWidth, caption ? widthOf(caption) + 4 : 0),
  );
  const span = inner + 2;
  const empty = `| ${" ".repeat(inner)} |`;
  const body = cleanLines.map((line) => `| ${padEnd(line, inner)} |`);
  const top = caption
    ? (() => {
        const label = ` ${caption} `;
        const leftover = Math.max(0, span - widthOf(label));
        const left = Math.floor(leftover / 2);
        const right = leftover - left;
        return `+${dash(left)}${label}${dash(right)}+`;
      })()
    : `+${dash(span)}+`;

  const boxed = [top, empty, ...body, empty, `+${dash(span)}+`].join("\n");
  return options.frame ? reframeAscii(boxed, options.frame) : boxed;
}

/** Redraws a `frameAscii` box as corners, rule, or borderless (`none`) layout. */
export function reframeAscii(ascii: string, frame?: AsciiFrame): string {
  if (frame !== "corners" && frame !== "rule" && frame !== "none") {
    return ascii;
  }

  const rows = ascii.split("\n");
  const top = rows[0] ?? "";
  const bottom = rows[rows.length - 1] ?? "";
  const middle = rows.slice(1, -1);
  const boxed =
    rows.length >= 4 &&
    /^\+-.*\+$/.test(top) &&
    /^\+-+\+$/.test(bottom) &&
    middle.every((row) => row.startsWith("| ") && row.endsWith(" |"));

  if (!boxed) return ascii;

  const inner = middle.map((row) => row.slice(2, -2));
  const lines = inner.slice(1, -1).map((line) => line.trimEnd());
  const openIdx = top.indexOf("[ ");
  const closeIdx = top.lastIndexOf(" ]");
  const caption = openIdx !== -1 && closeIdx > openIdx ? top.slice(openIdx, closeIdx + 2) : "";

  if (frame === "none") {
    return [...(caption ? [caption, ""] : []), ...lines].join("\n");
  }

  if (frame === "rule") {
    const edge = (row: string) => `-${row.slice(1, -1)}-`;
    return [edge(top), "", ...lines, "", edge(bottom)].join("\n");
  }

  const open = (row: string) => row.replace(/-/g, " ");
  const corners =
    caption && openIdx !== -1
      ? open(top.slice(0, openIdx)) + caption + open(top.slice(closeIdx + 2))
      : open(top);

  return [corners, ...inner.map((line) => `  ${line}`.trimEnd()), open(bottom)].join("\n");
}

/** Wraps an ASCII figure in a `text` code fence for GitHub Markdown rendering. */
export function fence(ascii: string): string {
  return `\`\`\`text\n${ascii}\n\`\`\``;
}
