import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import type { Api, AssistantMessage, Context, Model, SimpleStreamOptions } from "@earendil-works/pi-ai";
import type { Snapshot } from "../execution/contracts.ts";
import { measureContextBytes } from "./context-budget.ts";
import type { ModelCostRates } from "./pricing.ts";
import { emitTrace } from "./trace.ts";

export type UsagePhase = "review" | "repair" | "verify" | "compact" | "join" | "utility";
export type UsageStatus = "reserved" | "sent" | "known" | "uncertain" | "released";
export type UsageContractKind = "disjoint" | "inclusive" | "unknown";
export type UsageCalibrationMode = "observe" | "enforce";

export type UsageBuckets = Readonly<{
  total: number;
  ordinary: number;
  read: number;
  write: number;
  output: number;
}>;

export type UsageEvent = Readonly<{
  runId: string;
  callId: string;
  logicalStepId: string;
  routeKey: string;
  phase: UsagePhase;
  requestBytes: number;
  predictedInput: number;
  outputLimit: number;
  measuredInput: number | null;
  ordinary: number | null;
  read: number | null;
  write: number | null;
  generated: number | null;
  costMicros: string | null;
  status: UsageStatus;
  pricingVersion?: string;
}>;

export type CallUsageContext = Readonly<{
  runId: string;
  callId?: string;
  logicalStepId: string;
  phase: UsagePhase;
  reservationId?: string;
  toolSchemaHash?: string;
  allowCalibration?: boolean;
  trace?: Snapshot["trace"];
}>;

export type UsageJournalSink = {
  onBeforeSend?: (event: UsageEvent, reservedMicros: string) => Promise<void> | void;
  onSettled?: (event: UsageEvent) => Promise<void> | void;
};

type ObserverCompletion = (
  model: Model<Api>,
  context: Context,
  options: SimpleStreamOptions,
) => Promise<AssistantMessage>;

const OBSERVED_COMPLETION = Symbol("strivon.observedCompletion");
const DEFAULT_FALLBACK_RESERVE_MICROS = "50000"; // $0.05 conservative fallback hold
const MAX_CALIBRATION_HISTORY = 256;
const MIN_CALIBRATION_SAMPLES = 32;
const MIN_CALIBRATION_REQUEST_BYTES = 1_024;
const QUARANTINE_RECOVERY_SAMPLES = 4;
const COLD_GAIN = 1.2;
const QUARANTINED_GAIN = 1.35;
const WARM_SAFETY_FACTOR = 1.05;
const TOKEN_MARGIN = 256;

const CONTEXT_OVERFLOW_RE =
  /context[_ ]?length[_ ]?exceeded|maximum context length|prompt is too long|input is too long|exceeds the maximum number of tokens|too many tokens|max_tokens_exceeded|context window.*exceed|request too large/i;

const usageContextStorage = new AsyncLocalStorage<CallUsageContext>();

/** Runs `fn` with request-scoped usage attribution inherited across async boundaries. */
export function withCallUsageContext<T>(ctx: CallUsageContext, fn: () => T): T {
  return usageContextStorage.run(ctx, fn);
}

/** Reads the active request-scoped usage context, if any. */
export function getCallUsageContext(): CallUsageContext | undefined {
  return usageContextStorage.getStore();
}

function isNonNegativeSafeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Normalizes token buckets from either inclusive (`input` includes `read` and `write`)
 * or disjoint (`input` excludes `read` and `write`) usage contracts.
 */
export function normalizeUsageBuckets(
  kind: UsageContractKind,
  input: unknown,
  read: unknown,
  write: unknown,
  output: unknown,
): UsageBuckets | null {
  if (kind !== "inclusive" && kind !== "disjoint") return null;
  if (
    !isNonNegativeSafeInt(input) ||
    !isNonNegativeSafeInt(read) ||
    !isNonNegativeSafeInt(write) ||
    !isNonNegativeSafeInt(output)
  ) {
    return null;
  }
  const ordinary = kind === "inclusive" ? input - read - write : input;
  const total = ordinary + read + write;
  if (ordinary < 0 || !Number.isSafeInteger(total)) return null;
  return { total, ordinary, read, write, output };
}

