import { createHash } from "node:crypto";
import type { SkippedFile, SnapshotFile } from "../execution/contracts.ts";
import { groupFilesForReview, isTestFilePath } from "./diff-context.ts";
import { normalizeEvidencePath } from "./evidence-ledger.ts";
import type { EvidenceReceipt } from "./evidence-receipts.ts";
import type { ModelCostRates } from "./pricing.ts";
import { computeCostMicros } from "./usage-observer.ts";

export type SchedulerMode = "legacy" | "shadow" | "enforce";
export type CandidatePriority = "critical" | "normal" | "low";
export type SkipReason =
  | "budget"
  | "time"
  | "limit"
  | "oversize"
  | "source_missing"
  | "incomplete_passes"
  | "cancelled"
  | "stale";

export type SchedulerConfig = Readonly<{
  mode: SchedulerMode;
  maxBundles: number;
  maxActiveBundles: number;
  maxActiveCalls: number;
  maxRunMicros: string | null;
  finalReserveMicros: string;
  finalReserveMs: number;
  maxOptionalCalls: number;
}>;

export type SchedulerPolicyOverrides = Partial<
  Omit<SchedulerConfig, "mode">
>;

export const DEFAULT_SCHEDULER_CONFIG: SchedulerConfig = {
  mode: "shadow",
  maxBundles: 8,
  maxActiveBundles: 1,
  maxActiveCalls: 2,
  maxRunMicros: null,
  finalReserveMicros: "50000",
  finalReserveMs: 15_000,
  maxOptionalCalls: 1,
};

export type BundleCandidate = Readonly<{
  planIndex: number;
  key: string;
  files: readonly SnapshotFile[];
  paths: readonly string[];
  module: string;
  priority: CandidatePriority;
  changedRightLines: number;
  weightedLines: number;
  requiredPasses: number;
  predictedMs: number;
  reserveMicros: bigint | null;
  estimatedBytes: number;
}>;

export type BundlePlan = Readonly<{
  schedulerVersion: "v1";
  planIdentity: string;
  candidates: readonly BundleCandidate[];
  totalEligibleChangedLines: number;
}>;

const SCHEDULER_VERSION = "v1" as const;
const MAX_LINE_WEIGHT = 200;
const DEFAULT_SYSTEM_OVERHEAD_TOKENS = 3_500;
const DEFAULT_OUTPUT_TOKENS = 2_048;

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function parseMicrosString(value: string | null | undefined): string | null {
  if (typeof value !== "string" || !/^\d+$/.test(value.trim())) return null;
  return value.trim();
}

function parseSchedulerMode(value: unknown): SchedulerMode {
  if (value === "legacy" || value === "shadow" || value === "enforce") return value;
  return DEFAULT_SCHEDULER_CONFIG.mode;
}

/**
 * Resolves effective scheduler configuration by clamping instance settings and
 * allowing lower-trust repository overrides to narrow ceilings only.
 */
