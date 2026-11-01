import { AppError } from "../errors/app-error.ts";
import type { ProviderCatalog } from "./catalog.ts";

export type SelectedModel = {
  provider: string;
  modelId: string;
};

export function selectPrimaryModel(catalog: ProviderCatalog, env: NodeJS.ProcessEnv): SelectedModel {
  const providerName = env.PI_PROVIDER;
  const modelId = env.PI_MODEL;
  if (providerName === undefined && modelId === undefined) {
    return firstModel(catalog);
  }
  if (providerName === undefined || modelId === undefined) {
    throw invalidModel();
  }
  return namedModel(catalog, providerName, modelId);
}

function firstModel(catalog: ProviderCatalog): SelectedModel {
  const providerName = Object.keys(catalog.providers)[0];
  if (providerName === undefined) {
    throw invalidModel();
  }
  const modelId = catalog.providers[providerName]?.models[0]?.id;
  if (modelId === undefined) {
    throw invalidModel();
  }
  return { provider: providerName, modelId };
}

export function namedModel(
  catalog: ProviderCatalog,
  providerName: string,
  modelId: string,
): SelectedModel {
  const provider = catalog.providers[providerName];
  if (provider === undefined) {
    throw invalidModel();
  }
  const model = provider.models.find((candidate) => candidate.id === modelId);
  if (model === undefined) {
    throw invalidModel();
  }
  return { provider: providerName, modelId };
}

function invalidModel(): AppError {
  return new AppError("invalid_model", "invalid model");
}