/**
 * Maps pinned `@earendil-works/pi-ai` 1.4.0 API adapters to their verified usage contract.
 * All four supported adapters emit disjoint buckets where `output` already includes reasoning.
 */
export function resolvePiAdapterContract(api: string | undefined): UsageContractKind {
  switch (api) {
    case "openai-completions":
    case "openai-responses":
    case "anthropic-messages":
    case "google-generative-ai":
      return "disjoint";
    default:
      return "unknown";
  }
}

/** Normalizes a Pi `AssistantMessage` usage object using its verified adapter contract. */
export function normalizePiAssistantUsage(
  result: Pick<AssistantMessage, "usage" | "api" | "stopReason">,
  modelApi?: string,
): UsageBuckets | null {
  const contract = resolvePiAdapterContract(result.api ?? modelApi);
  if (contract === "unknown") return null;
  const u = result.usage;
  if (!u || typeof u !== "object") return null;
  const buckets = normalizeUsageBuckets(contract, u.input, u.cacheRead, u.cacheWrite, u.output);
  if (!buckets) return null;
  // Treat all-zero usage on non-terminal/error responses as missing data.
  if (
    buckets.total === 0 &&
    buckets.output === 0 &&
    result.stopReason !== "stop" &&
    result.stopReason !== "toolUse"
  ) {
    return null;
  }
  return buckets;
}

function rateToMilliMicros(ratePerMillionUsd: number): bigint | null {
  if (typeof ratePerMillionUsd !== "number" || !Number.isFinite(ratePerMillionUsd) || ratePerMillionUsd < 0) {
    return null;
  }
  // 1 token at $1 / 1M tokens equals exactly 1 microdollar (1000 milli-microdollars).
  const scaled = Math.round(ratePerMillionUsd * 1_000);
  if (!Number.isSafeInteger(scaled) || scaled < 0) return null;
  return BigInt(scaled);
}

/**
 * Computes exact integer microdollars as a decimal string. Prefers a positive
 * provider-reported USD snapshot; otherwise multiplies disjoint buckets by
 * per-million rates using scaled BigInt arithmetic and rounds half-up.
 */
export function computeCostMicros(
  buckets: UsageBuckets | null,
  rates: Partial<ModelCostRates> | undefined,
  reportedTotalUsd?: number | null,
): string | null {
  if (
    typeof reportedTotalUsd === "number" &&
    Number.isFinite(reportedTotalUsd) &&
    reportedTotalUsd > 0
  ) {
    const micros = Math.round(reportedTotalUsd * 1_000_000);
    if (Number.isSafeInteger(micros) && micros > 0) return String(micros);
  }
  if (!buckets || !rates) return null;
  const inputRate = rateToMilliMicros(rates.input ?? 0);
  const readRate = rateToMilliMicros(rates.cacheRead ?? 0);
  const writeRate = rateToMilliMicros(rates.cacheWrite ?? 0);
  const outputRate = rateToMilliMicros(rates.output ?? 0);
  if (inputRate === null || readRate === null || writeRate === null || outputRate === null) {
    return null;
  }
  if (inputRate === 0n && readRate === 0n && writeRate === 0n && outputRate === 0n) {
    return null;
  }
  const milliMicros =
    BigInt(buckets.ordinary) * inputRate +
    BigInt(buckets.read) * readRate +
    BigInt(buckets.write) * writeRate +
    BigInt(buckets.output) * outputRate;
  const roundedMicros = (milliMicros + 500n) / 1_000n;
  return roundedMicros.toString();
}

export function microsToUsd(micros: string | bigint | null | undefined): number | null {
  if (micros === null || micros === undefined) return null;
  let value: bigint;
  try {
    value = typeof micros === "bigint" ? micros : BigInt(micros);
  } catch {
    return null;
  }
  if (value < 0n) return null;
  return Number(value) / 1_000_000;
}

