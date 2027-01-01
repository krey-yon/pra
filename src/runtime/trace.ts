import { redactSecrets } from "../log/redact.ts";

export const traceEventNames = new Set([
  "stage_completed",
  "agent_turn",
  "repo_tool_call",
  "verifier_decision",
  "evidence_receipt",
  "usage_observed",
]);

const maxTraceEventBytes = 1_500;

function safeValue(value: unknown, depth: number): unknown {
  if (typeof value === "string") return redactSecrets(value).slice(0, 400);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value)) {
    if (depth > 2) return undefined;
    return value.slice(0, 20).map((item) => safeValue(item, depth + 1));
  }
  if (typeof value === "object") {
    if (depth > 2) return undefined;
    const out: Record<string, unknown> = {};
    let count = 0;
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (count >= 20) break;
      const safe = safeValue(entry, depth + 1);
      if (safe !== undefined) {
        out[redactSecrets(key).slice(0, 60)] = safe;
        count++;
      }
    }
    return out;
  }
  return undefined;
}

function sliceUtf8(text: string, maxBytes: number): string {
  let out = text;
  while (Buffer.byteLength(out, "utf8") > maxBytes) {
    out = out.slice(0, Math.max(0, Math.floor(out.length * 0.85)));
  }
  return out;
}

/** Bounds and redacts a trace payload to <=1.5 KB so raw diffs/file dumps never land in run_event. */
export function sanitizeTracePayload(
  payload: Record<string, unknown>,
  maxBytes = maxTraceEventBytes,
): Record<string, unknown> {
  let originalBytes = Number.POSITIVE_INFINITY;
  try {
    originalBytes = Buffer.byteLength(JSON.stringify(payload), "utf8");
  } catch {
    // Non-serializable values fall through to the bounded summary path.
  }
  const safe = (safeValue(payload, 0) as Record<string, unknown>) ?? {};
  const serialized = JSON.stringify(safe);
  if (Buffer.byteLength(serialized, "utf8") <= maxBytes) {
    if (originalBytes > maxBytes) {
      const marked = { ...safe, truncated: true };
      if (Buffer.byteLength(JSON.stringify(marked), "utf8") <= maxBytes) return marked;
    }
    return safe;
  }
  return {
    truncated: true,
    summary: sliceUtf8(redactSecrets(serialized), Math.max(64, maxBytes - 32)),
  };
}

/** Helper for emitting bounded trace events through an optional snapshot sink. */
export function emitTrace(
  trace: ((event: string, payload: Record<string, unknown>) => void) | undefined,
  event: string,
  payload: Record<string, unknown>,
): void {
  if (!trace || !traceEventNames.has(event)) return;
  try {
    trace(event, sanitizeTracePayload(payload));
  } catch {
    // Tracing must never break review execution.
  }
}
