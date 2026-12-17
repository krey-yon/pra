import type {
  Finding,
  FindingConfidence,
  PolicyPreset,
  RepoPolicy,
} from "../execution/contracts.ts";

export const DEFAULT_REPO_POLICY: RepoPolicy = {
  ignorePatterns: [],
  extraInstructions: "",
  maxFindings: 20,
  minSeverity: "low",
  failOnSeverity: "none",
  verifyFindings: true,
  enableSuggestions: true,
  minConfidence: "low",
  commentMode: "sticky",
  describeMode: "comment",
};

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

const confidenceOrder: Record<FindingConfidence, number> = {
  low: 1,
  medium: 2,
  high: 3,
};

export function confidenceAtLeast(
  confidence: FindingConfidence | undefined,
  minimum: FindingConfidence,
): boolean {
  if (!confidence) return minimum === "low";
  return confidenceOrder[confidence] >= confidenceOrder[minimum];
}

const presets: Record<PolicyPreset, Partial<RepoPolicy>> = {
  "preset:strict": { failOnSeverity: "medium", verifyFindings: true, minConfidence: "medium" },
  "preset:security": {
    failOnSeverity: "high",
    verifyFindings: true,
    extraInstructions: "Prioritize authorization boundaries, injection risks, and secret exposure.",
  },
};

export function parseRepoPolicyYaml(
  rawText: string,
  base: RepoPolicy = DEFAULT_REPO_POLICY,
): RepoPolicy {
  const policy: Partial<RepoPolicy> = {};
  function addPreset(value: string) {
    if (value !== "preset:strict" && value !== "preset:security") return;
    policy.extends ??= [];
    if (!policy.extends.includes(value)) policy.extends.push(value);
  }
  const lines = rawText.slice(0, 16_000).split(/\r?\n/);
  let currentList: "extends" | "ignore" | "excluded_checks" | null = null;
  let multilineBlock: "extra_instructions" | null = null;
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

    if (currentList) {
      const item = /^\s*-\s+(.+)$/.exec(lineWithoutComment);
      if (item) {
        const cleaned = unquote(item[1]!.trim());
        if (cleaned && cleaned.length <= 200) {
          if (currentList === "extends") addPreset(cleaned);
          else if (currentList === "ignore") policy.ignorePatterns!.push(cleaned);
          else {
            policy.excludedChecks ??= [];
            policy.excludedChecks.push(cleaned);
          }
        }
        continue;
      }
      currentList = null;
    }

    const kv = /^([a-zA-Z0-9_.-]+)\s*:\s*(.*)$/.exec(lineWithoutComment.trim());
    if (!kv) continue;
    const key = kv[1]!.toLowerCase();
    const val = kv[2]!.trim();

    if (key === "extends") {
      if (!val) currentList = "extends";
      else if (val.startsWith("[") && val.endsWith("]")) {
        for (const entry of val.slice(1, -1).split(",")) addPreset(unquote(entry.trim()));
      } else addPreset(unquote(val));
    } else if (key === "ignore" || key === "ignore_paths" || key === "exclude") {
      policy.ignorePatterns ??= [];
      if (!val) {
        currentList = "ignore";
      } else if (val.startsWith("[") && val.endsWith("]")) {
        for (const entry of val.slice(1, -1).split(",")) {
          const cleaned = unquote(entry.trim());
          if (cleaned && cleaned.length <= 200) policy.ignorePatterns.push(cleaned);
        }
      } else {
        const cleaned = unquote(val);
        if (cleaned && cleaned.length <= 200) policy.ignorePatterns.push(cleaned);
      }
    } else if (key === "extra_instructions" || key === "instructions" || key === "rules") {
      policy.extraInstructions = "";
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
    } else if (key === "min_confidence") {
      const lower = unquote(val).toLowerCase();
      if (lower === "low" || lower === "medium" || lower === "high") policy.minConfidence = lower;
    } else if (key === "verify_findings") {
      if (val === "false") policy.verifyFindings = false;
      else if (val === "true") policy.verifyFindings = true;
    } else if (key === "enable_suggestions") {
      if (val === "false") policy.enableSuggestions = false;
      else if (val === "true") policy.enableSuggestions = true;
    } else if (key === "fix_links" || key === "enable_fix_links") {
      if (val === "false") policy.enableFixLinks = false;
      else if (val === "true") policy.enableFixLinks = true;
    } else if (key === "trigger_buttons" || key === "enable_trigger_buttons") {
      if (val === "false") policy.enableTriggerButtons = false;
      else if (val === "true") policy.enableTriggerButtons = true;
    } else if (key === "excluded_checks") {
      if (!val) {
        currentList = "excluded_checks";
      } else if (val.startsWith("[") && val.endsWith("]")) {
        policy.excludedChecks ??= [];
        for (const entry of val.slice(1, -1).split(",")) {
          const cleaned = unquote(entry.trim());
          if (cleaned && cleaned.length <= 200) policy.excludedChecks.push(cleaned);
        }
      } else {
        const cleaned = unquote(val);
        if (cleaned && cleaned.length <= 200) {
          policy.excludedChecks ??= [];
          policy.excludedChecks.push(cleaned);
        }
      }
    } else if (key === "auto_diagnose_ci") {
      if (val === "true") policy.autoDiagnoseCi = true;
      else if (val === "false") policy.autoDiagnoseCi = false;
    } else if (key === "approval_mode") {
      const lower = unquote(val).toLowerCase();
      if (lower === "forks" || lower === "none" || lower === "all") policy.approvalMode = lower;
    } else if (key === "comment_mode") {
      const lower = unquote(val).toLowerCase();
      if (lower === "sticky" || lower === "append") policy.commentMode = lower;
    } else if (key === "describe_mode") {
      const lower = unquote(val).toLowerCase();
      if (lower === "comment" || lower === "fenced_pr_body") policy.describeMode = lower;
    }
  }

  const resolved = { ...base };
  for (const preset of policy.extends ?? []) Object.assign(resolved, presets[preset]);
  if (policy.extraInstructions !== undefined)
    policy.extraInstructions = instructionLines.join("\n").trim().slice(0, 6_000);
  Object.assign(resolved, policy);
  resolved.ignorePatterns = [
    ...new Set([...base.ignorePatterns, ...(policy.ignorePatterns ?? [])]),
  ].slice(0, 50);
  if (resolved.excludedChecks)
    resolved.excludedChecks = [
      ...new Set([...(base.excludedChecks ?? []), ...(policy.excludedChecks ?? [])]),
    ].slice(0, 50);
  return resolved;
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