export function usdToMicros(usd: number | null | undefined): string | null {
  if (typeof usd !== "number" || !Number.isFinite(usd) || usd < 0) return null;
  const micros = Math.round(usd * 1_000_000);
  if (!Number.isSafeInteger(micros) || micros < 0) return null;
  return String(micros);
}

/** Sums known non-null microdollar strings; returns `"0"` when none are known. */
export function sumKnownMicros(values: readonly (string | null | undefined)[]): string {
  let total = 0n;
  for (const raw of values) {
    if (raw === null || raw === undefined) continue;
    try {
      const value = BigInt(raw);
      if (value >= 0n) total += value;
    } catch {
      // Ignore malformed strings when summing known amounts.
    }
  }
  return total.toString();
}

/** Sums microdollar strings strictly; returns `null` if empty or any entry is unknown. */
export function sumStrictMicros(values: readonly (string | null | undefined)[]): string | null {
  if (values.length === 0) return null;
  let total = 0n;
  for (const raw of values) {
    if (raw === null || raw === undefined) return null;
    let value: bigint;
    try {
      value = BigInt(raw);
    } catch {
      return null;
    }
    if (value < 0n) return null;
    total += value;
  }
  return total.toString();
}

function safeEndpointId(baseUrl: string | undefined): string {
  if (!baseUrl) return "default";
  try {
    const parsed = new URL(baseUrl);
    return createHash("sha256").update(parsed.host.toLowerCase(), "utf8").digest("hex").slice(0, 12);
  } catch {
    return "custom";
  }
}

/**
 * Builds an opaque, secret-free route key scoped to provider, model revision,
 * API adapter, endpoint host hash, tool schema hash, and request shape.
 */
export function buildRouteKey(input: {
  provider: string;
  modelId: string;
  resolvedModel?: string;
  api?: string;
  baseUrl?: string;
  toolSchemaHash?: string;
  requestShape?: string;
}): string {
  const provider = (input.provider || "unknown").trim().toLowerCase().slice(0, 32);
  const model = (input.resolvedModel || input.modelId || "unknown").trim().toLowerCase().slice(0, 48);
  const api = (input.api || "unknown").trim().toLowerCase().slice(0, 32);
  const digest = createHash("sha256")
    .update(
      JSON.stringify({
        provider,
        model,
        api,
        endpoint: safeEndpointId(input.baseUrl),
        tools: input.toolSchemaHash ?? "none",
        shape: input.requestShape ?? "default",
      }),
      "utf8",
    )
    .digest("hex")
    .slice(0, 16);
  return `${provider}/${model}/${api}:${digest}`;
}

/**
 * Predicts input tokens from serialized UTF-8 byte count and rolling historical
 * `actualInput / ceil(bytes / 3.5)` ratios.
 */
export function predictInputTokens(
  requestBytes: number,
  history: readonly number[],
  options?: { quarantined?: boolean },
): { predicted: number; calibrated: boolean; multiplier: number } {
  const safeBytes = Number.isFinite(requestBytes) && requestBytes > 0 ? requestBytes : 0;
  const base = Math.ceil(safeBytes / 3.5);
  if (options?.quarantined) {
    return {
      predicted: Math.ceil(base * QUARANTINED_GAIN) + TOKEN_MARGIN,
      calibrated: false,
      multiplier: QUARANTINED_GAIN,
    };
  }
  const window = history.slice(-MAX_CALIBRATION_HISTORY).sort((a, b) => a - b);
  if (window.length < MIN_CALIBRATION_SAMPLES) {
    return {
      predicted: Math.ceil(base * COLD_GAIN) + TOKEN_MARGIN,
      calibrated: false,
      multiplier: COLD_GAIN,
    };
  }
  const p95Index = Math.ceil(0.95 * window.length) - 1;
  const p95 = window[Math.max(0, Math.min(window.length - 1, p95Index))]!;
  const gain = Math.max(1, WARM_SAFETY_FACTOR * p95);
  return {
    predicted: Math.ceil(base * gain) + TOKEN_MARGIN,
    calibrated: true,
    multiplier: gain,
  };
}

