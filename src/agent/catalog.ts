import { readFileSync } from "node:fs";
import { AppError } from "../errors/app-error.ts";

export type ModelCost = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
};

export type CatalogModel = {
  id: string;
  name: string;
  reasoning: boolean;
  input: string[];
  contextWindow: number;
  maxTokens: number;
  cost: ModelCost;
};

export type CatalogProvider = {
  baseUrl: string;
  api: string;
  apiKey: string;
  models: CatalogModel[];
};

export type ProviderCatalog = {
  providers: Record<string, CatalogProvider>;
};

export function readProviderCatalogFile(path: string): ProviderCatalog {
  return readProviderCatalog(readFileSync(path, "utf8"));
}

export function readProviderCatalog(text: string): ProviderCatalog {
  const parsed = parseJson(text);
  return catalogFrom(parsed);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw invalidCatalog();
  }
}

function catalogFrom(value: unknown): ProviderCatalog {
  if (!isRecord(value)) {
    throw invalidCatalog();
  }
  const providers = value.providers;
  if (!isRecord(providers)) {
    throw invalidCatalog();
  }
  return { providers: providersFrom(providers) };
}

function providersFrom(value: Record<string, unknown>): Record<string, CatalogProvider> {
  const providers: Record<string, CatalogProvider> = {};
  for (const [name, provider] of Object.entries(value)) {
    if (name.length === 0) {
      throw invalidCatalog();
    }
    providers[name] = providerFrom(provider);
  }
  return providers;
}

function providerFrom(value: unknown): CatalogProvider {
  if (!isRecord(value)) {
    throw invalidCatalog();
  }
  return {
    baseUrl: requiredString(value.baseUrl),
    api: requiredString(value.api),
    apiKey: requiredString(value.apiKey),
    models: modelsFrom(value.models),
  };
}

function modelsFrom(value: unknown): CatalogModel[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw invalidCatalog();
  }
  return value.map(modelFrom);
}

function modelFrom(value: unknown): CatalogModel {
  if (!isRecord(value)) {
    throw invalidCatalog();
  }
  return {
    id: requiredString(value.id),
    name: requiredString(value.name),
    reasoning: requiredBoolean(value.reasoning),
    input: stringList(value.input),
    contextWindow: positiveInteger(value.contextWindow),
    maxTokens: positiveInteger(value.maxTokens),
    cost: costFrom(value.cost),
  };
}

function costFrom(value: unknown): ModelCost {
  if (!isRecord(value)) {
    throw invalidCatalog();
  }
  return {
    input: nonNegativeNumber(value.input),
    output: nonNegativeNumber(value.output),
    cacheRead: nonNegativeNumber(value.cacheRead),
    cacheWrite: nonNegativeNumber(value.cacheWrite),
  };
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw invalidCatalog();
  }
  return value.map(requiredString);
}

function requiredString(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    throw invalidCatalog();
  }
  return value;
}

function requiredBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") {
    throw invalidCatalog();
  }
  return value;
}

function positiveInteger(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw invalidCatalog();
  }
  return value;
}

function nonNegativeNumber(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw invalidCatalog();
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalidCatalog(): AppError {
  return new AppError("invalid_catalog", "invalid catalog");
}
