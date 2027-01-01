import type { SchedulerPolicyOverrides } from "./bundle-plan.ts";
import type {
  Finding,
  FindingConfidence,
  HygienePolicy,
  PolicyPreset,
  PolicyStrictness,
  RepoPolicy,
} from "../execution/contracts.ts";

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
  minConfidence: "low",
  commentMode: "sticky",
  describeMode: "comment",
  allowInlineSuppressions: true,
};

type ListField =
  | "ignorePatterns"
  | "ignoreAuthors"
  | "ignoreLabels"
  | "targetBranches"
  | "excludedChecks"
  | "allowedTools";
type BooleanField =
  | "verifyFindings"
  | "enableSuggestions"
  | "enableFixLinks"
  | "enableTriggerButtons"
  | "skipDrafts"
  | "dryRun"
  | "allowInlineSuppressions"
  | "autoDiagnoseCi"
  | "redactSecrets";

const LIST_KEY_MAP: Record<string, ListField> = {
  ignore: "ignorePatterns",
  ignore_paths: "ignorePatterns",
  exclude: "ignorePatterns",
  ignore_authors: "ignoreAuthors",
  ignore_labels: "ignoreLabels",
  target_branches: "targetBranches",
  excluded_checks: "excludedChecks",
  tools: "allowedTools",
  allowed_tools: "allowedTools",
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
  auto_diagnose_ci: "autoDiagnoseCi",
  redact_secrets: "redactSecrets",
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

const strictnessPresets: Record<PolicyStrictness, Partial<RepoPolicy>> = {
  quiet: { minSeverity: "high", minConfidence: "high", maxFindings: 5, verifyFindings: true },
  balanced: {
    minSeverity: "medium",
    minConfidence: "medium",
    maxFindings: 7,
    verifyFindings: true,
  },
  thorough: { minSeverity: "low", minConfidence: "low", maxFindings: 20, verifyFindings: true },
};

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
  let currentList: "extends" | ListField | null = null;
  let multilineBlock: "extra_instructions" | null = null;
  let inHygieneBlock = false;
  let inSchedulerBlock = false;
  const hygiene: HygienePolicy = {};
  const scheduler: { -readonly [K in keyof SchedulerPolicyOverrides]: SchedulerPolicyOverrides[K] } = {};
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

    if (inSchedulerBlock) {
      if (/^\s+\S/.test(lineWithoutComment)) {
        const kv = /^([a-zA-Z0-9_.-]+)\s*:\s*(.*)$/.exec(lineWithoutComment.trim());
        if (kv) {
          applySchedulerKey(scheduler, kv[1]!.toLowerCase(), kv[2]!.trim());
        }
        continue;
      }
      inSchedulerBlock = false;
    }

    if (currentList !== null) {
      const item = /^\s*-\s+(.+)$/.exec(lineWithoutComment);
      if (item) {
        if (currentList === "extends") {
          const cleaned = unquote(item[1]!.trim());
          if (cleaned && cleaned.length <= 200) addPreset(cleaned);
        } else {
          const list = (policy[currentList] ??= []);
          pushListEntry(list, item[1]!);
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
      continue;
    }

    if (key === "hygiene") {
      if (!val) inHygieneBlock = true;
      continue;
    }

    if (key === "scheduler") {
      if (!val) inSchedulerBlock = true;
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
      policy.extraInstructions = "";
      if (val === "|" || val === ">") {
        multilineBlock = "extra_instructions";
      } else {
        instructionLines.push(unquote(val));
      }
    } else if (key === "max_findings") {
      const n = Number(val);
      if (Number.isInteger(n) && n >= 1 && n <= 30) policy.maxFindings = n;
    } else if (key === "consensus_passes") {
      if (val !== "") {
        const n = Number(val);
        if (Number.isInteger(n) && (n === 1 || n === 2 || n === 3)) policy.consensusPasses = n;
      }
    } else if (key === "min_confidence_score") {
      if (val !== "") {
        const n = Number(val);
        if (Number.isInteger(n) && n >= 0 && n <= 100) policy.minConfidenceScore = n;
      }
    } else if (key === "min_severity") {
      const lower = unquote(val).toLowerCase();
      if (lower === "low" || lower === "medium" || lower === "high") policy.minSeverity = lower;
    } else if (key === "fail_on" || key === "fail_on_severity") {
      const lower = unquote(val).toLowerCase();
      if (lower === "none" || lower === "off") {
        policy.failOnSeverity = "none";
        policy.failOnSeverityExplicit = true;
      } else if (lower === "low" || lower === "medium" || lower === "high") {
        policy.failOnSeverity = lower;
        policy.failOnSeverityExplicit = true;
      }
    } else if (key === "min_confidence") {
      const lower = unquote(val).toLowerCase();
      if (lower === "low" || lower === "medium" || lower === "high") policy.minConfidence = lower;
    } else if (key === "approval_mode") {
      const lower = unquote(val).toLowerCase();
      if (lower === "forks" || lower === "none" || lower === "all") policy.approvalMode = lower;
    } else if (key === "strictness") {
      const lower = unquote(val).toLowerCase();
      if (lower === "quiet" || lower === "balanced" || lower === "thorough") {
        policy.strictness = lower;
      }
    } else if (key === "comment_mode") {
      const lower = unquote(val).toLowerCase();
      if (lower === "sticky" || lower === "append") policy.commentMode = lower;
    } else if (key === "describe_mode") {
      const lower = unquote(val).toLowerCase();
      if (lower === "comment" || lower === "fenced_pr_body") policy.describeMode = lower;
    }
  }

  const resolved: RepoPolicy = { ...base };
  for (const preset of policy.extends ?? []) {
    Object.assign(resolved, presets[preset]);
    if (presets[preset].failOnSeverity !== undefined) {
      resolved.failOnSeverityExplicit = true;
    }
  }
  if (policy.strictness) Object.assign(resolved, strictnessPresets[policy.strictness]);
  if (policy.extraInstructions !== undefined) {
    policy.extraInstructions = instructionLines.join("\n").trim().slice(0, 6_000);
  }
  Object.assign(resolved, policy);
  resolved.ignorePatterns = [
    ...new Set([...base.ignorePatterns, ...(policy.ignorePatterns ?? [])]),
  ].slice(0, 50);
  for (const field of new Set(Object.values(LIST_KEY_MAP))) {
    if (field === "ignorePatterns" || field === "allowedTools") continue;
    if (base[field] || policy[field]) {
      resolved[field] = [...new Set([...(base[field] ?? []), ...(policy[field] ?? [])])].slice(
        0,
        50,
      );
    }
  }
  // An allowlist must narrow, never widen: intersect repository policy with the
  // trusted base policy when both define one, and deduplicate.
  if (policy.allowedTools !== undefined) {
    const narrowed = base.allowedTools
      ? policy.allowedTools.filter((name) => base.allowedTools!.includes(name))
      : policy.allowedTools;
    resolved.allowedTools = [...new Set(narrowed)].slice(0, 50);
  }
  if (base.hygiene || Object.keys(hygiene).length > 0) {
    resolved.hygiene = { ...base.hygiene, ...hygiene };
  }
  if (base.scheduler || Object.keys(scheduler).length > 0) {
    resolved.scheduler = { ...base.scheduler, ...scheduler };
  }
  return resolved;
}

function applySchedulerKey(
  scheduler: { -readonly [K in keyof SchedulerPolicyOverrides]: SchedulerPolicyOverrides[K] },
  key: string,
  val: string,
): void {
  const cleaned = unquote(val).trim();
  if (cleaned === "") return;
  if (key === "max_bundles") {
    const n = Number(cleaned);
    if (Number.isInteger(n) && n >= 1 && n <= 16) scheduler.maxBundles = n;
  } else if (key === "max_active_bundles") {
    const n = Number(cleaned);
    if (Number.isInteger(n) && n >= 1 && n <= 4) scheduler.maxActiveBundles = n;
  } else if (key === "max_active_calls") {
    const n = Number(cleaned);
    if (Number.isInteger(n) && n >= 1 && n <= 6) scheduler.maxActiveCalls = n;
  } else if (key === "max_optional_calls") {
    const n = Number(cleaned);
    if (Number.isInteger(n) && n >= 0 && n <= 4) scheduler.maxOptionalCalls = n;
  } else if (key === "max_run_micros") {
    if (/^\d+$/.test(cleaned)) scheduler.maxRunMicros = cleaned;
  } else if (key === "final_reserve_micros") {
    if (/^\d+$/.test(cleaned)) scheduler.finalReserveMicros = cleaned;
  } else if (key === "final_reserve_ms") {
    const n = Number(cleaned);
    if (Number.isInteger(n) && n >= 0 && n <= 60_000) scheduler.finalReserveMs = n;
  }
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
  } else if (key === "check_migrations") {
    if (val === "true") hygiene.checkMigrations = true;
    else if (val === "false") hygiene.checkMigrations = false;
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
