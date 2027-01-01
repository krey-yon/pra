import type { SchedulerPolicyOverrides } from "../runtime/bundle-plan.ts";
import type { CheckpointEvidenceManifest } from "../runtime/evidence-receipts.ts";
import type { UsageEvent, UsageJournalSink } from "../runtime/usage-observer.ts";
export type Command = "review" | "describe" | "ask" | "diagram" | "checks";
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
export type FailOnOrigin = "cli" | "env" | "repo_policy" | "command_default";
export type FindingConfidence = "low" | "medium" | "high";
export type ClaimReviewDecision = "confirmed" | "refuted" | "incomplete" | "unavailable";
export type ClaimReview = {
  issueId: string;
  head: string;
  origin: "model" | "deterministic";
  evidence: { trigger: string[]; causalStep: string[]; contrary: string[] };
  decision: ClaimReviewDecision;
  reasonCode: string;
  notice: "inline" | "annotation" | "summary" | "silent";
};
export type Finding = {
  issueId?: string;
  path: string;
  line: number;
  body: string;
  severity: "low" | "medium" | "high";
  category?: string;
  title?: string;
  confidence?: FindingConfidence;
  confidenceScore?: number;
  agreementCount?: number;
  startLine?: number;
  anchorScope?: "hunk" | "file";
  origin?: "model" | "deterministic";
  verificationDecision?: ClaimReviewDecision;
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
  costUsd?: number | null;
};
export type HygienePolicy = {
  maxLines?: number;
  maxFiles?: number;
  minDescriptionChars?: number;
  requireLockfileSync?: boolean;
  requireChangelog?: boolean;
  checkMigrations?: boolean;
  bypassKeyword?: string;
};
export type HygieneCheckResult = {
  id:
    | "diff_lines"
    | "diff_files"
    | "description"
    | "lockfile_sync"
    | "changelog"
    | "migration_safety"
    | "bypass";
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
export type ReviewVerdict = {
  decision: "approve" | "request_changes" | "comment";
  checkConclusion: CheckRunOutcome["conclusion"];
  exitCode: 0 | 1;
  blockingCount: number;
  openPriorBlockingCount: number;
  reasons: string[];
};
export type BudgetReservation = {
  allowed: boolean;
  policy: "hold" | "fallback";
  reservationId?: string;
  limitUsd?: number;
  spentUsd?: number;
  reason?: string;
};
export type ExternalStaticAlert = {
  tool: string;
  ruleId: string;
  path: string;
  line: number;
  endLine?: number;
  severity: Finding["severity"];
  message: string;
};
export type SarifAdjudicationItem = {
  tool: string;
  ruleId: string;
  path: string;
  line: number;
  severity: Finding["severity"];
  status: "confirmed" | "uncorroborated";
  matchedFindingLine?: number;
};
export type SarifAdjudicationSummary = {
  totalAlerts: number;
  confirmedCount: number;
  uncorroboratedCount: number;
  items: SarifAdjudicationItem[];
};
export type GeneratedOutput = {
  body: string;
  /** Findings safe to notify inline at this head (repeat notifications suppressed). */
  findings: Finding[];
  /** Every eligible observation, including repeats of known open issues, for memory and verdict. */
  observations?: Finding[];
  partial: boolean;
  usage: ModelUsage | null;
  /** Newly incurred spend for this invocation excluding replayed checkpoints; null if rate unknown. */
  incrementalCostUsd?: number | null;
  verificationStatus?: "applied" | "degraded" | "skipped";
  degradedVerification?: boolean;
  claimReviews?: ClaimReview[];
  uncheckedCandidatesCount?: number;
  annotationFindings?: Finding[];
  mergeSignal?: MergeSignalSummary;
  diagram?: DiagramOutput;
  riskCategories?: string[];
  renderOptions?: {
    enableFixLinks?: boolean;
    enableTriggerButtons?: boolean;
    commentMode?: "sticky" | "append";
    describeMode?: "comment" | "fenced_pr_body";
  };
  dryRun?: boolean;
  hygiene?: HygieneGateReport;
  verdict?: ReviewVerdict;
  executionOutcome?: "ok" | "cost_limit_exceeded";
  policyOrigin?: FailOnOrigin;
  sarifAdjudication?: SarifAdjudicationSummary;
};
export type RepoApprovalMode = "forks" | "none" | "all";
export type Run = RunInput & {
  id: string;
  status: RunStatus;
  headSha: string | null;
  previousReviewedHead?: string | null;
  checkRunId?: string | null;
  output: GeneratedOutput | null;
  attempts: number;
  approvedBy?: string | null;
  approvedAt?: string | null;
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
  previousPath?: string;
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
export type LinkedIssue = {
  number: number;
  title: string;
  body: string;
  state?: string;
};
export type CiFailureContext = {
  name: string;
  conclusion: string;
  title?: string;
  summary?: string;
  annotations?: string[];
  logTail?: string;
  jobUrl?: string;
};
export type PolicyStrictness = "quiet" | "balanced" | "thorough";
export type PolicyPreset = "preset:strict" | "preset:security";
export type RepoPolicy = {
  extends?: PolicyPreset[];
  strictness?: PolicyStrictness;
  redactSecrets?: boolean;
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
  failOnSeverityExplicit?: boolean;
  verifyFindings: boolean;
  enableSuggestions: boolean;
  minConfidence?: FindingConfidence;
  enableFixLinks?: boolean;
  enableTriggerButtons?: boolean;
  commentMode?: "sticky" | "append";
  describeMode?: "comment" | "fenced_pr_body";
  approvalMode?: RepoApprovalMode;
  autoDiagnoseCi?: boolean;
  excludedChecks?: string[];
  allowInlineSuppressions?: boolean;
  /** Repository tool allowlist from trusted base policy; absent means every tool. */
  allowedTools?: string[];
  consensusPasses?: 1 | 2 | 3;
  minConfidenceScore?: number;
  hygiene?: HygienePolicy;
  scheduler?: SchedulerPolicyOverrides;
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
  codeLineHash?: string | null;
  ruleKey?: string | null;
  confidence?: FindingConfidence | null;
  decisionBasis?: "verified_model" | "deterministic" | "unverified_model" | "legacy" | null;
  externalCommentId?: string | null;
  threadNodeId?: string | null;
};
export type RepoRule = {
  kind: "convention" | "suppression";
  patternKey: string;
  ruleText: string;
  hitCount: number;
  pathGlobs?: string[];
};
export type PrMemoryContext = {
  prFindings: RememberedFinding[];
  repoRules: RepoRule[];
  inventoryComplete?: boolean;
};
export type RepoToolErrorCode =
  | "invalid_arguments"
  | "unknown_tool"
  | "denied"
  | "budget_exhausted"
  | "not_found"
  | "too_large"
  | "rate_limited"
  | "unauthorized"
  | "timeout"
  | "aborted"
  | "internal";

/** Typed gateway/executor failure. Messages are host-authored and never echo raw exceptions. */
export type RepoToolError = {
  ok: false;
  code: RepoToolErrorCode;
  message: string;
  field?: string;
  retryable: boolean;
};

export type RepoToolCompleteness = {
  status: "complete" | "partial" | "unknown";
  reason?: string;
};

export type RepoReadSuccess = {
  ok: true;
  path: string;
  ref: "head" | "base";
  /** Actual immutable ref used for this content. */
  refSha: string;
  /** Identity of the captured content (pinned SHA; per-snapshot nonce for mutable local input). */
  snapshotId: string;
  totalLines: number;
  startLine: number;
  endLine: number;
  rows: Array<{ line: number; text: string }>;
  truncated: boolean;
  clampedLines?: number[];
};

export type RepoSearchSuccess = {
  ok: true;
  items: Array<{ path: string; fragment: string }>;
  completeness: RepoToolCompleteness;
};

export type RepoListSuccess = {
  ok: true;
  path: string;
  ref: "head" | "base";
  refSha: string;
  snapshotId: string;
  entries: Array<{ name: string; path: string; type: "file" | "dir" }>;
  completeness: RepoToolCompleteness;
};

export type RepoReadResult = RepoReadSuccess | RepoToolError;
export type RepoSearchResult = RepoSearchSuccess | RepoToolError;
export type RepoListResult = RepoListSuccess | RepoToolError;

export interface RepoToolGateway {
  readFile(
    path: string,
    ref: "head" | "base",
    startLine?: number,
    endLine?: number,
    signal?: AbortSignal,
  ): Promise<RepoReadResult>;
  searchCode(
    query: string,
    pathPrefix?: string,
    signal?: AbortSignal,
  ): Promise<RepoSearchResult>;
  listDirectory(
    path: string,
    ref: "head" | "base",
    signal?: AbortSignal,
  ): Promise<RepoListResult>;
}
export type BundleCheckpoint = {
  bundleIndex: number;
  headSha: string;
  bundleKey: string;
  body: string;
  findings: Finding[];
  partial: boolean;
  usage: ModelUsage | null;
  toolEvidence: string[];
  evidenceManifest?: CheckpointEvidenceManifest;
};
export interface BundleCheckpointStore {
  load(runId: string, headSha: string): Promise<BundleCheckpoint[]>;
  save(checkpoint: BundleCheckpoint): Promise<void>;
}
export type Snapshot = {
  headSha: string;
  baseSha: string;
  /** Content-bound snapshot identity for dirty/staged checkouts; matches headSha on immutable commits. */
  snapshotContentId?: string;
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
  ciFailures?: CiFailureContext[];
  linkedIssues?: LinkedIssue[];
  repoPolicy?: RepoPolicy;
  memory?: PrMemoryContext;
  repoTools?: RepoToolGateway;
  checkpoints?: BundleCheckpointStore;
  usageJournal?: UsageJournalSink;
  /** Prior known + uncertain hold microdollars incurred in earlier attempts of this run. */
  priorUsageMicros?: string;
  /** Number of non-released optional calls (`compact`, `join`) recorded in earlier attempts. */
  priorOptionalCallsUsed?: number;
  /** Attempt IDs already recorded in the durable usage journal for this run. */
  priorAttemptIds?: string[];
  /** False when the durable usage journal could not be loaded cleanly before generation. */
  usageAccountingComplete?: boolean;
  externalAlerts?: ExternalStaticAlert[];
  trace?: (event: string, payload: Record<string, unknown>) => void;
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
export type BotReviewThread = {
  threadNodeId: string;
  commentId: string | null;
  path: string;
  line: number | null;
  isResolved: boolean;
  body: string;
};
export type ReviewThreadUpdate = {
  action: string;
  sourceHost: string;
  installationId: number;
  owner: string;
  repository: string;
  prNumber: number;
  threadNodeId: string | null;
  commentId: string | null;
  actorLogin: string;
  isBotActor: boolean;
};
export type CheckAnnotation = {
  path: string;
  start_line: number;
  end_line: number;
  annotation_level: "failure" | "warning" | "notice";
  message: string;
  title?: string;
};
export type CheckRunOutcome = {
  conclusion: "success" | "failure" | "neutral" | "cancelled";
  title: string;
  summary: string;
  annotations?: CheckAnnotation[];
};
export type { UsageEvent, UsageJournalSink };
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
  ): Promise<string | void>;
  dismissReview?(run: Run, reviewId: string, message: string, signal: AbortSignal): Promise<void>;
  listBotReviewThreads?(run: Run, signal: AbortSignal): Promise<BotReviewThread[]>;
  resolveReviewThreads?(
    run: Run,
    findings: readonly RememberedFinding[],
    signal: AbortSignal,
  ): Promise<number>;
}
export interface GenerationGateway {
  generate(run: Run, snapshot: Snapshot, signal: AbortSignal): Promise<GeneratedOutput>;
}
export interface MemoryGateway {
  loadContext(
    run: Run,
    changedFiles?: readonly Pick<SnapshotFile, "path">[],
  ): Promise<PrMemoryContext>;
  recordReview(
    run: Run,
    headSha: string,
    findings: Finding[],
    changedFiles: Pick<
      SnapshotFile,
      "path" | "changedLines" | "hunkRightLines" | "patch" | "previousPath"
    >[],
  ): Promise<{ resolvedCount: number; resolvedFindings?: RememberedFinding[] }>;
  linkFindingThread?(
    run: Run,
    path: string,
    line: number,
    externalCommentId: string | null,
    threadNodeId: string | null,
  ): Promise<void>;
  syncReviewThread?(update: ReviewThreadUpdate): Promise<{ updated: boolean }>;
  applyFeedback(run: Run): Promise<{ handled: boolean; responseBody?: string }>;
}
export type RuntimeDependencies = {
  scm: ScmGateway;
  generation: GenerationGateway;
  memory?: MemoryGateway;
  indexRepos?: () => Promise<void>;
  recordRunEvent?: (
    runId: string,
    event: string,
    payload: Record<string, unknown>,
  ) => Promise<void>;
};
export type OutboxClaim = {
  id: string;
  token: string;
  attempts: number;
  queueJobId: string | null;
};
