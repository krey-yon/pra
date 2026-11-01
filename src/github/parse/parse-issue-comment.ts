import { AppError } from "../../errors/app-error.ts";

export type IssueCommentPayload = {
  action: string;
  installationId: number;
  repositoryFullName: string;
  repositoryOwner: string;
  repositoryName: string;
  issueNumber: number;
  commentId: number;
  commentBody: string;
  commentUserLogin: string;
  senderLogin: string;
  isPullRequest: boolean;
};

export function parseIssueCommentPayload(body: Buffer): IssueCommentPayload {
  const root = readRecord(parseJson(body.toString("utf8")));
  const installation = readRecord(readProperty(root, "installation"));
  const repository = readRecord(readProperty(root, "repository"));
  const owner = readRecord(readProperty(repository, "owner"));
  const issue = readRecord(readProperty(root, "issue"));
  const comment = readRecord(readProperty(root, "comment"));
  const commentUser = readRecord(readProperty(comment, "user"));
  const sender = readRecord(readProperty(root, "sender"));
  return {
    action: readNonEmptyString(readProperty(root, "action")),
    installationId: readPositiveInteger(readProperty(installation, "id")),
    repositoryFullName: readNonEmptyString(readProperty(repository, "full_name")),
    repositoryOwner: readNonEmptyString(readProperty(owner, "login")),
    repositoryName: readNonEmptyString(readProperty(repository, "name")),
    issueNumber: readPositiveInteger(readProperty(issue, "number")),
    commentId: readPositiveInteger(readProperty(comment, "id")),
    commentBody: readString(readProperty(comment, "body")),
    commentUserLogin: readNonEmptyString(readProperty(commentUser, "login")),
    senderLogin: readNonEmptyString(readProperty(sender, "login")),
    isPullRequest: isNonNullObject(readOptionalProperty(issue, "pull_request")),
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

function readOptionalProperty(record: Record<string, unknown>, key: string): unknown {
  if (!Object.hasOwn(record, key)) {
    return undefined;
  }
  return record[key];
}

function readRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throwInvalidPayload();
  }
  return value;
}

function readString(value: unknown): string {
  if (typeof value !== "string") {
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

function readPositiveInteger(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throwInvalidPayload();
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNullObject(value: unknown): boolean {
  return typeof value === "object" && value !== null;
}

function throwInvalidPayload(): never {
  throw new AppError("invalid_payload", "invalid payload");
}
