import type { RuntimeDependencies } from "../execution/contracts.ts";
import { loadRuntimeConfig } from "./config.ts";
import { createGeneration } from "./generation.ts";
import { createGithub } from "./github.ts";

export function createRuntime(env: NodeJS.ProcessEnv = process.env): RuntimeDependencies {
  const config = loadRuntimeConfig(env);
  const publicBaseUrl = (env.PUBLIC_BASE_URL || env.STRIVON_PUBLIC_URL || "").trim() || null;
  const triggerSecret = (env.TRIGGER_SECRET || env.ENCRYPTION_KEY || "").trim() || null;
  return {
    scm: createGithub({ ...config, publicBaseUrl, triggerSecret }),
    generation: createGeneration(config.model),
  };
}
