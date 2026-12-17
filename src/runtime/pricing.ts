export type ModelPricing = {
  inputPerMillion: number;
  outputPerMillion: number;
  cacheReadPerMillion?: number;
  cacheWritePerMillion?: number;
};

export type ModelCostRates = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
};

/** Explicit fallback USD-per-million pricing for well-known models whose registry cost is empty. */
export const DEFAULT_MODEL_PRICING: Record<string, ModelPricing> = {
  "openai/gpt-4o": { inputPerMillion: 2.5, outputPerMillion: 10, cacheReadPerMillion: 1.25 },
  "openai/gpt-4o-mini": {
    inputPerMillion: 0.15,
    outputPerMillion: 0.6,
    cacheReadPerMillion: 0.075,
  },
  "anthropic/claude-sonnet-4": {
    inputPerMillion: 3,
    outputPerMillion: 15,
    cacheReadPerMillion: 0.3,
    cacheWritePerMillion: 3.75,
  },
  "deepseek/deepseek-chat": {
    inputPerMillion: 0.27,
    outputPerMillion: 1.1,
    cacheReadPerMillion: 0.07,
  },
};

export function normalizePricing(pricing: ModelPricing | undefined): ModelCostRates | null {
  if (pricing === undefined) return null;
  const values = [
    pricing.inputPerMillion,
    pricing.outputPerMillion,
    pricing.cacheReadPerMillion ?? pricing.inputPerMillion,
    pricing.cacheWritePerMillion ?? pricing.inputPerMillion,
  ];
  if (
    values.some(
      (value) =>
        typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1_000_000,
    )
  ) {
    return null;
  }
  return {
    input: pricing.inputPerMillion,
    output: pricing.outputPerMillion,
    cacheRead: pricing.cacheReadPerMillion ?? pricing.inputPerMillion,
    cacheWrite: pricing.cacheWritePerMillion ?? pricing.inputPerMillion,
  };
}

export function resolveModelCost(
  provider: string,
  modelId: string,
  knownCost: Partial<ModelCostRates> | undefined,
  configured?: ModelPricing,
): ModelCostRates | null {
  const configuredRates = normalizePricing(configured);
  if (configuredRates) return configuredRates;
  if (
    knownCost &&
    [knownCost.input, knownCost.output, knownCost.cacheRead, knownCost.cacheWrite].some(
      (value) => typeof value === "number" && Number.isFinite(value) && value > 0,
    )
  ) {
    return {
      input: Number(knownCost.input ?? 0),
      output: Number(knownCost.output ?? 0),
      cacheRead: Number(knownCost.cacheRead ?? knownCost.input ?? 0),
      cacheWrite: Number(knownCost.cacheWrite ?? knownCost.input ?? 0),
    };
  }
  const preset = DEFAULT_MODEL_PRICING[`${provider}/${modelId}`] ?? DEFAULT_MODEL_PRICING[modelId];
  return preset ? normalizePricing(preset) : null;
}

export function roundCostUsd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}