export function resolveEffectiveSchedulerConfig(
  instance?: Partial<SchedulerConfig>,
  repoOverride?: SchedulerPolicyOverrides,
): SchedulerConfig {
  const mode = parseSchedulerMode(instance?.mode);
  let maxBundles = clampInt(instance?.maxBundles, DEFAULT_SCHEDULER_CONFIG.maxBundles, 1, 16);
  let maxActiveBundles = clampInt(
    instance?.maxActiveBundles,
    DEFAULT_SCHEDULER_CONFIG.maxActiveBundles,
    1,
    4,
  );
  let maxActiveCalls = clampInt(
    instance?.maxActiveCalls,
    DEFAULT_SCHEDULER_CONFIG.maxActiveCalls,
    1,
    6,
  );
  let maxOptionalCalls = clampInt(
    instance?.maxOptionalCalls,
    DEFAULT_SCHEDULER_CONFIG.maxOptionalCalls,
    0,
    4,
  );
  let maxRunMicros =
    instance?.maxRunMicros === undefined
      ? DEFAULT_SCHEDULER_CONFIG.maxRunMicros
      : instance.maxRunMicros === null
        ? null
        : parseMicrosString(instance.maxRunMicros);
  let finalReserveMicros =
    parseMicrosString(instance?.finalReserveMicros) ?? DEFAULT_SCHEDULER_CONFIG.finalReserveMicros;
  let finalReserveMs = clampInt(
    instance?.finalReserveMs,
    DEFAULT_SCHEDULER_CONFIG.finalReserveMs,
    0,
    60_000,
  );

  if (repoOverride) {
    if (repoOverride.maxBundles !== undefined) {
      maxBundles = Math.min(maxBundles, clampInt(repoOverride.maxBundles, maxBundles, 1, 16));
    }
    if (repoOverride.maxActiveBundles !== undefined) {
      maxActiveBundles = Math.min(
        maxActiveBundles,
        clampInt(repoOverride.maxActiveBundles, maxActiveBundles, 1, 4),
      );
    }
    if (repoOverride.maxActiveCalls !== undefined) {
      maxActiveCalls = Math.min(
        maxActiveCalls,
        clampInt(repoOverride.maxActiveCalls, maxActiveCalls, 1, 6),
      );
    }
    if (repoOverride.maxOptionalCalls !== undefined) {
      maxOptionalCalls = Math.min(
        maxOptionalCalls,
        clampInt(repoOverride.maxOptionalCalls, maxOptionalCalls, 0, 4),
      );
    }
    if (repoOverride.maxRunMicros !== undefined && repoOverride.maxRunMicros !== null) {
      const overrideCap = parseMicrosString(repoOverride.maxRunMicros);
      if (overrideCap !== null) {
        if (maxRunMicros === null || BigInt(overrideCap) < BigInt(maxRunMicros)) {
          maxRunMicros = overrideCap;
        }
      }
    }
    if (repoOverride.finalReserveMicros !== undefined) {
      const overrideReserve = parseMicrosString(repoOverride.finalReserveMicros);
      if (overrideReserve !== null && BigInt(overrideReserve) > BigInt(finalReserveMicros)) {
        finalReserveMicros = overrideReserve;
      }
    }
    if (repoOverride.finalReserveMs !== undefined) {
      finalReserveMs = Math.max(
        finalReserveMs,
        clampInt(repoOverride.finalReserveMs, finalReserveMs, 0, 60_000),
      );
    }
  }

  return {
    mode,
    maxBundles,
    maxActiveBundles,
    maxActiveCalls,
    maxRunMicros,
    finalReserveMicros,
    finalReserveMs,
    maxOptionalCalls,
  };
}

function moduleKeyFor(path: string): string {
  const normalized = normalizeEvidencePath(path);
  const parts = normalized.split("/");
  return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : (parts[0] ?? "root");
}

function classifyFilePriority(file: SnapshotFile): CandidatePriority {
  const lower = file.path.toLowerCase();
  if (
    lower.includes("auth") ||
    lower.includes("security") ||
    lower.includes("crypto") ||
    lower.includes("permission") ||
    lower.includes("sql") ||
    lower.startsWith("migrations/")
  ) {
    return "critical";
  }
  const isDoc =
    lower.endsWith(".md") ||
    lower.endsWith(".txt") ||
    lower.startsWith("docs/") ||
    lower.includes("/docs/");
  const isConfig =
    lower.endsWith(".json") || lower.endsWith(".yml") || lower.endsWith(".yaml");
  if (isDoc || isConfig || isTestFilePath(lower)) return "low";
  return "normal";
}

function classifyBundlePriority(files: readonly SnapshotFile[]): CandidatePriority {
  let hasNormal = false;
  for (const file of files) {
    const priority = classifyFilePriority(file);
    if (priority === "critical") return "critical";
    if (priority === "normal") hasNormal = true;
  }
  return hasNormal ? "normal" : files.length === 0 ? "normal" : "low";
}

function estimateBundleBytes(files: readonly SnapshotFile[]): number {
  let bytes = 0;
  for (const file of files) {
    bytes += Buffer.byteLength(file.patch, "utf8");
    for (const ctx of file.expandedContext ?? []) {
      for (const entry of ctx.beforeLines) {
        bytes += Buffer.byteLength(entry.text, "utf8") + 16;
      }
      for (const entry of ctx.afterLines ?? []) {
        bytes += Buffer.byteLength(entry.text, "utf8") + 16;
      }
    }
  }
  return bytes;
}

