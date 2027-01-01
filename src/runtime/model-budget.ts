import { AppError } from "../errors/app-error.ts";

export const WORKING_INPUT_BYTES_CAP = 140_000;

export type ReviewBudget = {
  maxTokens: number;
  /** Provider hard input ceiling in UTF-8 bytes (capped at 480 KB per pass). */
  inputBytes: number;
  /** Tighter per-bundle working input target to limit prefill cost and recall dilution. */
  workingInputBytes: number;
  maxContextTokens: number;
  toolReserveTokens: number;
};

/**
 * Computes conservative token and byte budgets from a model's declared limits.
 * Reserves room for system instructions, tool turns, and structured output.
 */
export function reviewBudget(
  contextWindow: number,
  modelMaxTokens: number,
  options?: { reasoning?: boolean },
): ReviewBudget {
  if (
    !Number.isSafeInteger(contextWindow) ||
    !Number.isSafeInteger(modelMaxTokens) ||
    contextWindow <= 0 ||
    modelMaxTokens <= 0
  ) {
    throw new AppError("model_context_limit", "model context limits are invalid");
  }
  const standardMaxTokens = Math.max(1024, Math.min(4_096, modelMaxTokens));
  const cap = options?.reasoning ? 16_384 : 4_096;
  let maxTokens = Math.max(1024, Math.min(cap, modelMaxTokens));
  const toolReserveTokens = Math.min(8_000, Math.floor(contextWindow * 0.15));
  const systemReserveTokens = 3_500;
  let availableInputTokens = contextWindow - maxTokens - toolReserveTokens - systemReserveTokens;
  if (availableInputTokens < 1_000 && options?.reasoning && maxTokens > standardMaxTokens) {
    maxTokens = standardMaxTokens;
    availableInputTokens = contextWindow - maxTokens - toolReserveTokens - systemReserveTokens;
  }
  if (availableInputTokens < 1_000) {
    throw new AppError(
      "model_context_limit",
      "selected model has insufficient review context budget",
    );
  }
  // ~3.5 UTF-8 bytes per code token conservatively, capped at 480 KB per single pass.
  const inputBytes = Math.min(480_000, Math.max(2_000, Math.floor(availableInputTokens * 3.5)));
  const workingInputBytes = Math.min(inputBytes, WORKING_INPUT_BYTES_CAP);
  return {
    maxTokens,
    inputBytes,
    workingInputBytes,
    maxContextTokens: availableInputTokens,
    toolReserveTokens,
  };
}

/** Fast conservative token estimator for code + JSON payloads (~3.5 chars/token). */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(Buffer.byteLength(text, "utf8") / 3.5);
}