/** Returns `(predicted - measured) / measured`; negative values indicate underestimation. */
export function signedPredictionError(predicted: number, measured: number): number | null {
  if (!Number.isFinite(predicted) || !Number.isFinite(measured) || measured <= 0) return null;
  return (predicted - measured) / measured;
}

type RouteCalibrationState = {
  ratios: number[];
  quarantined: boolean;
  recoveryCount: number;
};

/** In-memory per-route token estimator calibration with overflow quarantine. */
export class UsageCalibrator {
  private readonly routes = new Map<string, RouteCalibrationState>();

  private state(routeKey: string): RouteCalibrationState {
    let entry = this.routes.get(routeKey);
    if (!entry) {
      entry = { ratios: [], quarantined: false, recoveryCount: 0 };
      this.routes.set(routeKey, entry);
    }
    return entry;
  }

  predict(
    routeKey: string,
    requestBytes: number,
  ): { predicted: number; calibrated: boolean; multiplier: number; sampleCount: number; quarantined: boolean } {
    const entry = this.routes.get(routeKey);
    const ratios = entry?.ratios ?? [];
    const quarantined = entry?.quarantined ?? false;
    const res = predictInputTokens(requestBytes, ratios, { quarantined });
    return { ...res, sampleCount: ratios.length, quarantined };
  }

  recordSample(routeKey: string, requestBytes: number, measuredInput: number): boolean {
    if (
      !Number.isFinite(requestBytes) ||
      requestBytes < MIN_CALIBRATION_REQUEST_BYTES ||
      !isNonNegativeSafeInt(measuredInput) ||
      measuredInput <= 0
    ) {
      return false;
    }
    const base = Math.ceil(requestBytes / 3.5);
    if (base <= 0) return false;
    const ratio = measuredInput / base;
    if (!Number.isFinite(ratio) || ratio <= 0 || ratio > 20) return false;

    const entry = this.state(routeKey);
    entry.ratios.push(ratio);
    if (entry.ratios.length > MAX_CALIBRATION_HISTORY) {
      entry.ratios.splice(0, entry.ratios.length - MAX_CALIBRATION_HISTORY);
    }
    if (entry.quarantined) {
      entry.recoveryCount++;
      if (entry.recoveryCount >= QUARANTINE_RECOVERY_SAMPLES) {
        entry.quarantined = false;
        entry.recoveryCount = 0;
      }
    }
    return true;
  }

  quarantineRoute(routeKey: string): void {
    const entry = this.state(routeKey);
    entry.ratios = [];
    entry.quarantined = true;
    entry.recoveryCount = 0;
  }

  isQuarantined(routeKey: string): boolean {
    return this.routes.get(routeKey)?.quarantined ?? false;
  }

  sampleCount(routeKey: string): number {
    return this.routes.get(routeKey)?.ratios.length ?? 0;
  }
}

/**
 * Checks whether the predicted input tokens plus output reserve fit inside `contextWindow`.
 * Counts tools and system instructions once via the serialized `requestBytes`.
 */
export function checkCalibratedInputFit(options: {
  requestBytes: number;
  outputLimit: number;
  contextWindow: number;
  calibrator: UsageCalibrator;
  routeKey: string;
}): {
  ok: boolean;
  predictedInput: number;
  calibrated: boolean;
  maxInputTokens: number;
  suggestedMaxBytes: number;
} {
  const maxInputTokens = Math.max(0, options.contextWindow - options.outputLimit);
  const prediction = options.calibrator.predict(options.routeKey, options.requestBytes);
  const ok = prediction.predicted <= maxInputTokens;
  const usableTokens = Math.max(0, maxInputTokens - TOKEN_MARGIN);
  const suggestedMaxBytes = Math.max(1_024, Math.floor((usableTokens / prediction.multiplier) * 3.5));
  return {
    ok,
    predictedInput: prediction.predicted,
    calibrated: prediction.calibrated,
    maxInputTokens,
    suggestedMaxBytes,
  };
}

