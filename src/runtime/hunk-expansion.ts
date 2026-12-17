import type { ExpandedContextLine, ExpandedHunkContext } from "../execution/contracts.ts";

export const DEFAULT_MAX_HUNK_BEFORE = 25;
export const DEFAULT_MAX_HUNK_AFTER = 8;

const EXPANDABLE_CODE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".go",
  ".rs",
  ".java",
  ".kt",
  ".rb",
  ".php",
  ".c",
  ".cpp",
  ".h",
  ".hpp",
  ".cs",
  ".swift",
  ".scala",
  ".sql",
  ".sh",
]);

export function isExpandableCodeFile(filePath: string): boolean {
  const base = (filePath.split("/").pop() ?? filePath).toLowerCase();
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return false;
  return EXPANDABLE_CODE_EXTENSIONS.has(base.slice(dot));
}

type HunkSpan = {
  hunkStartLine: number;
  endLine: number;
  oldStart: number;
  oldCount: number;
  hasNonAddedLine: boolean;
  firstNonBlankIndent: number | null;
};

function leadingIndent(line: string): number {
  let count = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === " ") count += 1;
    else if (ch === "\t") count += 2;
    else break;
  }
  return count;
}

function parseHunkSpans(patch: string): HunkSpan[] {
  if (!patch) return [];
  const rawLines = (patch.endsWith("\n") ? patch.slice(0, -1) : patch).split("\n");
  const spans: HunkSpan[] = [];
  let current: {
    hunkStartLine: number;
    oldStart: number;
    oldCount: number;
    rightLineCount: number;
    hasNonAddedLine: boolean;
    firstNonBlankIndent: number | null;
  } | null = null;

  const flush = () => {
    if (!current) return;
    const endLine =
      current.rightLineCount > 0
        ? current.hunkStartLine + current.rightLineCount - 1
        : current.hunkStartLine;
    spans.push({
      hunkStartLine: current.hunkStartLine,
      endLine,
      oldStart: current.oldStart,
      oldCount: current.oldCount,
      hasNonAddedLine: current.hasNonAddedLine,
      firstNonBlankIndent: current.firstNonBlankIndent,
    });
    current = null;
  };

  for (const text of rawLines) {
    const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text);
    if (match) {
      flush();
      current = {
        oldStart: Number(match[1]),
        oldCount: match[2] !== undefined ? Number(match[2]) : 1,
        hunkStartLine: Number(match[3]),
        rightLineCount: 0,
        hasNonAddedLine: false,
        firstNonBlankIndent: null,
      };
      continue;
    }
    if (!current || text.startsWith("\\")) continue;
    if (text.startsWith("+")) {
      const code = text.slice(1);
      if (current.firstNonBlankIndent === null && code.trim().length > 0) {
        current.firstNonBlankIndent = leadingIndent(code);
      }
      current.rightLineCount++;
    } else if (text.startsWith("-")) {
      current.hasNonAddedLine = true;
    } else {
      const code = text.startsWith(" ") ? text.slice(1) : text;
      if (current.firstNonBlankIndent === null && code.trim().length > 0) {
        current.firstNonBlankIndent = leadingIndent(code);
      }
      current.hasNonAddedLine = true;
      current.rightLineCount++;
    }
  }
  flush();
  return spans;
}

export function hasExpandableHunk(patch: string): boolean {
  const spans = parseHunkSpans(patch);
  if (spans.length === 0) return false;
  if (spans.length === 1) {
    const only = spans[0]!;
    if (
      only.hunkStartLine <= 1 &&
      (only.oldStart === 0 || only.oldCount === 0 || !only.hasNonAddedLine)
    ) {
      return false;
    }
  }
  return true;
}

function scanDelimiters(line: string): string[] {
  const trimmed = line.trimStart();
  if (trimmed.startsWith("//") || trimmed.startsWith("#") || trimmed.startsWith("--")) {
    return [];
  }
  const tokens: string[] = [];
  let quote: string | null = null;
  let escaped = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (quote) {
      if (ch === "\\") escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "/" && line[i + 1] === "/") break;
    if (ch === "{" || ch === "}" || ch === "(" || ch === ")") {
      tokens.push(ch);
    }
  }
  return tokens;
}

const CONTROL_KEYWORDS = new Set([
  "if",
  "else",
  "for",
  "while",
  "switch",
  "catch",
  "with",
  "return",
  "throw",
  "await",
  "new",
  "typeof",
  "sizeof",
  "match",
  "when",
  "unless",
  "until",
]);

