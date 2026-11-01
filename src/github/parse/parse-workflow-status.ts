import { AppError } from "../../errors/app-error.ts";

export type WorkflowRunPayload = {
  action: string;
  installationId: number;
  repositoryFullName: string;
  workflowRunId: number;
  workflowRunName: string;
  workflowRunStatus: string;
  workflowRunConclusion: string | null;
  headSha: string;
  pullRequestNumbers: number[];
};

export type StatusPayload = {
  installationId: number;
  repositoryFullName: string;
  sha: string;
  state: string;
  context: string;
  description: string | null;
};

export function parseWorkflowRunPayload(body: Buffer): WorkflowRunPayload {
  const root = readRecord(parseJson(body.toString("utf8")));
  const installation = readRecord(readProperty(root, "installation"));
  const repository = readRecord(readProperty(root, "repository"));
  const workflowRun = readRecord(readProperty(root, "workflow_run"));
  return {
    action: readNonEmptyString(readProperty(root, "action")),
    installationId: readPositiveInteger(readProperty(installation, "id")),
    repositoryFullName: readNonEmptyString(readProperty(repository, "full_name")),
    workflowRunId: readPositiveInteger(readProperty(workflowRun, "id")),
    workflowRunName: readNonEmptyString(readProperty(workflowRun, "name")),
    workflowRunStatus: readNonEmptyString(readProperty(workflowRun, "status")),
    workflowRunConclusion: readNullableNonEmptyString(readProperty(workflowRun, "conclusion")),
    headSha: readNonEmptyString(readProperty(workflowRun, "head_sha")),
    pullRequestNumbers: readPullRequestNumbers(readProperty(workflowRun, "pull_requests")),
  };
}

export function parseStatusPayload(body: Buffer): StatusPayload {
  const root = readRecord(parseJson(body.toString("utf8")));
  const installation = readRecord(readProperty(root, "installation"));
  const repository = readRecord(readProperty(root, "repository"));
  return {
    installationId: readPositiveInteger(readProperty(installation, "id")),
    repositoryFullName: readNonEmptyString(readProperty(repository, "full_name")),
    sha: readNonEmptyString(readProperty(root, "sha")),
    state: readNonEmptyString(readProperty(root, "state")),
    context: readNonEmptyString(readProperty(root, "context")),
    description: readNullableString(readProperty(root, "description")),
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throwInvalidPayload();
  }
}

function readProperty(record: Record<string, unknown>, key: string): unknown {
  if (!Object.hasOwn(record, key)) {
    throwInvalidPayload();
  }
  return record[key];
}

function readRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throwInvalidPayload();
  }
  return value;
}

function readNonEmptyString(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    throwInvalidPayload();
  }
  return value;
}

function readNullableNonEmptyString(value: unknown): string | null {
  if (value === null) {
    return null;
  }
  return readNonEmptyString(value);
}

function readNullableString(value: unknown): string | null {
  if (value === null) {
    return null;
  }
  if (typeof value !== "string") {
    throwInvalidPayload();
  }
  return value;
}

function readPositiveInteger(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throwInvalidPayload();
  }
  return value;
}

function readPullRequestNumbers(value: unknown): number[] {
  if (!Array.isArray(value)) {
    throwInvalidPayload();
  }
  const numbers: number[] = [];
  for (const item of value as unknown[]) {
    const pullRequest = readRecord(item);
    numbers.push(readPositiveInteger(readProperty(pullRequest, "number")));
  }
  return numbers;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function throwInvalidPayload(): never {
  throw new AppError("invalid_payload", "invalid payload");
}
