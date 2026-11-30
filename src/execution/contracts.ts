export type Command = "review" | "describe" | "ask";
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
};
export type Finding = {
  path: string;
  line: number;
  body: string;
  severity: "low" | "medium" | "high";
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
export type GeneratedOutput = {
  body: string;
  findings: Finding[];
  partial: boolean;
  usage: ModelUsage | null;
};
export type Run = RunInput & {
  id: string;
  status: RunStatus;
  headSha: string | null;
  output: GeneratedOutput | null;
  attempts: number;
};
export type RunLease = { run: Run; token: string; fence: number };
export type Snapshot = {
  headSha: string;
  baseSha: string;
  title: string;
  body: string;
  state: "open" | "closed";
  isFork: boolean;
  draft: boolean;
  files: { path: string; patch: string; changedLines: number[] }[];
  partial: boolean;
  trustedInstructions: string;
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
export interface ScmGateway {
  snapshot(run: Run, signal: AbortSignal): Promise<Snapshot>;
  canExecute(run: Run, signal: AbortSignal): Promise<boolean>;
  currentHead(
    run: Run,
    signal: AbortSignal,
  ): Promise<{ headSha: string; open: boolean; isFork: boolean }>;
  publish(run: Run, output: GeneratedOutput, marker: string, signal: AbortSignal): Promise<string>;
  reconcile(run: Run, marker: string, signal: AbortSignal): Promise<Reconciliation>;
}
export interface GenerationGateway {
  generate(run: Run, snapshot: Snapshot, signal: AbortSignal): Promise<GeneratedOutput>;
}
export type RuntimeDependencies = { scm: ScmGateway; generation: GenerationGateway };
export type OutboxClaim = {
  id: string;
  token: string;
  attempts: number;
  queueJobId: string | null;
};
