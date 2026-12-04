export type Command = "review" | "describe" | "ask" | "diagram";
export type RunStatus =
  | "queued"
  | "running"
  | "prepared"
  | "publishing"
  | "reconciling"
  | "completed"
  | "held"
  | "superseded"
  | "failed";
export type RunInput = {
  sourceHost: string;
  installationId: number;
  owner: string;
  repository: string;
  prNumber: number;
  command: Command;
  requestedHead: string | null;
  actor: string | null;
  question: string | null;
  dedupeKey: string;
  replyToCommentId?: number | null;
  commentPath?: string | null;
  commentLine?: number | null;
  reviewMode?: "review" | "improve" | "full" | "cancel" | null;
};
export type Finding = {
  path: string;
  line: number;
  body: string;
  severity: "low" | "medium" | "high";
  category?: string;
  title?: string;
};
export type MergeSignalSummary = {
  score: number;
  grade: string;
  verdict: "ready" | "review_advised" | "changes_requested";
  verdictLabel: string;
  riskTags: string[];
  fileGrades: {
    path: string;
    grade: string;
    reason: string;
    additions: number;
    deletions: number;
  }[];
};
export type DiagramOutput = {
  explanation: string;
  mermaid: string;
  tree: string;
  sourceLinks: { label: string; path: string; changed?: boolean; description?: string }[];
};
export type ModelUsage = {
  provider: string;
  model: string;
  resolvedModel: string;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
};
export type HygienePolicy = {
  maxLines?: number;
  maxFiles?: number;
  minDescriptionChars?: number;
  requireLockfileSync?: boolean;
  requireChangelog?: boolean;
  bypassKeyword?: string;
};
export type HygieneCheckResult = {
  id: "diff_lines" | "diff_files" | "description" | "lockfile_sync" | "changelog" | "bypass";
  label: string;
  status: "pass" | "warn" | "fail";
  detail: string;
};
export type HygieneGateReport = {
  checks: HygieneCheckResult[];
  failedCount: number;
  warnCount: number;
  bypassed: boolean;
};
export type GeneratedOutput = {
  body: string;
  findings: Finding[];
  partial: boolean;
  usage: ModelUsage | null;
  mergeSignal?: MergeSignalSummary;
  diagram?: DiagramOutput;
  riskCategories?: string[];
  renderOptions?: { enableFixLinks?: boolean; enableTriggerButtons?: boolean };
  dryRun?: boolean;
  hygiene?: HygieneGateReport;
};
export type Run = RunInput & {
  id: string;
  status: RunStatus;
  headSha: string | null;
  previousReviewedHead?: string | null;
  output: GeneratedOutput | null;
  attempts: number;
};
export type RunLease = { run: Run; token: string; fence: number };
export type ExpandedContextLine = { line: number; text: string };
export type ExpandedHunkContext = {
  hunkStartLine: number;
  beforeLines: ExpandedContextLine[];
  afterLines?: ExpandedContextLine[];
};
export type SnapshotFile = {
  path: string;
  patch: string;
  changedLines: number[];
  hunkRightLines?: number[];
  expandedContext?: ExpandedHunkContext[];
  status?: string;
  additions?: number;
  deletions?: number;
};
export type SkippedFile = { path: string; reason: string };
export type PriorComment = {
  id: number;
  author: string;
  isBot: boolean;
  path?: string;
  line?: number;
  body: string;
  inReplyToId?: number;
};
export type CheckSummary = {
  name: string;
  status: string;
  conclusion: string | null;
  title?: string;
};
export type RepoPolicy = {
  ignorePatterns: string[];
  ignoreAuthors?: string[];
  ignoreLabels?: string[];
  targetBranches?: string[];
  skipDrafts?: boolean;
  dryRun?: boolean;
  extraInstructions: string;
  maxFindings: number;
  minSeverity: Finding["severity"];
  failOnSeverity?: "none" | Finding["severity"];
  verifyFindings: boolean;
  enableSuggestions: boolean;
  enableFixLinks?: boolean;
  enableTriggerButtons?: boolean;
  allowInlineSuppressions?: boolean;
  hygiene?: HygienePolicy;
};
export type RememberedFinding = {
  fingerprint: string;
  path: string;
  line: number;
  severity: Finding["severity"];
  body: string;
  status: "open" | "resolved" | "dismissed" | "false_positive" | "wontfix";
  headSha: string;
  resolutionNote?: string | null;
};
export type RepoRule = {
  kind: "convention" | "suppression";
  patternKey: string;
  ruleText: string;
  hitCount: number;
};
export type PrMemoryContext = {
  prFindings: RememberedFinding[];
  repoRules: RepoRule[];
};
export interface RepoToolGateway {
  readFile(
    path: string,
    ref: "head" | "base",
    startLine?: number,
    endLine?: number,
    signal?: AbortSignal,
  ): Promise<{ path: string; ref: "head" | "base"; totalLines: number; content: string } | null>;
  searchCode(
    query: string,
    pathPrefix?: string,
    signal?: AbortSignal,
  ): Promise<{ path: string; fragment: string }[]>;
  listDirectory(
    path: string,
    ref: "head" | "base",
    signal?: AbortSignal,
  ): Promise<{ name: string; path: string; type: "file" | "dir" }[]>;
}
export type Snapshot = {
  headSha: string;
  baseSha: string;
  headBranch?: string | null;
  baseBranch?: string | null;
  authorLogin?: string | null;
  authorType?: string | null;
  labels?: string[];
  title: string;
  body: string;
  state: "open" | "closed";
  isFork: boolean;
  draft: boolean;
  files: SnapshotFile[];
  partial: boolean;
  incrementalFromSha?: string | null;
  impactSummary?: string;
  trustedInstructions: string;
  skippedFiles?: SkippedFile[];
  commitMessages?: string[];
  priorReviewComments?: PriorComment[];
  checkRuns?: CheckSummary[];
  repoPolicy?: RepoPolicy;
  memory?: PrMemoryContext;
  repoTools?: RepoToolGateway;
};
export type Publication = {
  id: string;
  runId: string;
  marker: string;
  status: "inflight" | "uncertain" | "acknowledged";
  externalId: string | null;
};
export type Reconciliation =
  | { kind: "found"; externalId: string }
  | { kind: "absent" }
  | { kind: "unknown" };
