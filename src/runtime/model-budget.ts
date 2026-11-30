import { AppError } from "../errors/app-error.ts";
/** One admission rule for setup probes and actual review execution. Bytes are conservative token bounds. */
export function reviewBudget(
  contextWindow: number,
  modelMaxTokens: number,
): { maxTokens: number; inputBytes: number } {
  if (
    !Number.isSafeInteger(contextWindow) ||
    !Number.isSafeInteger(modelMaxTokens) ||
    contextWindow <= 0 ||
    modelMaxTokens <= 0
  )
    throw new AppError("model_context_limit", "model context limits are invalid");
  const maxTokens = Math.min(4096, modelMaxTokens);
  const inputBytes = Math.min(100_000, contextWindow - maxTokens - 8_000);
  if (inputBytes < 2_000)
    throw new AppError(
      "model_context_limit",
      "selected model has insufficient review context budget",
    );
  return { maxTokens, inputBytes };
}
