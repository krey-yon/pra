import type { ModelConfig } from "../runtime/config.ts";
export type ConsoleUser = {
  id: string;
  orgId: string;
  email: string;
  role: "owner" | "admin" | "member";
};
export type ConsoleSession = { user: ConsoleUser; csrfToken: string };
export type LoginResult = ConsoleSession & { sessionToken: string; sessionMaxAge: number };
export type GithubConnection = {
  appId: string;
  privateKey: string;
  installationId: number;
  webhookSecret?: string;
};
export type SavedConfiguration = {
  orgId: string;
  version: number;
  github: GithubConnection | null;
  model: ModelConfig | null;
  githubTestedAt: string | null;
  modelTestedAt: string | null;
  completedAt: string | null;
  fallbackConnectionIds?: string[];
  contextFallbackConnectionId?: string | null;
  utilityConnectionId?: string | null;
};
export type Repository = {
  githubId: string;
  installationId: number;
  owner: string;
  name: string;
  url: string;
  private: boolean;
  defaultBranch: string;
  description: string | null;
  enabled: boolean;
  approvalMode?: "forks" | "none" | "all";
};
export type ConsoleOptions = {
  pool: import("pg").Pool;
  encryptionKey: string;
  bootstrapToken: string;
  webhookSecret: string;
  publicBaseUrl?: string;
  managedHttps?: boolean;
};
export type GithubSetupResult = {
  appId: string;
  installationId: number;
  repositories: Repository[];
  installUrl: string;
  installations: { id: number; account: string }[];
};
export type ConnectionServices = {
  github(
    input: { appId: string; privateKey: string; installationId?: number },
    signal: AbortSignal,
  ): Promise<GithubSetupResult>;
  testModel(input: ModelConfig, signal: AbortSignal): Promise<void>;
  models(provider: string): {
    id: string;
    name: string;
    contextWindow: number;
    maxTokens: number;
    api: string;
    baseUrl?: string;
  }[];
  tree(
    input: GithubConnection,
    repo: Repository,
    path: string,
    signal: AbortSignal,
  ): Promise<{
    path: string;
    kind: "file" | "directory";
    content?: string;
    entries?: { name: string; path: string; kind: string }[];
  }>;
};
