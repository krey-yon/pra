import type { Pool } from "pg";
import { AppError } from "../errors/app-error.ts";
import { PublicationNotSent } from "../execution/publication-error.ts";
import type { Run, RuntimeDependencies } from "../execution/contracts.ts";
import { createManagedGeneration } from "./connections.ts";
import { createGithub } from "../runtime/github.ts";
import { PostgresAgentMemory } from "../runtime/memory.ts";
import { indexRepository, searchRepoCodeIndex } from "../runtime/repo-index.ts";
import { createGithubRepoIndexSource } from "../github/repo-index-source.ts";
import { NetworkStore } from "./network.ts";
import { ConsoleStore } from "./store.ts";
import type { SavedConfiguration } from "./types.ts";

export function createDatabaseRuntime(
  pool: Pool,
  key: string,
  factory?: (settings: SavedConfiguration) => RuntimeDependencies,
): RuntimeDependencies {
  const store = new ConsoleStore(pool, key);
  const network = new NetworkStore(pool);
  const memory = new PostgresAgentMemory(pool);
  const defaultFactory = (settings: SavedConfiguration): RuntimeDependencies => ({
    scm: createGithub({
      ...settings.github!,
      triggerSecret: key,
      getPublicBaseUrl: async () => {
        const net = await network.get().catch(() => null);
        return (
          net?.publicUrl ??
          ((process.env.PUBLIC_BASE_URL || process.env.STRIVON_PUBLIC_URL || "").trim() || null)
        );
      },
      searchRepositoryCode: async (run, query, pathPrefix, _signal) => {
        try {
          return await searchRepoCodeIndex(
            pool,
            {
              sourceHost: run.sourceHost,
              installationId: run.installationId,
              owner: run.owner,
              repository: run.repository,
            },
            query,
            pathPrefix,
            10,
          );
        } catch {
          return [];
        }
      },
    }),
    generation: createManagedGeneration(settings.model!),
  });
  const resolveFactory = factory ?? defaultFactory;
  let cached: { orgId: string; version: number; deps: RuntimeDependencies } | undefined;
  async function resolve(run: Run): Promise<RuntimeDependencies> {
    const settings = await store.runtimeConfiguration();
    if (!settings?.completedAt || !settings.github || !settings.model)
      throw new AppError("setup_incomplete", "complete instance setup before executing reviews");
    const repositories = await store.repositories(settings.orgId);
    const allowed = repositories.some(
      (repo) =>
        repo.enabled &&
        repo.installationId === run.installationId &&
        repo.owner.toLowerCase() === run.owner.toLowerCase() &&
        repo.name.toLowerCase() === run.repository.toLowerCase(),
    );
    if (
      !allowed ||
      run.sourceHost !== "github.com" ||
      settings.github.installationId !== run.installationId
    )
      throw new AppError("repository_disabled", "repository is not enabled for this instance");
    if (!cached || cached.orgId !== settings.orgId || cached.version !== settings.version)
      cached = { orgId: settings.orgId, version: settings.version, deps: resolveFactory(settings) };
    return cached.deps;
  }
  return {
    memory,
    indexRepos: async () => {
      const settings = await store.runtimeConfiguration();
      if (!settings?.completedAt || !settings.github) return;
      const repositories = (await store.repositories(settings.orgId)).filter(
        (repo) => repo.enabled,
      );
      for (const repo of repositories.slice(0, 100)) {
        try {
          const source = createGithubRepoIndexSource(
            {
              appId: settings.github.appId,
              privateKey: settings.github.privateKey,
              installationId: repo.installationId,
            },
            { owner: repo.owner, name: repo.name },
          );
          await indexRepository(
            pool,
            {
              sourceHost: "github.com",
              installationId: repo.installationId,
              owner: repo.owner,
              repository: repo.name,
            },
            repo.defaultBranch,
            source,
          );
        } catch {
          // Per-repository indexing is best effort; search falls back to snapshots/GitHub API.
        }
      }
    },
    generation: {
      generate: async (run, snapshot, signal) =>
        (await resolve(run)).generation.generate(run, snapshot, signal),
    },
    scm: {
      snapshot: async (run, signal) => (await resolve(run)).scm.snapshot(run, signal),
      canExecute: async (run, signal) => {
        try {
          return await (await resolve(run)).scm.canExecute(run, signal);
        } catch (error) {
          if (
            error instanceof AppError &&
            ["repository_disabled", "setup_incomplete"].includes(error.code)
          )
            return false;
          throw error;
        }
      },
      currentHead: async (run, signal) => (await resolve(run)).scm.currentHead(run, signal),
      publish: async (run, output, marker, signal) => {
        let deps: RuntimeDependencies;
        try {
          deps = await resolve(run);
        } catch (error) {
          throw new PublicationNotSent(
            error instanceof AppError ? error.code : "setup_unavailable",
          );
        }
        return deps.scm.publish(run, output, marker, signal);
      },
      reconcile: async (run, marker, signal) =>
        (await resolve(run)).scm.reconcile(run, marker, signal),
    },
  };
}