function countChangedRightLines(files: readonly SnapshotFile[]): number {
  let total = 0;
  for (const file of files) {
    total += new Set(file.changedLines).size;
  }
  return total;
}

function estimateConservativeReserveMicros(
  estimatedBytes: number,
  requiredPasses: number,
  modelRates: Partial<ModelCostRates> | undefined,
  maxTokens: number,
): bigint | null {
  const inputTokens = Math.ceil(estimatedBytes / 3.5) + DEFAULT_SYSTEM_OVERHEAD_TOKENS;
  const perPass = computeCostMicros(
    {
      total: inputTokens,
      ordinary: inputTokens,
      read: 0,
      write: 0,
      output: maxTokens,
    },
    modelRates,
  );
  if (perPass === null) return null;
  return BigInt(perPass) * BigInt(Math.max(1, requiredPasses));
}

function defaultPredictBundleMs(estimatedBytes: number, requiredPasses: number): number {
  const singlePassMs = 5_000 + Math.ceil(estimatedBytes / 1_500) * 1_000;
  return Math.min(35_000, Math.max(5_000, singlePassMs * Math.max(1, requiredPasses)));
}

/**
 * Freezes all candidate review bundles once with immutable `planIndex` values
 * and a canonical `planIdentity` independent of latency estimates.
 */
export function buildBundlePlan(options: {
  files: readonly SnapshotFile[];
  maxBundleBytes: number;
  maxFilesPerBundle?: number;
  hasTools: boolean;
  requiredPasses: number;
  baseSha: string;
  headSha: string;
  modelRoute: string;
  promptVersion: string;
  policyHash: string;
  contextDigest?: string;
  modelRates?: Partial<ModelCostRates>;
  maxTokens?: number;
  predictedBundleMs?: (bundleBytes: number, passes: number) => number;
  computeBundleKey: (files: readonly SnapshotFile[]) => string;
}): BundlePlan {
  const maxFiles = options.maxFilesPerBundle ?? 10;
  const groups = options.hasTools
    ? groupFilesForReview(options.files, options.maxBundleBytes, maxFiles)
    : options.files.length === 0
      ? []
      : [[...options.files]];

  const requiredPasses = Math.min(3, Math.max(1, Math.trunc(options.requiredPasses || 1)));
  const maxTokens =
    typeof options.maxTokens === "number" && Number.isFinite(options.maxTokens) && options.maxTokens > 0
      ? Math.trunc(options.maxTokens)
      : DEFAULT_OUTPUT_TOKENS;
  const predictMs = options.predictedBundleMs ?? defaultPredictBundleMs;

  const candidates: BundleCandidate[] = groups.map((group, planIndex) => {
    const paths = group.map((file) => normalizeEvidencePath(file.path));
    const estimatedBytes = estimateBundleBytes(group);
    const changedRightLines = countChangedRightLines(group);
    const weightedLines = Math.min(MAX_LINE_WEIGHT, Math.max(1, changedRightLines));
    const predictedMs = Math.max(1, Math.trunc(predictMs(estimatedBytes, requiredPasses)));
    const reserveMicros = estimateConservativeReserveMicros(
      estimatedBytes,
      requiredPasses,
      options.modelRates,
      maxTokens,
    );
    return {
      planIndex,
      key: options.computeBundleKey(group),
      files: group,
      paths,
      module: group.length > 0 ? moduleKeyFor(group[0]!.path) : "root",
      priority: classifyBundlePriority(group),
      changedRightLines,
      weightedLines,
      requiredPasses,
      predictedMs,
      reserveMicros,
      estimatedBytes,
    };
  });

  // Latency estimates are excluded from planIdentity so scheduling updates never invalidate checkpoints.
  const planIdentity = createHash("sha256")
    .update(
      JSON.stringify({
        schedulerVersion: SCHEDULER_VERSION,
        baseSha: options.baseSha,
        headSha: options.headSha,
        bundles: candidates.map((candidate) => [...candidate.paths].sort()),
        modelRoute: options.modelRoute,
        promptVersion: options.promptVersion,
        policyHash: options.policyHash,
        requiredPasses,
        contextDigest: options.contextDigest ?? "",
      }),
      "utf8",
    )
    .digest("hex")
    .slice(0, 24);

  const totalEligibleChangedLines = countChangedRightLines(options.files);
  return {
    schedulerVersion: SCHEDULER_VERSION,
    planIdentity,
    candidates,
    totalEligibleChangedLines,
  };
}