function estimateReservedMicros(
  predictedInput: number,
  outputLimit: number,
  rates: Partial<ModelCostRates> | undefined,
): string {
  const estimated = computeCostMicros(
    {
      total: predictedInput,
      ordinary: predictedInput,
      read: 0,
      write: 0,
      output: outputLimit,
    },
    rates,
  );
  if (estimated && BigInt(estimated) > 0n) return estimated;
  return DEFAULT_FALLBACK_RESERVE_MICROS;
}

function computeToolSchemaHash(tools: readonly unknown[] | undefined): string {
  if (!tools || tools.length === 0) return "none";
  return createHash("sha256").update(JSON.stringify(tools), "utf8").digest("hex").slice(0, 12);
}

function emitUsageTrace(
  trace: Snapshot["trace"],
  event: UsageEvent,
  options: { calibrated: boolean; quarantined: boolean; signedErrorBps: number | null },
): void {
  emitTrace(trace, "usage_observed", {
    callId: event.callId,
    phase: event.phase,
    status: event.status,
    requestBytes: event.requestBytes,
    predictedInput: event.predictedInput,
    measuredInput: event.measuredInput,
    outputLimit: event.outputLimit,
    ordinary: event.ordinary,
    read: event.read,
    write: event.write,
    generated: event.generated,
    costMicros: event.costMicros,
    calibrated: options.calibrated,
    quarantined: options.quarantined,
    signedErrorBps: options.signedErrorBps,
  });
}

function isOverflowMessage(raw: unknown): boolean {
  const text = raw instanceof Error ? raw.message : typeof raw === "string" ? raw : "";
  return CONTEXT_OVERFLOW_RE.test(text);
}

/**
 * Decorates a completion function once to observe request bytes, calibrated token
 * predictions, normalized adapter usage, integer microdollars, and durable journal hooks.
 */