export type CheckRunOutcome = {
  conclusion: "success" | "failure" | "neutral" | "cancelled";
  title: string;
  summary: string;
};
export interface ScmGateway {
  snapshot(run: Run, signal: AbortSignal): Promise<Snapshot>;
  canExecute(run: Run, signal: AbortSignal): Promise<boolean>;
  currentHead(
    run: Run,
    signal: AbortSignal,
  ): Promise<{ headSha: string; open: boolean; isFork: boolean }>;
  publish(run: Run, output: GeneratedOutput, marker: string, signal: AbortSignal): Promise<string>;
  reconcile(run: Run, marker: string, signal: AbortSignal): Promise<Reconciliation>;
  publishCheckRun?(
    run: Run,
    status: "in_progress" | "completed",
    outcome?: CheckRunOutcome,
    signal?: AbortSignal,
  ): Promise<void>;
}
export interface GenerationGateway {
  generate(run: Run, snapshot: Snapshot, signal: AbortSignal): Promise<GeneratedOutput>;
}
export interface MemoryGateway {
  loadContext(run: Run): Promise<PrMemoryContext>;
  recordReview(
    run: Run,
    headSha: string,
    findings: Finding[],
    changedFiles: Pick<SnapshotFile, "path" | "changedLines" | "hunkRightLines">[],
  ): Promise<{ resolvedCount: number }>;
  applyFeedback(run: Run): Promise<{ handled: boolean; responseBody?: string }>;
}
export type RuntimeDependencies = {
  scm: ScmGateway;
  generation: GenerationGateway;
  memory?: MemoryGateway;
};
export type OutboxClaim = {
  id: string;
  token: string;
  attempts: number;
  queueJobId: string | null;
};