const PRIORITY_BAND_ORDER: readonly CandidatePriority[] = ["critical", "normal", "low"];

/**
 * Ranks pending candidates by priority band, taking one candidate per module
 * before starting the second round. Within each round, ranks by value density
 * (`weightedLines / predictedMs`) descending and breaks ties by `planIndex`.
 */
export function rankPendingCandidates(candidates: readonly BundleCandidate[]): BundleCandidate[] {
  const ranked: BundleCandidate[] = [];
  for (const band of PRIORITY_BAND_ORDER) {
    const inBand = candidates.filter((candidate) => candidate.priority === band);
    if (inBand.length === 0) continue;

    const byModule = new Map<string, BundleCandidate[]>();
    for (const candidate of inBand) {
      const list = byModule.get(candidate.module) ?? [];
      list.push(candidate);
      byModule.set(candidate.module, list);
    }

    const compareDensity = (a: BundleCandidate, b: BundleCandidate) => {
      const densityA = a.weightedLines / Math.max(1, a.predictedMs);
      const densityB = b.weightedLines / Math.max(1, b.predictedMs);
      if (densityA !== densityB) return densityB - densityA;
      return a.planIndex - b.planIndex;
    };

    for (const list of byModule.values()) {
      list.sort(compareDensity);
    }

    let round = 0;
    for (;;) {
      const roundItems: BundleCandidate[] = [];
      for (const list of byModule.values()) {
        if (round < list.length) roundItems.push(list[round]!);
      }
      if (roundItems.length === 0) break;
      roundItems.sort(compareDensity);
      ranked.push(...roundItems);
      round++;
    }
  }
  return ranked;
}

export type AdmissionItem = Readonly<{
  id: string;
  reserveMicros: bigint | null;
  predictedMs: number;
  priority?: CandidatePriority;
}>;

/**
 * Pure single-pass serial admission matching Plan 03's invariants.
 * An expensive item skipped for budget or time never blocks a cheaper later item.
 */
export function selectCandidates(
  items: readonly AdmissionItem[],
  limits: {
    spendableMicros: bigint | null;
    workTimeMs: number;
    maxBundles: number;
  },
): {
  accepted: string[];
  gaps: Array<{ id: string; reason: SkipReason }>;
  remainingMicros: bigint | null;
  remainingMs: number;
} {
  const accepted: string[] = [];
  const gaps: Array<{ id: string; reason: SkipReason }> = [];
  let remainingMicros = limits.spendableMicros;
  let remainingMs = Math.max(0, limits.workTimeMs);

  for (const item of items) {
    let reason: SkipReason | null = null;
    if (accepted.length >= limits.maxBundles) {
      reason = "limit";
    } else if (remainingMicros !== null) {
      if (item.reserveMicros === null || item.reserveMicros > remainingMicros) {
        reason = "budget";
      }
    }
    if (reason === null && item.predictedMs > remainingMs) {
      reason = "time";
    }
    if (reason !== null) {
      gaps.push({ id: item.id, reason });
      continue;
    }
    accepted.push(item.id);
    if (remainingMicros !== null && item.reserveMicros !== null) {
      remainingMicros -= item.reserveMicros;
    }
    remainingMs -= item.predictedMs;
  }

  return { accepted, gaps, remainingMicros, remainingMs };
}

export type ShadowComparisonSnapshot = Readonly<{
  initialRemainingMs: number;
  priorUsedMicros: bigint;
  restoredIds: readonly string[];
  pendingIds: readonly string[];
  legacyAdmittedIds: readonly string[];
  schedulerAdmittedIds: readonly string[];
  deferredByReason: Partial<Record<SkipReason, number>>;
}>;

export type ShadowComparisonReport = Readonly<{
  projected: ShadowComparisonSnapshot;
  observed: Readonly<{
    attemptedIds: readonly string[];
    completedIds: readonly string[];
    unexecutedSchedulerAdmittedIds: readonly string[];
    elapsedMs: number;
    spentMicros: bigint;
  }>;
}>;

