import type { AssistantMessage, Context, Model, SimpleStreamOptions, Api } from "@earendil-works/pi-ai";
import type {
  Finding,
  ModelUsage,
  RepoPolicy,
  Snapshot,
} from "../execution/contracts.ts";
import { extractJsonObject } from "./line-anchor.ts";
import { fingerprintFinding } from "./memory.ts";
import { buildVerifySystemPrompt } from "./prompts.ts";
import { DEFAULT_REPO_POLICY, severityAtLeast } from "./repo-policy.ts";

const severityWeight: Record<Finding["severity"], number> = {
  high: 3,
  medium: 2,
  low: 1,
};

function hasBalancedCodeFences(body: string): boolean {
  const fences = body.match(/```/g);
  return !fences || fences.length % 2 === 0;
}

function extractCitedFilePaths(body: string): string[] {
  const out: string[] = [];
  const matches = body.match(/`([^`\n]{3,120})`/g) ?? [];
  for (const raw of matches) {
    const inner = raw.slice(1, -1).trim();
    if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+\.[A-Za-z0-9]{1,8}$/.test(inner)) {
      if (!out.includes(inner)) out.push(inner);
    }
  }
  return out;
}

/**
 * Programmatic evidence verifier: rejects broken Markdown/suggestion fences and drops
 * findings citing file paths absent from the snapshot diff, impact graph, and inspected tool evidence.
 */
export function verifyCitationsDeterministically(
  findings: readonly Finding[],
  snapshot: Snapshot,
  toolEvidence: readonly string[] = [],
): { findings: Finding[]; droppedCount: number } {
  const knownFiles = new Set(snapshot.files.map((f) => f.path));
  const sharedToolCorpus = `${toolEvidence.join("\n")}\n${snapshot.impactSummary ?? ""}`;

  const kept: Finding[] = [];
  let droppedCount = 0;

  for (const finding of findings) {
    if (!hasBalancedCodeFences(finding.body)) {
      droppedCount++;
      continue;
    }

    const citedPaths = extractCitedFilePaths(finding.body);
    if (
      citedPaths.some((p) => !knownFiles.has(p) && !sharedToolCorpus.includes(p))
    ) {
      droppedCount++;
      continue;
    }

    kept.push(finding);
  }

  return { findings: kept, droppedCount };
}

function tokenOverlap(a: string, b: string): number {
  const words = (text: string) =>
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 4),
    );
  const setA = words(a);
  const setB = words(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let shared = 0;
  for (const w of setA) {
    if (setB.has(w)) shared++;
  }
  return shared / Math.min(setA.size, setB.size);
}

/**
 * Deterministic filtering pass: deduplicates against prior PR memory & existing bot
 * comments, enforces severity threshold and max findings, and orders high->low.
 */
export function filterFindings(
  candidates: readonly Finding[],
  snapshot: Snapshot,
  policy: RepoPolicy = snapshot.repoPolicy ?? DEFAULT_REPO_POLICY,
): { findings: Finding[]; suppressedCount: number } {
  const rememberedBlocked = new Set<string>();
  for (const f of snapshot.memory?.prFindings ?? []) {
    if (f.status === "open" || f.status === "dismissed") {
      rememberedBlocked.add(f.fingerprint);
    }
  }

  const botComments = (snapshot.priorReviewComments ?? []).filter((c) => c.isBot && c.path);
  const kept: Finding[] = [];
  const seenKeys = new Set<string>();
  let suppressedCount = 0;

  for (const finding of candidates) {
    if (!severityAtLeast(finding.severity, policy.minSeverity)) {
      suppressedCount++;
      continue;
    }
    const fp = fingerprintFinding(finding.path, finding.body);
    if (rememberedBlocked.has(fp) || seenKeys.has(fp)) {
      suppressedCount++;
      continue;
    }
    const overlapsBot = botComments.some(
      (c) =>
        c.path === finding.path &&
        (c.line === undefined || Math.abs(c.line - finding.line) <= 4) &&
        tokenOverlap(c.body, finding.body) >= 0.55,
    );
    if (overlapsBot) {
      suppressedCount++;
      continue;
    }
    seenKeys.add(fp);
    kept.push(finding);
  }

  kept.sort((a, b) => {
    const sevDiff = severityWeight[b.severity] - severityWeight[a.severity];
    if (sevDiff !== 0) return sevDiff;
    const pathDiff = a.path.localeCompare(b.path);
    return pathDiff !== 0 ? pathDiff : a.line - b.line;
  });

  const limited = kept.slice(0, policy.maxFindings);
  suppressedCount += Math.max(0, kept.length - limited.length);
  return { findings: limited, suppressedCount };
}

