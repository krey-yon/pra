import { AppError } from "../../errors/app-error.ts";

export type PullRequestReviewCommentPayload = {
  action: string;
  installationId: number;
  repositoryFullName: string;
  repositoryOwner: string;
  repositoryName: string;
  pullRequestNumber: number;
  commentId: number;
  commentBody: string;
  commentPath: string;
  commentUserLogin: string;
  senderLogin: string;
  inReplyToId?: number;
  commentLine?: number;
  diffHunk?: string;
};

export function parsePullRequestReviewCommentPayload(
  body: Buffer,
): PullRequestReviewCommentPayload {
  const root = readRecord(parseJson(body.toString("utf8")));
  const installation = readRecord(readProperty(root, "installation"));
  const repository = readRecord(readProperty(root, "repository"));
  const owner = readRecord(readProperty(repository, "owner"));
  const pullRequest = readRecord(readProperty(root, "pull_request"));
  const comment = readRecord(readProperty(root, "comment"));
  const commentUser = readRecord(readProperty(comment, "user"));
  const sender = readRecord(readProperty(root, "sender"));
  const result: PullRequestReviewCommentPayload = {
    action: readNonEmptyString(readProperty(root, "action")),
    installationId: readPositiveInteger(readProperty(installation, "id")),
    repositoryFullName: readNonEmptyString(readProperty(repository, "full_name")),
    repositoryOwner: readNonEmptyString(readProperty(owner, "login")),
    repositoryName: readNonEmptyString(readProperty(repository, "name")),
    pullRequestNumber: readPositiveInteger(readProperty(pullRequest, "number")),
    commentId: readPositiveInteger(readProperty(comment, "id")),
    commentBody: readString(readProperty(comment, "body")),
    commentPath: readNonEmptyString(readProperty(comment, "path")),
    commentUserLogin: readNonEmptyString(readProperty(commentUser, "login")),
    senderLogin: readNonEmptyString(readProperty(sender, "login")),
  };
  if (
    typeof comment.in_reply_to_id === "number" &&
    Number.isSafeInteger(comment.in_reply_to_id) &&
    comment.in_reply_to_id > 0
  ) {
    result.inReplyToId = comment.in_reply_to_id;
  }
  const line =
    typeof comment.line === "number"
      ? comment.line
      : typeof comment.original_line === "number"
        ? comment.original_line
        : undefined;
  if (typeof line === "number" && Number.isSafeInteger(line) && line > 0) {
    result.commentLine = line;
  }
  if (typeof comment.diff_hunk === "string" && comment.diff_hunk.length > 0) {
    result.diffHunk = comment.diff_hunk.slice(0, 8_000);
  }
  return result;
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

function throwInvalidPayload(): never {
  throw new AppError("invalid_payload", "invalid payload");
}