/**
 * Snapshots both legacy and scheduler admission decisions on the exact same
 * pre-dispatch state (pending items, restored checkpoints, prior spend, and clock).
 */
export function buildInitialShadowComparison(options: {
  plan: BundlePlan;
  restoredPlanIndexes: readonly number[];
  priorUsedMicros: bigint;
  remainingMs: number;
  scheduler: SchedulerConfig;
  legacyMaxBundles?: number;
}): ShadowComparisonSnapshot {
  const restoredSet = new Set(options.restoredPlanIndexes);
  const restoredIds = options.plan.candidates
    .filter((c) => restoredSet.has(c.planIndex))
    .map((c) => String(c.planIndex));
  const pendingCandidates = options.plan.candidates.filter((c) => !restoredSet.has(c.planIndex));
  const pendingIds = pendingCandidates.map((c) => String(c.planIndex));
  const remainingSlots = Math.max(0, options.scheduler.maxBundles - restoredSet.size);
  const legacyMax = Math.min(options.legacyMaxBundles ?? 4, remainingSlots);
  const legacyAdmittedIds = pendingIds.slice(0, legacyMax);

  const capMicros =
    options.scheduler.maxRunMicros !== null ? BigInt(options.scheduler.maxRunMicros) : null;
  const finalReserveMicros = BigInt(options.scheduler.finalReserveMicros);
  const spendableMicros =
    capMicros !== null
      ? capMicros > options.priorUsedMicros + finalReserveMicros
        ? capMicros - options.priorUsedMicros - finalReserveMicros
        : 0n
      : null;
  const workTimeMs = Math.max(0, options.remainingMs - options.scheduler.finalReserveMs);

  const ranked = rankPendingCandidates(pendingCandidates);
  const decision = selectCandidates(
    ranked.map((candidate) => ({
      id: String(candidate.planIndex),
      reserveMicros: candidate.reserveMicros,
      predictedMs: candidate.predictedMs,
      priority: candidate.priority,
    })),
    {
      spendableMicros,
      workTimeMs,
      maxBundles: remainingSlots,
    },
  );
  const deferredByReason: Partial<Record<SkipReason, number>> = {};
  for (const gap of decision.gaps) {
    deferredByReason[gap.reason] = (deferredByReason[gap.reason] ?? 0) + 1;
  }

  return {
    initialRemainingMs: Math.max(0, Math.round(options.remainingMs)),
    priorUsedMicros: options.priorUsedMicros,
    restoredIds,
    pendingIds,
    legacyAdmittedIds,
    schedulerAdmittedIds: decision.accepted,
    deferredByReason,
  };
}

/**
 * Pairs projected admission against observed execution without crediting
 * unexecuted scheduler-projected bundles as completed.
 */
export function finalizeShadowComparison(
  snapshot: ShadowComparisonSnapshot,
  observed: {
    attemptedIds: readonly string[];
    completedIds: readonly string[];
    elapsedMs: number;
    spentMicros: bigint;
  },
): ShadowComparisonReport {
  const completedSet = new Set(observed.completedIds);
  const unexecutedSchedulerAdmittedIds = snapshot.schedulerAdmittedIds.filter(
    (id) => !completedSet.has(id),
  );
  return {
    projected: snapshot,
    observed: {
      attemptedIds: [...observed.attemptedIds],
      completedIds: [...observed.completedIds],
      unexecutedSchedulerAdmittedIds,
      elapsedMs: Math.max(0, Math.round(observed.elapsedMs)),
      spentMicros: observed.spentMicros,
    },
  };
}

