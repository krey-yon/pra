import type { Finding, GeneratedOutput, RememberedFinding } from "../execution/contracts.ts";
import { logInfo } from "../log/log.ts";
import { fingerprintFinding } from "./memory.ts";

export type ReviewViewDiagnostic = {
  code: "malformed_annotation_absent_from_observations";
  missingCount: number;
};

export function normalizeFindingPath(filePath: string): string {
  return filePath
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/^\/+/, "");
}

/**
 * Canonical identity key for deduplicating identical records across review views
 * while keeping distinct claims on the same line separate.
 */
export function findingCanonicalKey(finding: Finding): string {
  const issueId = finding.issueId?.trim();
  if (issueId) return `id:${issueId}`;
  const start = finding.startLine ?? finding.line;
  const category = (finding.category ?? "").trim().toLowerCase();
  const title = (finding.title ?? "").trim();
  return [
    normalizeFindingPath(finding.path),
    String(start),
    String(finding.line),
    category,
    title,
    finding.body.trim(),
  ].join("\0");
}

function dedupeFindings(items: readonly Finding[]): Finding[] {
  const seen = new Set<string>();
  const out: Finding[] = [];
  for (const item of items) {
    const key = findingCanonicalKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/**
 * Single canonical view of all observations for a review output.
 * When `observations` is explicitly present (including `[]`), it is authoritative.
 * Legacy records without `observations` merge `findings` and `annotationFindings` once.
 */
export function allObservations(
  output: Pick<GeneratedOutput, "findings" | "observations" | "annotationFindings">,
  options: { onDiagnostic?: (diagnostic: ReviewViewDiagnostic) => void } = {},
): Finding[] {
  if (output.observations !== undefined) {
    const canonical = dedupeFindings(output.observations);
    const annotationFindings = output.annotationFindings ?? [];
    if (annotationFindings.length > 0) {
      const canonicalKeys = new Set(canonical.map(findingCanonicalKey));
      let missingCount = 0;
      for (const annotation of annotationFindings) {
        if (!canonicalKeys.has(findingCanonicalKey(annotation))) {
          missingCount++;
        }
      }
      if (missingCount > 0) {
        logInfo(`review_views:malformed_annotation_absent_from_observations:${missingCount}`);
        options.onDiagnostic?.({
          code: "malformed_annotation_absent_from_observations",
          missingCount,
        });
      }
    }
    return canonical;
  }
  return dedupeFindings([...(output.findings ?? []), ...(output.annotationFindings ?? [])]);
}

/** Deduplicated list of findings eligible to create new inline review comments. */
export function newInlineNotices(output: Pick<GeneratedOutput, "findings">): Finding[] {
  return dedupeFindings(output.findings ?? []);
}

/**
 * Partitions canonical observations into disjoint file-level then inline groups
 * for GitHub Check Run annotations so no finding is emitted twice.
 */
export function partitionCheckAnnotations(
  output: Pick<GeneratedOutput, "findings" | "observations" | "annotationFindings">,
  options: { onDiagnostic?: (diagnostic: ReviewViewDiagnostic) => void } = {},
): Finding[] {
  const canonical = allObservations(output, options);
  const annotationKeys = new Set((output.annotationFindings ?? []).map(findingCanonicalKey));
  const fileLevel: Finding[] = [];
  const inline: Finding[] = [];
  for (const finding of canonical) {
    if (finding.anchorScope === "file" || annotationKeys.has(findingCanonicalKey(finding))) {
      fileLevel.push(finding);
    } else {
      inline.push(finding);
    }
  }
  return [...fileLevel, ...inline];
}

function proseTokenOverlap(a: string, b: string): number {
  const tokenize = (text: string) =>
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9_./-]+/g, " ")
        .split(/\s+/)
        .filter((token) => token.length >= 3),
    );
  const tokensA = tokenize(a);
  const tokensB = tokenize(b);
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let shared = 0;
  for (const token of tokensA) {
    if (tokensB.has(token)) shared++;
  }
  return shared / Math.min(tokensA.size, tokensB.size);
}

/**
 * Matches a current finding against a remembered finding using exact fingerprint
 * or conservative same-path proximity and prose overlap.
 */
export function findingMatchesPrior(
  finding: Pick<Finding, "path" | "line" | "body">,
  prior: Pick<RememberedFinding, "path" | "line" | "body" | "fingerprint">,
): boolean {
  if (prior.fingerprint === fingerprintFinding(finding.path, finding.body)) {
    return true;
  }
  const normalizedFindingPath = normalizeFindingPath(finding.path);
  const normalizedPriorPath = normalizeFindingPath(prior.path);
  if (normalizedFindingPath !== normalizedPriorPath) return false;
  return (
    Math.abs(prior.line - finding.line) <= 4 && proseTokenOverlap(prior.body, finding.body) >= 0.55
  );
}
