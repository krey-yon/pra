import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { readProviderCatalog, readProviderCatalogFile } from "./catalog.ts";

const examplePath = join(dirname(fileURLToPath(import.meta.url)), "../..", "models.json.example");

test("reads the example catalog", () => {
  const catalog = readProviderCatalogFile(examplePath);
  const local = catalog.providers.local;
  expect(local?.baseUrl).toBe("http://127.0.0.1:11434/v1");
  expect(local?.models[0]?.id).toBe("local-chat");
});

test("rejects a catalog without providers", () => {
  expect(() => {
    readProviderCatalog("{}");
  }).toThrow(AppError);
  try {
    readProviderCatalog("{}");
  } catch (error: unknown) {
    expect(error).toMatchObject({ code: "invalid_catalog", message: "invalid catalog" });
  }
});