/** Counts distinct eligible changed RIGHT lines covered by completed receipts. */
export function computePlanCoverage(
  plan: BundlePlan,
  receipts: readonly EvidenceReceipt[],
): { eligibleChangedLines: number; coveredChangedLines: number; coverageRatio: number | null } {
  const eligible = new Set<string>();
  for (const candidate of plan.candidates) {
    for (const file of candidate.files) {
      const normalized = normalizeEvidencePath(file.path);
      for (const line of file.changedLines) {
        if (Number.isSafeInteger(line) && line >= 1) {
          eligible.add(`${normalized}:${line}`);
        }
      }
    }
  }
  if (eligible.size === 0) {
    return { eligibleChangedLines: 0, coveredChangedLines: 0, coverageRatio: null };
  }

  const covered = new Set<string>();
  for (const receipt of receipts) {
    if (!receipt.completed) continue;
    for (const span of receipt.spans) {
      const normalized = normalizeEvidencePath(span.path);
      for (let line = span.start; line <= span.end; line++) {
        const key = `${normalized}:${line}`;
        if (eligible.has(key)) covered.add(key);
      }
    }
  }

  return {
    eligibleChangedLines: eligible.size,
    coveredChangedLines: covered.size,
    coverageRatio: Math.round((covered.size / eligible.size) * 10_000) / 10_000,
  };
}

export type CoverageReport = Readonly<{
  eligibleChangedLines: number;
  coveredChangedLines: number;
  coverageRatio: number | null;
  displayRatio: string;
  deletionOnlyFiles: readonly string[];
  unreviewedDeletionOnlyFiles: readonly string[];
  skippedFilesByReason: Readonly<Record<string, number>>;
  checkedContracts: number;
  verificationFinished: boolean;
}>;

/**
 * Full coverage report separating empty right-side denominators (`N/A`),
 * deletion-only files, skipped-file reasons, and verification status.
 */
export function computeCoverageReport(
  plan: BundlePlan,
  receipts: readonly EvidenceReceipt[],
  options: {
    skippedFiles?: readonly SkippedFile[];
    checkedContracts?: number;
    verificationFinished?: boolean;
  } = {},
): CoverageReport {
  const base = computePlanCoverage(plan, receipts);
  const completedPaths = new Set<string>();
  for (const receipt of receipts) {
    if (!receipt.completed) continue;
    for (const span of receipt.spans) {
      completedPaths.add(normalizeEvidencePath(span.path));
    }
  }
  const deletionOnlyFiles: string[] = [];
  const seen = new Set<string>();
  for (const candidate of plan.candidates) {
    for (const file of candidate.files) {
      const normalized = normalizeEvidencePath(file.path);
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      const isDeletionOnly =
        file.changedLines.length === 0 &&
        ((file.deletions ?? 0) > 0 ||
          file.status === "removed" ||
          /(?:^|\n)-(?!-)/.test(file.patch));
      if (isDeletionOnly) deletionOnlyFiles.push(normalized);
    }
  }
  const unreviewedDeletionOnlyFiles = deletionOnlyFiles.filter((p) => !completedPaths.has(p));
  const skippedFilesByReason: Record<string, number> = {};
  for (const skipped of options.skippedFiles ?? []) {
    skippedFilesByReason[skipped.reason] = (skippedFilesByReason[skipped.reason] ?? 0) + 1;
  }
  return {
    eligibleChangedLines: base.eligibleChangedLines,
    coveredChangedLines: base.coveredChangedLines,
    coverageRatio: base.coverageRatio,
    displayRatio: base.coverageRatio === null ? "N/A" : `${Math.round(base.coverageRatio * 100)}%`,
    deletionOnlyFiles,
    unreviewedDeletionOnlyFiles,
    skippedFilesByReason,
    checkedContracts: options.checkedContracts ?? 0,
    verificationFinished: options.verificationFinished ?? false,
  };
}

/** Fair FIFO async semaphore bounding concurrent provider calls. */
export class ProviderSemaphore {
  private readonly maxActive: number;
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(maxActive: number) {
    this.maxActive = Math.max(1, Math.trunc(maxActive));
  }

  get inFlight(): number {
    return this.active;
  }

  acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) {
      return Promise.reject(new DOMException("Aborted while waiting for provider slot", "AbortError"));
    }
    if (this.active < this.maxActive) {
      this.active++;
      return Promise.resolve(this.createRelease());
    }
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        const idx = this.queue.indexOf(grant);
        if (idx !== -1) this.queue.splice(idx, 1);
        reject(new DOMException("Aborted while waiting for provider slot", "AbortError"));
      };
      const grant = () => {
        signal?.removeEventListener("abort", onAbort);
        this.active++;
        resolve(this.createRelease());
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.queue.push(grant);
    });
  }

  private createRelease(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active--;
      const next = this.queue.shift();
      if (next) next();
    };
  }
}
