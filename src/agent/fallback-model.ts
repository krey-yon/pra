import { AppError } from "../errors/app-error.ts";
import type { ProviderCatalog } from "./catalog.ts";
import { namedModel, type SelectedModel } from "./primary-model.ts";

const fallbackAttempt = 2;

export function selectFallbackModel(
  catalog: ProviderCatalog,
  env: NodeJS.ProcessEnv,
  primary: SelectedModel,
  attempt: number,
): SelectedModel {
  if (attempt < fallbackAttempt) {
    return primary;
  }
  const providerName = env.PI_FALLBACK_PROVIDER;
  const modelId = env.PI_FALLBACK_MODEL;
  if (providerName === undefined && modelId === undefined) {
    return primary;
  }
  if (providerName === undefined || modelId === undefined) {
    throw invalidModel();
  }
  return namedModel(catalog, providerName, modelId);
}

function invalidModel(): AppError {
  return new AppError("invalid_model", "invalid model");
}
