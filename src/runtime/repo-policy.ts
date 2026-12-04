import type { Finding, HygienePolicy, RepoPolicy } from "../execution/contracts.ts";

export const DEFAULT_REPO_POLICY: RepoPolicy = {
  ignorePatterns: [],
  skipDrafts: true,
  dryRun: false,
  extraInstructions: "",
  maxFindings: 20,
  minSeverity: "low",
  failOnSeverity: "none",
  verifyFindings: true,
  enableSuggestions: true,
  allowInlineSuppressions: true,
};

type ListField = "ignorePatterns" | "ignoreAuthors" | "ignoreLabels" | "targetBranches";
type BooleanField =
  | "verifyFindings"
  | "enableSuggestions"
  | "enableFixLinks"
  | "enableTriggerButtons"
  | "skipDrafts"
  | "dryRun"
  | "allowInlineSuppressions";

const LIST_KEY_MAP: Record<string, ListField> = {
  ignore: "ignorePatterns",
  ignore_paths: "ignorePatterns",
  exclude: "ignorePatterns",
  ignore_authors: "ignoreAuthors",
  ignore_labels: "ignoreLabels",
  target_branches: "targetBranches",
};

const BOOLEAN_KEY_MAP: Record<string, BooleanField> = {
  verify_findings: "verifyFindings",
  enable_suggestions: "enableSuggestions",
  fix_links: "enableFixLinks",
  enable_fix_links: "enableFixLinks",
  trigger_buttons: "enableTriggerButtons",
  enable_trigger_buttons: "enableTriggerButtons",
  skip_drafts: "skipDrafts",
  dry_run: "dryRun",
  allow_inline_suppressions: "allowInlineSuppressions",
};

function pushListEntry(target: string[], raw: string): void {
  const cleaned = unquote(raw.trim());
  if (cleaned && cleaned.length <= 200) target.push(cleaned);
}

const severityOrder: Record<Finding["severity"], number> = {
  low: 1,
  medium: 2,
  high: 3,
};

export function severityAtLeast(
  severity: Finding["severity"],
  minimum: Finding["severity"],
): boolean {
  return severityOrder[severity] >= severityOrder[minimum];
}

/**
 * Lightweight, safe parser for `.strivon.yml` / `.strivon.yaml` fetched from baseSha.
 * Avoids executing YAML tags or complex regexes on untrusted repository content.
 */
export function parseRepoPolicyYaml(rawText: string): RepoPolicy {
  const policy: RepoPolicy = {
    ...DEFAULT_REPO_POLICY,
    ignorePatterns: [],
  };
  const lines = rawText.slice(0, 16_000).split(/\r?\n/);
  let currentList: ListField | null = null;
  let multilineBlock: "extra_instructions" | null = null;
  let inHygieneBlock = false;
  const hygiene: HygienePolicy = {};
  const instructionLines: string[] = [];

  for (const rawLine of lines) {
    const lineWithoutComment = stripInlineComment(rawLine);
    if (!lineWithoutComment.trim()) {
      if (multilineBlock === "extra_instructions") instructionLines.push("");
      continue;
    }

    if (multilineBlock === "extra_instructions") {
      if (/^\s{2,}\S/.test(rawLine) || /^\s+$/.test(rawLine)) {
        instructionLines.push(rawLine.trim());
        continue;
      }
      multilineBlock = null;
    }

    if (inHygieneBlock) {
      if (/^\s+\S/.test(lineWithoutComment)) {
        const kv = /^([a-zA-Z0-9_.-]+)\s*:\s*(.*)$/.exec(lineWithoutComment.trim());
        if (kv) {
          applyHygieneKey(hygiene, kv[1]!.toLowerCase(), kv[2]!.trim());
        }
        continue;
      }
      inHygieneBlock = false;
    }

    if (currentList !== null) {
      const item = /^\s*-\s+(.+)$/.exec(lineWithoutComment);
      if (item) {
        const list = (policy[currentList] ??= []);
        pushListEntry(list, item[1]!);
        continue;
      }
      currentList = null;
    }

    const kv = /^([a-zA-Z0-9_.-]+)\s*:\s*(.*)$/.exec(lineWithoutComment.trim());
    if (!kv) continue;
    const key = kv[1]!.toLowerCase();
    const val = kv[2]!.trim();

    if (key === "hygiene") {
      if (!val) inHygieneBlock = true;
      continue;
    }

    const listField = LIST_KEY_MAP[key];
    if (listField) {
      const list = (policy[listField] ??= []);
      if (!val) {
        currentList = listField;
      } else if (val.startsWith("[") && val.endsWith("]")) {
        for (const entry of val.slice(1, -1).split(",")) {
          pushListEntry(list, entry);
        }
      } else {
        pushListEntry(list, val);
      }
      continue;
    }

    const boolField = BOOLEAN_KEY_MAP[key];
    if (boolField) {
      if (val === "false") policy[boolField] = false;
      else if (val === "true") policy[boolField] = true;
      continue;
    }

    if (key === "extra_instructions" || key === "instructions" || key === "rules") {
      if (val === "|" || val === ">") {
        multilineBlock = "extra_instructions";
      } else {
        instructionLines.push(unquote(val));
      }
    } else if (key === "max_findings") {
      const n = Number(val);
      if (Number.isInteger(n) && n >= 1 && n <= 30) policy.maxFindings = n;
    } else if (key === "min_severity") {
      const lower = unquote(val).toLowerCase();
      if (lower === "low" || lower === "medium" || lower === "high") policy.minSeverity = lower;
    } else if (key === "fail_on" || key === "fail_on_severity") {
      const lower = unquote(val).toLowerCase();
      if (lower === "none" || lower === "off") policy.failOnSeverity = "none";
      else if (lower === "low" || lower === "medium" || lower === "high")
        policy.failOnSeverity = lower;
    }
  }

  policy.extraInstructions = instructionLines.join("\n").trim().slice(0, 6_000);
  for (const field of new Set(Object.values(LIST_KEY_MAP))) {
    if (policy[field]) policy[field] = policy[field].slice(0, 50);
  }
  if (Object.keys(hygiene).length > 0) {
    policy.hygiene = hygiene;
  }
  return policy;
}

