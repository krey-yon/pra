import { AppError } from "../../errors/app-error.ts";

export type CheckRunPayload = {
  action: string;
  installationId: number;
  repositoryFullName: string;
  checkRunId: number;
  checkRunName: string;
  checkRunStatus: string;
  checkRunConclusion: string | null;
  checkSuiteId: number;
  headSha: string;
};

export type CheckSuitePayload = {
  action: string;
  installationId: number;
  repositoryFullName: string;
  checkSuiteId: number;
  checkSuiteStatus: string;
  checkSuiteConclusion: string | null;
  headSha: string;
};

export function parseCheckRunPayload(body: Buffer): CheckRunPayload {
  const root = readRecord(parseJson(body.toString("utf8")));
  const installation = readRecord(readProperty(root, "installation"));
  const repository = readRecord(readProperty(root, "repository"));
  const checkRun = readRecord(readProperty(root, "check_run"));
  const checkSuite = readRecord(readProperty(checkRun, "check_suite"));
  return {
    action: readNonEmptyString(readProperty(root, "action")),
    installationId: readPositiveInteger(readProperty(installation, "id")),
    repositoryFullName: readNonEmptyString(readProperty(repository, "full_name")),
    checkRunId: readPositiveInteger(readProperty(checkRun, "id")),
    checkRunName: readNonEmptyString(readProperty(checkRun, "name")),
    checkRunStatus: readNonEmptyString(readProperty(checkRun, "status")),
    checkRunConclusion: readNullableNonEmptyString(readProperty(checkRun, "conclusion")),
    checkSuiteId: readPositiveInteger(readProperty(checkSuite, "id")),
    headSha: readNonEmptyString(readProperty(checkRun, "head_sha")),
  };
}

export function parseCheckSuitePayload(body: Buffer): CheckSuitePayload {
  const root = readRecord(parseJson(body.toString("utf8")));
  const installation = readRecord(readProperty(root, "installation"));
  const repository = readRecord(readProperty(root, "repository"));
  const checkSuite = readRecord(readProperty(root, "check_suite"));
  return {
    action: readNonEmptyString(readProperty(root, "action")),
    installationId: readPositiveInteger(readProperty(installation, "id")),
    repositoryFullName: readNonEmptyString(readProperty(repository, "full_name")),
    checkSuiteId: readPositiveInteger(readProperty(checkSuite, "id")),
    checkSuiteStatus: readNonEmptyString(readProperty(checkSuite, "status")),
    checkSuiteConclusion: readNullableNonEmptyString(readProperty(checkSuite, "conclusion")),
    headSha: readNonEmptyString(readProperty(checkSuite, "head_sha")),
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

function readPositiveInteger(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throwInvalidPayload();
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function throwInvalidPayload(): never {
  throw new AppError("invalid_payload", "invalid payload");
}
