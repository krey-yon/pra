import type { ToolCall, ToolResultMessage } from "@earendil-works/pi-ai";
import type { RepoToolGateway, Snapshot } from "../../execution/contracts.ts";
import type { ToolOutcomeSidecar } from "../evidence-receipts.ts";
import { emitTrace } from "../trace.ts";
import { DEADLINE_EXCEEDED, raceDeadline, type RunBudget } from "./budget.ts";
import { TOOL_LIMITS } from "./limits.ts";
import { renderToolOutcome } from "./render.ts";
import {
  getToolDefinition,
  type AdmittedArguments,
  type ToolDefinition,
  type ToolErrorCode,
  type ToolOutcome,
  type ToolPhase,
} from "./registry.ts";
import { normalizeToolArguments, validateToolArguments } from "./validate.ts";

export type ToolExecution = {
  outcome: ToolOutcome;
  message: ToolResultMessage;
  sidecar?: ToolOutcomeSidecar;
};

export type ExecuteToolCallOptions = {
  call: ToolCall;
  gateway: RepoToolGateway;
  allowlist: ReadonlySet<string>;
  /** Mutable per-turn call budget; decremented for every admitted attempt. */
  budget: { remaining: number };
  signal: AbortSignal;
  trace?: Snapshot["trace"];
  turn: number;
  phase?: ToolPhase;
  /** Run-scoped deadline and counters; one per run, passed explicitly. */
  runBudget?: RunBudget;
  /** Time that must stay available for a final answer before new calls run. */
  reserveMs?: number;
};

function statusForCode(code: ToolErrorCode): "error" | "skipped" | "aborted" {
  if (code === "budget_exhausted") return "skipped";
  if (code === "aborted") return "aborted";
  return "error";
}

function traceTarget(call: ToolCall): string {
  const args = (call.arguments ?? {}) as Record<string, unknown>;
  if (typeof args.path === "string") return args.path.slice(0, 160);
  if (typeof args.query === "string") return args.query.slice(0, 120);
  if (typeof args.pathPrefix === "string") return args.pathPrefix.slice(0, 120);
  return "";
}

function gatewayFailure(error: unknown, signal: AbortSignal): ToolOutcome {
  const failure = (code: ToolErrorCode, message: string): ToolOutcome => ({
    ok: false,
    code,
    message,
    retryable: true,
  });
  if (signal.aborted) {
    const reasonName = (signal.reason as { name?: unknown } | undefined)?.name;
    if (reasonName === "TimeoutError") return failure("timeout", "Tool request timed out.");
    return failure("aborted", "Request was cancelled.");
  }
  const name = error instanceof Error ? error.name : "";
  if (name === "TimeoutError") return failure("timeout", "Tool request timed out.");
  if (name === "AbortError") return failure("aborted", "Tool request was aborted.");
  return failure("internal", "Tool execution failed.");
}

/**
 * Executes one tool call through the full host path: definition lookup,
 * policy check, call-budget reservation, validation, registry dispatch,
 * outcome normalization, bounded untrusted rendering, tracing and pairing.
 */
export async function executeToolCall(options: ExecuteToolCallOptions): Promise<ToolExecution> {
  const { call, gateway, allowlist, budget, signal, trace, turn, runBudget } = options;
  const reserveMs = options.reserveMs ?? 0;
  const startedAt = Date.now();

  const finish = (outcome: ToolOutcome, definition?: ToolDefinition): ToolExecution => {
    const maxBytes = outcome.ok
      ? (definition?.maxOutputBytes ?? TOOL_LIMITS.maxReadResultBytes)
      : TOOL_LIMITS.maxErrorBytes;
    const rendered = renderToolOutcome(outcome, maxBytes);
    const text = rendered.text;
    emitTrace(trace, "repo_tool_call", {
      turn,
      tool: call.name,
      target: traceTarget(call),
      ok: rendered.outcome.ok,
      status: rendered.outcome.ok ? "ok" : statusForCode(rendered.outcome.code),
      ...(rendered.outcome.ok ? {} : { code: rendered.outcome.code }),
      latencyMs: Date.now() - startedAt,
      chars: text.length,
      ...(rendered.outcome.ok && rendered.outcome.repairedFields.length > 0
        ? { repairedFields: rendered.outcome.repairedFields.slice(0, 8) }
        : {}),
    });
    return {
      outcome: rendered.outcome,
      message: {
        role: "toolResult",
        toolCallId: call.id,
        toolName: call.name,
        content: [{ type: "text", text }],
        isError: !rendered.outcome.ok,
        timestamp: Date.now(),
      },
      ...(rendered.sidecar ? { sidecar: rendered.sidecar } : {}),
    };
  };

  const definition = getToolDefinition(call.name);
  if (!definition) {
    return finish({ ok: false, code: "unknown_tool", message: "Unknown tool.", retryable: false });
  }
  if (!allowlist.has(definition.name)) {
    return finish({
      ok: false,
      code: "denied",
      message: "Tool is not allowed in this phase.",
      retryable: false,
    });
  }
  if (signal.aborted) {
    return finish({ ok: false, code: "aborted", message: "Request was cancelled.", retryable: true });
  }
  if (runBudget && runBudget.remainingMs() <= reserveMs) {
    return finish({
      ok: false,
      code: "budget_exhausted",
      message: "Only final-answer time remains; this call was not executed.",
      retryable: false,
    });
  }
  if (budget.remaining <= 0) {
    return finish({
      ok: false,
      code: "budget_exhausted",
      message: `Tool call budget of ${TOOL_LIMITS.maxCallsPerTurn} per turn exhausted; this call was not executed.`,
      retryable: false,
    });
  }
  budget.remaining -= 1;

  const parsed = validateToolArguments(definition.parameters, call.arguments);
  if (!parsed.ok) {
    return finish({
      ok: false,
      code: "invalid_arguments",
      message: parsed.message,
      retryable: true,
      ...(parsed.field ? { field: parsed.field } : {}),
    });
  }
  const normalized = normalizeToolArguments(definition.name, parsed.value);
  if (!normalized.ok) {
    return finish({
      ok: false,
      code: "invalid_arguments",
      message: normalized.message,
      retryable: true,
      ...(normalized.field ? { field: normalized.field } : {}),
    });
  }

  let outcome: ToolOutcome;
  const scope = runBudget?.scoped(definition.timeoutMs, signal);
  const toolSignal = scope?.signal ?? signal;
  try {
    const raced = await raceDeadline(
      definition.execute(normalized as AdmittedArguments, { gateway, signal: toolSignal }),
      toolSignal,
    );
    if (raced === DEADLINE_EXCEEDED) {
      const reasonName = (toolSignal.reason as { name?: unknown } | undefined)?.name;
      outcome =
        reasonName === "TimeoutError"
          ? { ok: false, code: "timeout", message: "Tool request timed out.", retryable: true }
          : { ok: false, code: "aborted", message: "Request was cancelled.", retryable: true };
    } else {
      outcome = raced;
    }
  } catch (error) {
    outcome = gatewayFailure(error, toolSignal);
  } finally {
    scope?.dispose();
  }
  if (outcome.ok) outcome = { ...outcome, repairedFields: parsed.repairedFields };
  return finish(outcome, definition);
}