function applyHygieneKey(hygiene: HygienePolicy, key: string, val: string): void {
  if (key === "max_lines") {
    if (val !== "") {
      const n = Number(val);
      if (Number.isInteger(n) && n >= 1 && n <= 100_000) hygiene.maxLines = n;
    }
  } else if (key === "max_files") {
    if (val !== "") {
      const n = Number(val);
      if (Number.isInteger(n) && n >= 1 && n <= 1_000) hygiene.maxFiles = n;
    }
  } else if (key === "min_description_chars") {
    if (val !== "") {
      const n = Number(val);
      if (Number.isInteger(n) && n >= 0 && n <= 10_000) hygiene.minDescriptionChars = n;
    }
  } else if (key === "require_lockfile_sync") {
    if (val === "true") hygiene.requireLockfileSync = true;
    else if (val === "false") hygiene.requireLockfileSync = false;
  } else if (key === "require_changelog") {
    if (val === "true") hygiene.requireChangelog = true;
    else if (val === "false") hygiene.requireChangelog = false;
  } else if (key === "bypass_keyword") {
    const cleaned = unquote(val).trim();
    const lower = cleaned.toLowerCase();
    hygiene.bypassKeyword =
      lower === "off" || lower === "none" || cleaned === "" ? "" : cleaned.slice(0, 64);
  }
}

/** Deterministic glob matcher supporting `*`, `**`, `?` without backtracking blowups. */
export function matchGlob(pattern: string, filePath: string): boolean {
  const normalizedPattern = pattern.trim().replace(/^\.\//, "").replace(/\/+$/, "");
  const normalizedPath = filePath.replace(/^\.\//, "");
  if (!normalizedPattern) return false;
  if (!normalizedPattern.includes("*") && !normalizedPattern.includes("?")) {
    return (
      normalizedPath === normalizedPattern ||
      normalizedPath.startsWith(`${normalizedPattern}/`) ||
      normalizedPath.endsWith(`/${normalizedPattern}`)
    );
  }
  const patSegments = normalizedPattern.split("/");
  const pathSegments = normalizedPath.split("/");
  return matchSegments(patSegments, 0, pathSegments, 0);
}

function matchSegments(pat: string[], pi: number, path: string[], si: number): boolean {
  while (pi < pat.length) {
    const token = pat[pi]!;
    if (token === "**") {
      if (pi === pat.length - 1) return true;
      for (let k = si; k <= path.length; k++) {
        if (matchSegments(pat, pi + 1, path, k)) return true;
      }
      return false;
    }
    if (si >= path.length || !matchWildcardSegment(token, path[si]!)) return false;
    pi++;
    si++;
  }
  return si === path.length;
}

function matchWildcardSegment(pattern: string, text: string): boolean {
  let pi = 0;
  let ti = 0;
  let starIdx = -1;
  let matchIdx = 0;
  while (ti < text.length) {
    if (pi < pattern.length && (pattern[pi] === "?" || pattern[pi] === text[ti])) {
      pi++;
      ti++;
    } else if (pi < pattern.length && pattern[pi] === "*") {
      starIdx = pi++;
      matchIdx = ti;
    } else if (starIdx !== -1) {
      pi = starIdx + 1;
      ti = ++matchIdx;
    } else {
      return false;
    }
  }
  while (pi < pattern.length && pattern[pi] === "*") pi++;
  return pi === pattern.length;
}

function stripInlineComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === "#" && !inSingle && !inDouble && (i === 0 || /\s/.test(line[i - 1]!))) {
      return line.slice(0, i);
    }
  }
  return line;
}

function unquote(val: string): string {
  if (
    (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
    (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
  ) {
    return val.slice(1, -1);
  }
  return val;
}
