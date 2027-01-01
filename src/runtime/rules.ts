import { matchGlob } from "./repo-policy.ts";

/** Repository instruction files loaded from the trusted base branch across GitHub and local CLI. */
export const BASE_INSTRUCTION_FILES: readonly string[] = [
  "AGENTS.md",
  "CLAUDE.md",
  ".strivon/rules.md",
  ".github/copilot-instructions.md",
  ".cursorrules",
];

/** Rule directories supporting frontmatter globs/alwaysApply (`*.md` and Cursor `*.mdc`). */
export const SCOPED_RULE_DIRS: readonly { dir: string; extensions: readonly string[] }[] = [
  { dir: ".strivon/rules", extensions: [".md"] },
  { dir: ".cursor/rules", extensions: [".mdc", ".md"] },
];

export type RuleFile = {
  path: string;
  body: string;
  globs: string[];
  alwaysApply: boolean;
  hasFrontmatter: boolean;
};

/**
 * Minimal safe parser for `.strivon/rules/*.md` and `.cursor/rules/*.mdc` frontmatter:
 * supports scalar/comma/inline-array `globs` and boolean `alwaysApply`; ignores other keys.
 */
export function parseRuleMarkdown(path: string, raw: string): RuleFile {
  const text = raw.slice(0, 8_000).replace(/\r\n/g, "\n");
  if (!text.startsWith("---\n")) {
    return { path, body: text.trim(), globs: [], alwaysApply: true, hasFrontmatter: false };
  }
  const close = text.indexOf("\n---", 4);
  if (close === -1) {
    return { path, body: text.trim(), globs: [], alwaysApply: true, hasFrontmatter: false };
  }
  const fm = text.slice(4, close);
  const body = text
    .slice(close + 4)
    .replace(/^\n/, "")
    .trim();
  const globs: string[] = [];
  let alwaysApply = false;
  for (const rawLine of fm.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!match) continue;
    const key = match[1]!.toLowerCase();
    const value = match[2]!.trim();
    if (key === "globs") {
      const rawItems =
        value.startsWith("[") && value.endsWith("]")
          ? value.slice(1, -1).split(",")
          : value.split(",");
      for (const item of rawItems) {
        const cleaned = unquote(item.trim());
        if (cleaned && cleaned.length <= 200 && !globs.includes(cleaned)) globs.push(cleaned);
      }
    } else if (key === "alwaysapply") {
      alwaysApply = value.toLowerCase() === "true";
    }
  }
  return {
    path,
    body,
    globs: globs.slice(0, 20),
    alwaysApply,
    hasFrontmatter: true,
  };
}

export function ruleAppliesToPaths(rule: RuleFile, changedPaths: readonly string[]): boolean {
  if (rule.alwaysApply) return true;
  if (rule.globs.length === 0) return !rule.hasFrontmatter;
  return changedPaths.some((filePath) => rule.globs.some((glob) => matchGlob(glob, filePath)));
}

/** Scope glob for a file path, used by path-scoped repo memory learnings. */
export function scopeGlobForPath(filePath: string): string {
  const cleaned = filePath.replace(/^\.\//, "").replace(/^\/+/, "");
  const slash = cleaned.lastIndexOf("/");
  if (slash <= 0) return "*";
  return `${cleaned.slice(0, slash)}/**`;
}

function unquote(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
    (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
  ) {
    return value.slice(1, -1);
  }
  return value;
}