export function observeCompletion(
  complete: ObserverCompletion,
  options: {
    calibrator?: UsageCalibrator;
    pricingVersion?: string;
    onEvent?: (event: UsageEvent) => void;
    journal?: UsageJournalSink;
    defaultRunId?: string;
    defaultPhase?: UsagePhase;
  } = {},
): ObserverCompletion {
  if ((complete as unknown as Record<symbol, boolean>)[OBSERVED_COMPLETION]) {
    return complete;
  }
  const calibrator = options.calibrator ?? new UsageCalibrator();
  const pricingVersion = options.pricingVersion ?? "v1";

  const wrapped: ObserverCompletion = async (model, context, streamOptions) => {
    const ctx = getCallUsageContext();
    const runId = ctx?.runId ?? options.defaultRunId ?? "";
    const callId = ctx?.callId ?? randomUUID();
    const logicalStepId = ctx?.logicalStepId ?? options.defaultPhase ?? "review";
    const phase = ctx?.phase ?? options.defaultPhase ?? "review";
    const outputLimit = Math.max(0, Math.floor(streamOptions.maxTokens ?? model.maxTokens ?? 0));
    const requestBytes = measureContextBytes({
      systemPrompt: context.systemPrompt ?? "",
      messages: context.messages,
      ...(context.tools && context.tools.length > 0 ? { tools: context.tools } : {}),
    });
    const toolSchemaHash = ctx?.toolSchemaHash ?? computeToolSchemaHash(context.tools);
    const routeKey = buildRouteKey({
      provider: model.provider,
      modelId: model.id,
      api: model.api,
      baseUrl: model.baseUrl,
      toolSchemaHash,
    });
    const prediction = calibrator.predict(routeKey, requestBytes);
    const reservedMicros = estimateReservedMicros(prediction.predicted, outputLimit, model.cost);

    const baseEvent: UsageEvent = {
      runId,
      callId,
      logicalStepId,
      routeKey,
      phase,
      requestBytes,
      predictedInput: prediction.predicted,
      outputLimit,
      measuredInput: null,
      ordinary: null,
      read: null,
      write: null,
      generated: null,
      costMicros: null,
      status: "sent",
      pricingVersion,
    };

    if (streamOptions.signal?.aborted) {
      const released: UsageEvent = { ...baseEvent, status: "released" };
      options.onEvent?.(released);
      await Promise.resolve(options.journal?.onSettled?.(released)).catch(() => {});
      emitUsageTrace(ctx?.trace, released, {
        calibrated: prediction.calibrated,
        quarantined: prediction.quarantined,
        signedErrorBps: null,
      });
      throw new DOMException("Request aborted before dispatch", "AbortError");
    }

    await Promise.resolve(options.journal?.onBeforeSend?.(baseEvent, reservedMicros)).catch(() => {});

    let result: AssistantMessage;
    try {
      result = await complete(model, context, streamOptions);
    } catch (error) {
      if (isOverflowMessage(error)) {
        calibrator.quarantineRoute(routeKey);
      }
      const failed: UsageEvent = { ...baseEvent, status: "uncertain" };
      options.onEvent?.(failed);
      await Promise.resolve(options.journal?.onSettled?.(failed)).catch(() => {});
      emitUsageTrace(ctx?.trace, failed, {
        calibrated: prediction.calibrated,
        quarantined: calibrator.isQuarantined(routeKey),
        signedErrorBps: null,
      });
      throw error;
    }

    const resolvedModel = result.responseModel ?? result.model ?? model.id;
    const resolvedRouteKey =
      resolvedModel && resolvedModel !== model.id
        ? buildRouteKey({
            provider: model.provider,
            modelId: model.id,
            resolvedModel,
            api: result.api ?? model.api,
            baseUrl: model.baseUrl,
            toolSchemaHash,
          })
        : routeKey;

    if (result.stopReason === "error") {
      if (isOverflowMessage(result.errorMessage ?? "")) {
        calibrator.quarantineRoute(routeKey);
        if (resolvedRouteKey !== routeKey) calibrator.quarantineRoute(resolvedRouteKey);
      }
      const failed: UsageEvent = { ...baseEvent, routeKey: resolvedRouteKey, status: "uncertain" };
      options.onEvent?.(failed);
      await Promise.resolve(options.journal?.onSettled?.(failed)).catch(() => {});
      emitUsageTrace(ctx?.trace, failed, {
        calibrated: prediction.calibrated,
        quarantined: calibrator.isQuarantined(resolvedRouteKey),
        signedErrorBps: null,
      });
      return result;
    }

    const buckets = normalizePiAssistantUsage(result, model.api);
    const reportedTotal = (result.usage as { cost?: { total?: unknown } } | undefined)?.cost?.total;
    const reportedTotalUsd =
      typeof reportedTotal === "number" && Number.isFinite(reportedTotal) && reportedTotal > 0
        ? reportedTotal
        : null;
    const costMicros = computeCostMicros(buckets, model.cost, reportedTotalUsd);
    const status: UsageStatus = costMicros !== null ? "known" : "uncertain";

    const usable = result.stopReason === "stop" || result.stopReason === "toolUse";
    if (usable && buckets && buckets.total > 0 && ctx?.allowCalibration !== false) {
      calibrator.recordSample(resolvedRouteKey, requestBytes, buckets.total);
    }

    const errRatio = buckets ? signedPredictionError(prediction.predicted, buckets.total) : null;
    const signedErrorBps = errRatio === null ? null : Math.round(errRatio * 10_000);

    const settled: UsageEvent = {
      ...baseEvent,
      routeKey: resolvedRouteKey,
      measuredInput: buckets ? buckets.total : null,
      ordinary: buckets ? buckets.ordinary : null,
      read: buckets ? buckets.read : null,
      write: buckets ? buckets.write : null,
      generated: buckets ? buckets.output : null,
      costMicros,
      status,
    };
    options.onEvent?.(settled);
    await Promise.resolve(options.journal?.onSettled?.(settled)).catch(() => {});
    emitUsageTrace(ctx?.trace, settled, {
      calibrated: prediction.calibrated,
      quarantined: calibrator.isQuarantined(resolvedRouteKey),
      signedErrorBps,
    });
    return result;
  };

  Object.defineProperty(wrapped, OBSERVED_COMPLETION, { value: true, enumerable: false });
  return wrapped;
}