export type CompleteFn = (
  model: Model<Api>,
  context: Context,
  options: SimpleStreamOptions,
) => Promise<AssistantMessage>;

/**
 * Optional adversarial verification & reflection pass on candidate findings.
 * Fails open safely if the verification call aborts or emits unparseable text.
 */
export async function reflectOnFindings(options: {
  findings: Finding[];
  snapshot: Snapshot;
  toolEvidence?: readonly string[];
  model: Model<Api>;
  complete: CompleteFn;
  signal: AbortSignal;
}): Promise<{ findings: Finding[]; droppedCount: number; usageDelta?: ModelUsage | null }> {
  const { findings, snapshot, toolEvidence = [], model, complete, signal } = options;
  if (findings.length === 0 || signal.aborted) {
    return { findings, droppedCount: 0, usageDelta: null };
  }

  const numberedCandidates = findings.map((f, index) => ({
    index,
    path: f.path,
    line: f.line,
    severity: f.severity,
    body: f.body.slice(0, 1_200),
  }));

  const relevantFiles = new Set(findings.map((f) => f.path));
  const patchSnippets = snapshot.files
    .filter((f) => relevantFiles.has(f.path))
    .map((f) => `### ${f.path}\n${f.patch.slice(0, 8_000)}`)
    .join("\n\n");

  const rulesSection = snapshot.memory?.repoRules.length
    ? `\n<learned_repo_memory>\n${snapshot.memory.repoRules.map((r) => `- [${r.kind}] ${r.ruleText}`).join("\n")}\n</learned_repo_memory>`
    : "";

  const evidenceSection = toolEvidence.length
    ? `<verified_tool_evidence>\n${toolEvidence.slice(0, 6).join("\n---\n").slice(0, 6_000)}\n</verified_tool_evidence>`
    : "";

  const userPrompt = [
    `<candidates>\n${JSON.stringify(numberedCandidates, null, 2)}\n</candidates>`,
    rulesSection,
    evidenceSection,
    `<relevant_diffs>\n${patchSnippets}\n</relevant_diffs>`,
  ]
    .filter(Boolean)
    .join("\n\n");

  try {
    const result = await complete(
      model,
      {
        systemPrompt: buildVerifySystemPrompt(),
        messages: [{ role: "user", content: userPrompt, timestamp: Date.now() }],
      },
      {
        signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]),
        maxTokens: Math.min(1536, model.maxTokens),
        timeoutMs: 25_000,
        maxRetries: 0,
      },
    );
    if (result.stopReason !== "stop") return { findings, droppedCount: 0, usageDelta: null };
    const text = result.content
      .filter((c) => c.type === "text")
      .map((c) => c.text)
      .join("\n");
    const parsed = extractJsonObject(text) as { decisions?: unknown };
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.decisions)) {
      return { findings, droppedCount: 0, usageDelta: null };
    }

    const decisionByIndex = new Map<
      number,
      { keep: boolean; severity?: Finding["severity"] }
    >();
    for (const d of parsed.decisions) {
      if (!d || typeof d !== "object") continue;
      const item = d as Record<string, unknown>;
      if (typeof item.index === "number" && typeof item.keep === "boolean") {
        const evidenceStatus =
          typeof item.evidence_status === "string" ? item.evidence_status.toLowerCase() : undefined;
        const trigger =
          typeof item.trigger_condition === "string" ? item.trigger_condition.trim() : undefined;
        const keep =
          item.keep &&
          evidenceStatus !== "refuted" &&
          !(evidenceStatus === "unverified" && (!trigger || trigger.length < 4));
        const sev =
          item.severity === "low" || item.severity === "medium" || item.severity === "high"
            ? item.severity
            : undefined;
        decisionByIndex.set(item.index, { keep, severity: sev });
      }
    }

    const verified: Finding[] = [];
    let droppedCount = 0;
    for (let i = 0; i < findings.length; i++) {
      const f = findings[i]!;
      const decision = decisionByIndex.get(i);
      if (decision && !decision.keep) {
        droppedCount++;
        continue;
      }
      verified.push(
        decision?.severity ? { ...f, severity: decision.severity } : f,
      );
    }
    const u = result.usage;
    const usageDelta =
      u && u.input + u.output + u.cacheRead + u.cacheWrite > 0
        ? {
            provider: model.provider,
            model: model.id,
            resolvedModel: result.responseModel ?? result.model,
            inputTokens: u.input,
            outputTokens: u.output,
            cacheReadTokens: u.cacheRead,
            cacheWriteTokens: u.cacheWrite,
          }
        : null;
    return { findings: verified, droppedCount, usageDelta };
  } catch {
    return { findings, droppedCount: 0, usageDelta: null };
  }
}
