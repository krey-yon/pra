import { AppError } from "../errors/app-error.ts";
import type { ProviderCatalog } from "./catalog.ts";
import { namedModel, type SelectedModel } from "./primary-model.ts";

export function selectOrchestratorModel(
  catalog: ProviderCatalog,
  env: NodeJS.ProcessEnv,
  primary: SelectedModel,
): SelectedModel {
  const providerName = env.PI_ORCHESTRATOR_PROVIDER;
  const modelId = env.PI_ORCHESTRATOR_MODEL;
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
