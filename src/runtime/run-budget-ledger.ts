import type { ModelCostRates } from "./pricing.ts";
import { computeCostMicros, type UsagePhase, type UsageStatus } from "./usage-observer.ts";

export type BudgetAdmissionDecision =
  | { allowed: true; reservedMicros: bigint }
  | {
      allowed: false;
      reason: "duplicate_attempt" | "optional_limit" | "unknown_cost_bound" | "budget" | "time";
      existingStatus?: UsageStatus;
    };

type LedgerEntry = {
  phase: UsagePhase;
  optional: boolean;
  status: UsageStatus;
  reservedMicros: bigint;
  actualMicros: bigint | null;
};

/**
 * Computes a conservative integer-microdollar upper bound for one planned call.
 * Returns `null` when model pricing rates are missing or zero so strict caps fail closed.
 */
export function computeConservativeAttemptBoundMicros(options: {
  maxInputBytes: number;
  maxOutputTokens: number;
  rates?: Partial<ModelCostRates>;
}): bigint | null {
  const safeBytes = Number.isFinite(options.maxInputBytes) && options.maxInputBytes > 0
    ? options.maxInputBytes
    : 0;
  const inputTokens = Math.ceil(safeBytes / 3.5) + 512;
  const outputTokens = Math.max(0, Math.trunc(options.maxOutputTokens));
  const micros = computeCostMicros(
    {
      total: inputTokens,
      ordinary: inputTokens,
      read: 0,
      write: 0,
      output: outputTokens,
    },
    options.rates,
  );
  if (micros === null) return null;
  const value = BigInt(micros);
  return value > 0n ? value : null;
}

/**
 * Single in-run spend and optional-call authority shared across primary bundles,
 * semantic compaction summaries, joint cross-file reviews, and final verification.
 * Uses the durable journal's prior spend as authority so checkpoint replays never double-count.
 */
export class RunBudgetLedger {
  private readonly capMicros: bigint | null;
  private readonly finalReserveMicros: bigint;
  private readonly finalReserveMs: number;
  private readonly maxOptionalCalls: number;
  private readonly priorKnownMicros: bigint;
  private readonly priorUncertainHoldMicros: bigint;
  private readonly priorOptionalCallsUsed: number;
  private readonly priorAttemptIds: Set<string>;
  private readonly accountingComplete: boolean;
  private readonly entries = new Map<string, LedgerEntry>();

  constructor(options: {
    capMicros: bigint | null;
    finalReserveMicros: bigint;
    finalReserveMs: number;
    maxOptionalCalls: number;
    priorKnownMicros?: bigint;
    priorUncertainHoldMicros?: bigint;
    priorOptionalCallsUsed?: number;
    priorAttemptIds?: readonly string[];
    accountingComplete?: boolean;
  }) {
    this.capMicros = options.capMicros;
    this.finalReserveMicros = options.finalReserveMicros;
    this.finalReserveMs = Math.max(0, Math.trunc(options.finalReserveMs));
    this.maxOptionalCalls = Math.max(0, Math.trunc(options.maxOptionalCalls));
    this.priorKnownMicros = options.priorKnownMicros ?? 0n;
    this.priorUncertainHoldMicros = options.priorUncertainHoldMicros ?? 0n;
    this.priorOptionalCallsUsed = Math.max(0, Math.trunc(options.priorOptionalCallsUsed ?? 0));
    this.priorAttemptIds = new Set(options.priorAttemptIds ?? []);
    this.accountingComplete = options.accountingComplete ?? true;
  }

  /** Total unique settled spend plus active/uncertain holds across prior and current attempts. */
  usedAndHeldMicros(): bigint {
    let total = this.priorKnownMicros + this.priorUncertainHoldMicros;
    for (const entry of this.entries.values()) {
      if (entry.status === "known") {
        total += entry.actualMicros ?? entry.reservedMicros;
      } else if (entry.status === "reserved" || entry.status === "sent" || entry.status === "uncertain") {
        total += entry.reservedMicros;
      }
    }
    return total;
  }

  optionalCallsUsed(): number {
    let count = this.priorOptionalCallsUsed;
    for (const entry of this.entries.values()) {
      if (entry.optional && entry.status !== "released") count++;
    }
    return count;
  }

  isAccountingComplete(): boolean {
    return this.accountingComplete;
  }

  /** Atomically validates optional slot, cost cap, reserve, and deadline before dispatch. */
  admitAttempt(req: {
    attemptId: string;
    phase: UsagePhase;
    optional: boolean;
    nextBoundMicros: bigint | null;
    remainingMs: number;
    estimatedMs: number;
  }): BudgetAdmissionDecision {
    if (this.priorAttemptIds.has(req.attemptId)) {
      return { allowed: false, reason: "duplicate_attempt" };
    }
    const existing = this.entries.get(req.attemptId);
    if (existing) {
      return {
        allowed: false,
        reason: "duplicate_attempt",
        existingStatus: existing.status,
      };
    }
    if (req.optional && this.optionalCallsUsed() >= this.maxOptionalCalls) {
      return { allowed: false, reason: "optional_limit" };
    }
    const protectedReserve = req.phase === "verify" ? 0n : this.finalReserveMicros;
    if (this.capMicros !== null) {
      if (req.nextBoundMicros === null) {
        return { allowed: false, reason: "unknown_cost_bound" };
      }
      if (this.usedAndHeldMicros() + req.nextBoundMicros + protectedReserve > this.capMicros) {
        return { allowed: false, reason: "budget" };
      }
    }
    const protectedMs = req.phase === "verify" ? 0 : this.finalReserveMs;
    if (req.remainingMs < req.estimatedMs + protectedMs) {
      return { allowed: false, reason: "time" };
    }
    const reservedMicros = req.nextBoundMicros ?? 0n;
    this.entries.set(req.attemptId, {
      phase: req.phase,
      optional: req.optional,
      status: "sent",
      reservedMicros,
      actualMicros: null,
    });
    return { allowed: true, reservedMicros };
  }

  /**
   * Records settlement for an admitted or externally executed attempt.
   * `known` and `released` are terminal; `uncertain` keeps its hold and may reconcile once to `known`.
   */
  recordSettledAttempt(
    attemptId: string,
    update: {
      phase: UsagePhase;
      optional?: boolean;
      status: "known" | "uncertain" | "released";
      actualMicros: bigint | null;
      reservedMicros?: bigint;
    },
  ): void {
    if (this.priorAttemptIds.has(attemptId)) return;
    const existing = this.entries.get(attemptId);
    if (existing) {
      if (existing.status === "known" || existing.status === "released") return;
      if (existing.status === "uncertain" && update.status !== "known") return;
      existing.status = update.status;
      if (update.status === "known") {
        existing.actualMicros = update.actualMicros ?? existing.reservedMicros;
      }
      return;
    }
    const reservedMicros = update.reservedMicros ?? update.actualMicros ?? 0n;
    this.entries.set(attemptId, {
      phase: update.phase,
      optional: Boolean(update.optional),
      status: update.status,
      reservedMicros,
      actualMicros: update.status === "known" ? (update.actualMicros ?? reservedMicros) : null,
    });
  }
}