function isCommentOrBlank(trimmed: string): boolean {
  return (
    !trimmed ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("/*") ||
    trimmed.startsWith("*") ||
    trimmed.startsWith("--")
  );
}

type DeclKind = "decl" | "indent_decl" | "top_level_guard" | null;

function classifyDeclaration(
  line: string,
  state: {
    sawArrowOnParenClose: boolean;
    enclosingBraceSeen: boolean;
    lineIndent: number;
  },
): DeclKind {
  const trimmed = line.trim();
  if (isCommentOrBlank(trimmed)) return null;

  // Python / Ruby indentation-scoped function/class declarations
  if (/^(?:async\s+)?def\s+[A-Za-z_]\w*[!?=]?\s*\(?/.test(trimmed)) {
    return trimmed.includes("{") ? "decl" : "indent_decl";
  }
  if (/^(?:class|module)\s+[A-Za-z_]\w*(?:\s*\([^)]*\))?\s*:\s*(?:#.*)?$/.test(trimmed)) {
    return "indent_decl";
  }
  if (/^class\s+[A-Za-z_]\w*(?:\s*<\s*[A-Za-z_][\w:]*)?\s*$/.test(trimmed)) {
    return "indent_decl";
  }

  // JS/TS/Rust/Go/Java/Kotlin/Swift/C#/PHP/Scala/SQL/Shell declarations
  if (
    /^(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:async\s+)?function\b/.test(trimmed) ||
    /^(?:export\s+(?:default\s+)?)?(?:abstract\s+)?class\b/.test(trimmed) ||
    /^(?:export\s+)?interface\b/.test(trimmed) ||
    /^(?:export\s+)?type\s+[A-Za-z_$][\w$]*(?:<[^>]*>)?\s*=/.test(trimmed) ||
    /^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?(?:const\s+)?fn\s+[A-Za-z_]\w*/.test(
      trimmed,
    ) ||
    /^(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|impl|mod)\b/.test(trimmed) ||
    /^func\s+(?:\([^)]+\)\s*)?[A-Za-z_]\w*\s*\(/.test(trimmed) ||
    /^(?:public|private|protected|internal|open|final|abstract|override|static|suspend|inline|\s)*(?:fun|func|struct|enum|trait|object|protocol|extension)\s+[A-Za-z_]\w*/.test(
      trimmed,
    ) ||
    /^CREATE\s+(?:OR\s+REPLACE\s+)?(?:FUNCTION|PROCEDURE|TRIGGER|VIEW|TABLE)\b/i.test(trimmed) ||
    /^[A-Za-z_]\w*\s*\(\s*\)\s*\{/.test(trimmed)
  ) {
    return "decl";
  }

  // Exported/const arrow functions (single-line or multi-line with `) => {` below)
  if (
    /^(?:export\s+)?(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=>/.test(
      trimmed,
    )
  ) {
    return "decl";
  }
  if (
    state.sawArrowOnParenClose &&
    /^(?:export\s+)?(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*(?::[^=]+)?=\s*(?:async\s*)?\(/.test(
      trimmed,
    )
  ) {
    return "decl";
  }

  // Method signature inside a class/object/Java/C#/C++ file
  const methodMatch =
    /^(?:(?:public|private|protected|internal|static|async|override|virtual|final|abstract|readonly)\s+)*([A-Za-z_$][\w$]*)(?:<[^>]*>)?\s*\(/.exec(
      trimmed,
    );
  if (methodMatch) {
    const name = methodMatch[1]!;
    if (!CONTROL_KEYWORDS.has(name) && !trimmed.includes("=")) {
      const hasModifier =
        /^(?:public|private|protected|internal|static|async|override|virtual|final|abstract)\s+/.test(
          trimmed,
        );
      if (hasModifier || trimmed.endsWith("{") || state.enclosingBraceSeen) {
        return "decl";
      }
    }
  }

  // Top-level guard (`if (...)`, `guard ...`, `unless (...)` at indent 0)
  if (
    state.lineIndent === 0 &&
    /^(?:if|guard|unless)\b/.test(trimmed) &&
    (state.enclosingBraceSeen || trimmed.endsWith("{") || trimmed.endsWith(":"))
  ) {
    return "top_level_guard";
  }

  return null;
}

function isStandaloneClosingBrace(line: string): boolean {
  const trimmed = line.trim();
  return /^\}[;,)]*(?:\s*(?:\/\/.*|\/\*.*\*\/))?$/.test(trimmed);
}

function collectBeforeLines(
  headLines: readonly string[],
  hunk: HunkSpan,
  minLine: number,
): { lines: ExpandedContextLine[]; enclosingIndent: number | null } {
  const startLine = Math.min(hunk.hunkStartLine - 1, headLines.length);
  if (startLine < minLine) return { lines: [], enclosingIndent: null };

  const hunkIndent =
    hunk.firstNonBlankIndent ??
    (hunk.hunkStartLine >= 1 && hunk.hunkStartLine <= headLines.length
      ? leadingIndent(headLines[hunk.hunkStartLine - 1]!)
      : 0);

  const collected: ExpandedContextLine[] = [];
  let closedBraceDepth = 0;
  let parenDepth = 0;
  let sawArrowOnParenClose = false;
  let enclosingBraceSeen = false;
  let unclosedBraceCutIndex: number | null = null;
  let wasClosingPrecedingBlock = false;
  let enclosingIndent: number | null = null;
  let seenNonBlankAtOrBelowIndent: number | null = null;
  let sawIndentedLineAfterBlank = false;
  let sawBlankLine = false;

  for (let lineNum = startLine; lineNum >= minLine; lineNum--) {
    const text = headLines[lineNum - 1]!;
    const trimmed = text.trim();
    const lineIndent = leadingIndent(text);

    if (trimmed === "") {
      sawBlankLine = true;
    } else if (sawBlankLine && lineIndent > hunkIndent) {
      sawIndentedLineAfterBlank = true;
    }

    const tokens = scanDelimiters(text);
    const cutBeforeLine = unclosedBraceCutIndex;
    for (let i = tokens.length - 1; i >= 0; i--) {
      const tok = tokens[i]!;
      if (tok === ")") {
        parenDepth++;
        if (parenDepth === 1 && text.includes("=>")) {
          sawArrowOnParenClose = true;
        }
      } else if (tok === "(") {
        if (parenDepth > 0) parenDepth--;
      } else if (tok === "}") {
        closedBraceDepth++;
        if (closedBraceDepth === 1 && unclosedBraceCutIndex === null) {
          unclosedBraceCutIndex = collected.length;
        }
      } else if (tok === "{") {
        if (closedBraceDepth > 0) {
          closedBraceDepth--;
          if (closedBraceDepth === 0) {
            if (parenDepth === 0 && cutBeforeLine !== null) {
              wasClosingPrecedingBlock = true;
            } else {
              // Balanced inline `{ ... }` on this line or inside multi-line `(...)` parameters
              unclosedBraceCutIndex = null;
            }
          }
        } else {
          enclosingBraceSeen = true;
        }
      }
    }

    // Never cross a top-level closing brace into an unrelated preceding function/block
    if (hunkIndent === 0 && closedBraceDepth > 0 && lineIndent === 0) {
      if (unclosedBraceCutIndex !== null) {
        collected.length = unclosedBraceCutIndex;
        unclosedBraceCutIndex = null;
      }
      break;
    }

    collected.push({ line: lineNum, text });

    if (closedBraceDepth === 0 && parenDepth === 0) {
      const declKind = classifyDeclaration(text, {
        sawArrowOnParenClose,
        enclosingBraceSeen,
        lineIndent,
      });

      if (wasClosingPrecedingBlock) {
        wasClosingPrecedingBlock = false;
        if (declKind === "decl" || declKind === "indent_decl") {
          // The block we just exited was a closed preceding function/method/class — discard it.
          if (unclosedBraceCutIndex !== null) {
            collected.length = unclosedBraceCutIndex;
            unclosedBraceCutIndex = null;
          }
          break;
        }
        // Inner sibling guard/control block (e.g. `if (...) { ... }`) — keep and continue walking up.
        unclosedBraceCutIndex = null;
      } else if (declKind === "indent_decl") {
        const hasBlocker =
          lineIndent >= hunkIndent ||
          (seenNonBlankAtOrBelowIndent !== null && seenNonBlankAtOrBelowIndent <= lineIndent) ||
          (hunkIndent === 0 && sawIndentedLineAfterBlank);
        if (hasBlocker) {
          collected.pop();
          break;
        }
        enclosingIndent = lineIndent;
        unclosedBraceCutIndex = null;
        break;
      } else if (declKind === "decl" && (enclosingBraceSeen || lineIndent < hunkIndent)) {
        enclosingIndent = lineIndent;
        unclosedBraceCutIndex = null;
        break;
      } else if (declKind === "top_level_guard") {
        enclosingIndent = lineIndent;
        unclosedBraceCutIndex = null;
        break;
      }

      if (parenDepth === 0) {
        sawArrowOnParenClose = false;
      }
    }

    if (
      trimmed !== "" &&
      parenDepth === 0 &&
      !/^(?:elif|else|except|finally)\b/.test(trimmed) &&
      (seenNonBlankAtOrBelowIndent === null || lineIndent < seenNonBlankAtOrBelowIndent)
    ) {
      seenNonBlankAtOrBelowIndent = lineIndent;
    }
  }

  if (unclosedBraceCutIndex !== null) {
    collected.length = unclosedBraceCutIndex;
  }

  collected.reverse();
  while (collected.length > 0 && collected[0]!.text.trim() === "") {
    collected.shift();
  }
  return { lines: collected, enclosingIndent };
}

function collectAfterLines(
  headLines: readonly string[],
  endLine: number,
  maxAfter: number,
  nextBoundLine: number,
  enclosingIndent: number | null,
): ExpandedContextLine[] {
  if (maxAfter <= 0) return [];
  const limit = Math.min(headLines.length, endLine + maxAfter, nextBoundLine - 1);
  if (endLine + 1 > limit) return [];

  const out: ExpandedContextLine[] = [];
  let braceBalance = 0;

  for (let lineNum = endLine + 1; lineNum <= limit; lineNum++) {
    const text = headLines[lineNum - 1]!;
    out.push({ line: lineNum, text });

    for (const tok of scanDelimiters(text)) {
      if (tok === "{") braceBalance++;
      else if (tok === "}") braceBalance--;
    }

    if (braceBalance < 0 && isStandaloneClosingBrace(text)) {
      const indent = leadingIndent(text);
      const nextText = lineNum < headLines.length ? headLines[lineNum]! : "";
      const nextTrimmed = nextText.trim();
      const closesEnclosingScope =
        indent === 0 ||
        (enclosingIndent !== null && indent <= enclosingIndent) ||
        nextTrimmed === "" ||
        lineNum === headLines.length;
      if (closesEnclosingScope) break;
    }
  }

  while (out.length > 0 && out[out.length - 1]!.text.trim() === "") {
    out.pop();
  }
  return out;
}

export function expandPatchHunks(
  patch: string,
  headContent: string,
  options?: { maxBefore?: number; maxAfter?: number },
): ExpandedHunkContext[] {
  if (!patch || !headContent) return [];
  const spans = parseHunkSpans(patch);
  if (spans.length === 0) return [];

  const maxBefore = Math.max(0, options?.maxBefore ?? DEFAULT_MAX_HUNK_BEFORE);
  const maxAfter = Math.max(0, options?.maxAfter ?? DEFAULT_MAX_HUNK_AFTER);
  const headLines = headContent.split(/\r?\n/);

  const beforeResults = spans.map((span, idx) => {
    const prevEnd = idx > 0 ? spans[idx - 1]!.endLine : 0;
    const minLine = Math.max(prevEnd + 1, span.hunkStartLine - maxBefore, 1);
    return collectBeforeLines(headLines, span, minLine);
  });

  const expanded: ExpandedHunkContext[] = [];
  for (let i = 0; i < spans.length; i++) {
    const span = spans[i]!;
    const { lines: beforeLines, enclosingIndent } = beforeResults[i]!;
    const nextHunk = spans[i + 1];
    const nextBeforeStart = beforeResults[i + 1]?.lines[0]?.line;
    const nextBoundLine = nextHunk
      ? Math.min(nextBeforeStart ?? nextHunk.hunkStartLine, nextHunk.hunkStartLine)
      : headLines.length + 1;

    const afterLines = collectAfterLines(
      headLines,
      span.endLine,
      maxAfter,
      nextBoundLine,
      enclosingIndent,
    );

    if (beforeLines.length > 0 || afterLines.length > 0) {
      expanded.push({
        hunkStartLine: span.hunkStartLine,
        beforeLines,
        ...(afterLines.length > 0 ? { afterLines } : {}),
      });
    }
  }

  return expanded;
}
