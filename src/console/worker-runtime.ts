import type { Pool } from "pg";
import { AppError } from "../errors/app-error.ts";
import { PublicationNotSent } from "../execution/publication-error.ts";
import type { GenerationGateway, Run, RuntimeDependencies } from "../execution/contracts.ts";
import type { ModelConfig } from "../runtime/config.ts";
import { connectionKey, createManagedGeneration, isContextOverflowError } from "./connections.ts";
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
  factory?: (settings: SavedConfiguration) => RuntimeDependencies | Promise<RuntimeDependencies>,
): RuntimeDependencies {
  const store = new ConsoleStore(pool, key);
  const network = new NetworkStore(pool);
  const memory = new PostgresAgentMemory(pool);
  const defaultFactory = async (settings: SavedConfiguration): Promise<RuntimeDependencies> => {
    const connections = await store.connections(settings.orgId).catch(() => []);
    const byId = new Map(connections.map((connection) => [connection.id, connection.model]));
    const fallbackConnections = (settings.fallbackConnectionIds ?? [])
      .map((id) => byId.get(id))
      .filter((candidate): candidate is ModelConfig => Boolean(candidate))
      .slice(0, 3);
    const contextModel = settings.contextFallbackConnectionId
      ? byId.get(settings.contextFallbackConnectionId)
      : undefined;
    const utilityModel = settings.utilityConnectionId
      ? byId.get(settings.utilityConnectionId)
      : undefined;
    const initialCooldowns: Record<string, number> = {};
    for (const connection of connections) {
      if (!connection.cooldownUntil) continue;
      const until = Date.parse(connection.cooldownUntil);
      if (Number.isFinite(until) && until > Date.now()) {
        initialCooldowns[connectionKey(connection.model)] = until;
      }
    }
    const callbacks = {
      onConnectionFailure: (config: ModelConfig) => {
        void store.recordConnectionFailure(settings.orgId, config).catch(() => {});
      },
      onConnectionSuccess: (config: ModelConfig) => {
        void store.recordConnectionSuccess(settings.orgId, config).catch(() => {});
      },
    };
    const judgeCandidates = [
      ...fallbackConnections,
      ...(utilityModel ? [utilityModel] : []),
    ];
    const judgeModel = selectJudgeModel(settings.model!, judgeCandidates);
    const managed = createManagedGeneration(settings.model!, {
      fallbackConnections,
      contextFallbackConnection: contextModel,
      ...(utilityModel ? { utilityModel } : {}),
      ...(judgeModel ? { judgeModel } : {}),
      initialCooldowns,
      ...callbacks,
    });
    const contextJudgeModel = contextModel
      ? selectJudgeModel(contextModel, judgeCandidates)
      : undefined;
    const contextManaged = contextModel
      ? createManagedGeneration(contextModel, {
          ...(utilityModel ? { utilityModel } : {}),
          ...(contextJudgeModel ? { judgeModel: contextJudgeModel } : {}),
          initialCooldowns: Object.fromEntries(
            Object.entries(initialCooldowns).filter(
              ([keyName]) => keyName === connectionKey(contextModel),
            ),
          ),
          ...callbacks,
        })
      : undefined;
    const generation: GenerationGateway = {
      generate: async (run, snapshot, signal) => {
        try {
          return await managed.generate(run, snapshot, signal);
        } catch (error) {
          if (contextManaged && isContextOverflowError(error)) {
            return contextManaged.generate(run, snapshot, signal);
          }
          throw error;
        }
      },
    };
    return {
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
      generation,
    };
  };
  const resolveFactory: (
    settings: SavedConfiguration,
  ) => RuntimeDependencies | Promise<RuntimeDependencies> = factory ?? defaultFactory;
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
    if (!cached || cached.orgId !== settings.orgId || cached.version !== settings.version) {
      cached = {
        orgId: settings.orgId,
        version: settings.version,
        deps: await resolveFactory(settings),
      };
    }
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
          if (isUnavailableRuntimeError(error)) return false;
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
      publishCheckRun: async (run, status, outcome, signal) => {
        try {
          return await (await resolve(run)).scm.publishCheckRun?.(run, status, outcome, signal);
        } catch (error) {
          if (isUnavailableRuntimeError(error)) return;
          throw error;
        }
      },
      dismissReview: async (run, reviewId, message, signal) => {
        try {
          await (await resolve(run)).scm.dismissReview?.(run, reviewId, message, signal);
        } catch (error) {
          if (isUnavailableRuntimeError(error)) return;
          throw error;
        }
      },
      listBotReviewThreads: async (run, signal) => {
        try {
          return (await (await resolve(run)).scm.listBotReviewThreads?.(run, signal)) ?? [];
        } catch (error) {
          if (isUnavailableRuntimeError(error)) return [];
          throw error;
        }
      },
      resolveReviewThreads: async (run, findings, signal) => {
        try {
          return (
            (await (await resolve(run)).scm.resolveReviewThreads?.(run, findings, signal)) ?? 0
          );
        } catch (error) {
          if (isUnavailableRuntimeError(error)) return 0;
          throw error;
        }
      },
    },
  };
}

function isUnavailableRuntimeError(error: unknown): boolean {
  return (
    error instanceof AppError &&
    ["repository_disabled", "setup_incomplete"].includes(error.code)
  );
}

function inferFamily(config: ModelConfig): string {
  const hint = `${config.provider} ${config.modelId}`.toLowerCase();
  if (hint.includes("claude") || hint.includes("anthropic")) return "anthropic";
  if (
    hint.includes("openai") ||
    /\b(gpt|o1|o3|o4|codex)\b/.test(hint) ||
    hint.includes("gpt-")
  ) {
    return "openai";
  }
  if (hint.includes("gemini") || hint.includes("google")) return "google";
  if (hint.includes("deepseek")) return "deepseek";
  if (hint.includes("qwen")) return "qwen";
  if (hint.includes("llama") || hint.includes("meta")) return "meta";
  if (hint.includes("mistral")) return "mistral";
  if (hint.includes("grok") || hint.includes("xai")) return "xai";
  return config.provider.toLowerCase();
}

function selectJudgeModel(
  primary: ModelConfig,
  candidates: readonly ModelConfig[],
): ModelConfig | undefined {
  const primaryFamily = inferFamily(primary);
  return candidates.find((candidate) => inferFamily(candidate) !== primaryFamily);
}
