import type { RuntimeDependencies } from "../execution/contracts.ts";
import { loadRuntimeConfig } from "./config.ts";
import { createGeneration } from "./generation.ts";
import { createGithub } from "./github.ts";

export function createRuntime(env: NodeJS.ProcessEnv = process.env): RuntimeDependencies {
  const config = loadRuntimeConfig(env);
  return { scm: createGithub(config), generation: createGeneration(config.model) };
}
