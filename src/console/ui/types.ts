export type ConsoleRoute =
  | "dashboard"
  | "repositories"
  | "reviews"
  | "findings"
  | "activity"
  | "settings";

export type SettingsTab = "models" | "github" | "repositories" | "domains" | "account";

export interface SetupProgress {
  githubConfigured: boolean;
  providerConfigured: boolean;
  complete: boolean;
}

export interface SessionState {
  hasOwner: boolean;
  authenticated: boolean;
  user: { role: "owner" | "admin" | "member"; id: string; email: string; orgId: string } | null;
  csrfToken: string | null;
  setup: SetupProgress;
  bootstrapClaimed: boolean;
}

export interface GithubSetupSummary {
  appId: string;
  installationId: number;
  hasPrivateKey: boolean;
  configured: boolean;
  testedAt: string | null;
}

export interface ProviderSummary {
  provider: string;
  modelId: string;
  baseUrl?: string;
  api?: string;
  contextWindow?: number;
  maxTokens?: number;
  hasApiKey: boolean;
  configured: boolean;
  testedAt: string | null;
}

export interface SavedConnection extends ProviderSummary {
  id: string;
  active: boolean;
  cooldownUntil?: string | null;
  consecutiveFailures?: number;
}

export interface ProviderChoice {
  id: string;
  name: string;
}

export interface ModelOption {
  id: string;
  name?: string;
  api: string;
  baseUrl?: string;
  contextWindow: number;
  maxTokens: number;
}

export interface NetworkSettings {
  publicUrl: string;
  serverIp: string;
  domains: string[];
  environmentUrl?: string | null;
  managedHttps?: boolean;
}

export interface SetupPayload {
  setup: SetupProgress;
  github: GithubSetupSummary | null;
  provider: ProviderSummary | null;
  providers: ProviderChoice[];
  connections: SavedConnection[];
  fallbackChain?: {
    connectionIds: string[];
    contextFallbackConnectionId: string | null;
  };
  utilityConnectionId?: string | null;
  network: NetworkSettings;
}

export interface RepositoryItem {
  githubId: string;
  installationId: number;
  owner: string;
  name: string;
  url: string;
  private: boolean;
  defaultBranch: string;
  description: string;
  enabled: boolean;
  approvalMode?: "forks" | "none" | "all";
}

export interface InstallationOption {
  id: number;
  account: string;
}

export interface ReviewRun {
  id: string;
  owner: string;
  repository: string;
  prNumber: number;
  command: string;
  status: string;
  headSha: string | null;
  queuedAt: string | null;
  publishedAt: string | null;
  findings: number;
  mergeGrade?: string | null;
  mergeScore?: number | null;
  lastErrorCode?: string | null;
  attempts?: number;
  githubUrl: string;
}

export interface RunTimelineEvent {
  sequence: number;
  event: string;
  occurredAt: string | null;
  payload: Record<string, unknown>;
}

export interface FindingItem {
  id: string;
  runId: string;
  owner: string;
  repository: string;
  prNumber: number;
  publishedAt: string | null;
  path: string;
  line: number;
  body: string;
  severity: string;
  githubUrl: string;
  headSha: string | null;
}

export interface ActivityEvent {
  id: string;
  runId: string;
  event: string;
  occurredAt: string | null;
  owner: string;
  repository: string;
  prNumber: number;
}

export interface DashboardKpis {
  publishedReviews: number;
  completionRate: number | null;
  p95LatencySeconds: number | null;
  publishedFindings: number;
  estimatedCostUsd: number | null;
  activeRepositories: number;
  enabledRepositories: number;
  inputTokens: number;
  outputTokens: number;
  usageCoverage: number | null;
}

export interface DailyReviewPoint {
  day: string;
  received: number;
  completed: number;
}

export interface SeverityCount {
  severity: string;
  count: number;
}

export interface QueueCount {
  status: string;
  count: number;
}

export interface FeedbackScoreRow {
  owner?: string;
  repository?: string;
  model?: string;
  resolved: number;
  dismissed: number;
  open: number;
  total: number;
  resolutionRate: number | null;
  dismissalRate: number | null;
}

export interface DashboardFeedback {
  resolved: number;
  dismissed: number;
  open: number;
  resolutionRate: number | null;
  dismissalRate: number | null;
  byRepo: FeedbackScoreRow[];
  byModel: FeedbackScoreRow[];
}

export interface DashboardData {
  kpis: DashboardKpis;
  feedback?: DashboardFeedback;
  dailyReviews: DailyReviewPoint[];
  severityDistribution: SeverityCount[];
  queue: QueueCount[];
  recentRuns: ReviewRun[];
  days: number;
  asOf: string;
  usageNote: string;
}

export interface RepoTreeResponse {
  path: string;
  kind: "directory" | "file";
  content?: string;
  entries?: Array<{ name: string; path: string; kind: "directory" | "file" }>;
}

export interface DnsCheckResult {
  domain: string;
  expected: string;
  addresses: string[];
  matches: boolean;
}
