import { AppError } from "../../errors/app-error.ts";

export type PullRequestReviewThreadPayload = {
  action: string;
  installationId: number;
  repositoryOwner: string;
  repositoryName: string;
  pullRequestNumber: number;
  threadId: string;
  isResolved: boolean;
  commentId: number | null;
  commentAuthorLogin: string | null;
  actorLogin: string;
  path: string | null;
  line: number | null;
};

export function parsePullRequestReviewThreadPayload(body: Buffer): PullRequestReviewThreadPayload {
  const root = readRecord(parseJson(body.toString("utf8")));
  const installation = readRecord(readProperty(root, "installation"));
  const repository = readRecord(readProperty(root, "repository"));
  const owner = readRecord(readProperty(repository, "owner"));
  const pullRequest = readRecord(readProperty(root, "pull_request"));
  const thread = readRecord(readProperty(root, "thread"));
  const sender = readRecord(readProperty(root, "sender"));
  const commentsContainer = readOptionalRecord(thread, "comments");
  const commentNodes = commentsContainer ? readOptionalArray(commentsContainer, "nodes") : [];
  const firstComment = commentNodes.length > 0 ? readOptionalRecord(commentNodes[0], "") : null;
  const author = firstComment ? readOptionalRecord(firstComment, "author") : null;
  return {
    action: readNonEmptyString(readProperty(root, "action")),
    installationId: readPositiveInteger(readProperty(installation, "id")),
    repositoryOwner: readNonEmptyString(readProperty(owner, "login")),
    repositoryName: readNonEmptyString(readProperty(repository, "name")),
    pullRequestNumber: readPositiveInteger(readProperty(pullRequest, "number")),
    threadId: readNonEmptyString(readProperty(thread, "id")),
    isResolved:
      typeof thread.is_resolved === "boolean"
        ? thread.is_resolved
        : readNonEmptyString(readProperty(root, "action")) === "resolved",
    commentId:
      firstComment &&
      typeof firstComment.databaseId === "number" &&
      Number.isSafeInteger(firstComment.databaseId) &&
      firstComment.databaseId > 0
        ? firstComment.databaseId
        : null,
    commentAuthorLogin:
      author && typeof author.login === "string" && author.login.length > 0 ? author.login : null,
    actorLogin: readNonEmptyString(readProperty(sender, "login")),
    path:
      typeof thread.path === "string" && thread.path.length > 0 && thread.path.length <= 1000
        ? thread.path
        : null,
    line:
      typeof thread.line === "number" && Number.isSafeInteger(thread.line) && thread.line > 0
        ? thread.line
        : null,
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw invalidPayload();
  }
}

function readProperty(record: Record<string, unknown>, key: string): unknown {
  if (!Object.hasOwn(record, key)) throw invalidPayload();
  return record[key];
}

function readRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw invalidPayload();
  return value;
}

function readOptionalRecord(value: unknown, key: string): Record<string, unknown> | null {
  const target = key ? (isRecord(value) ? value[key] : undefined) : value;
  return isRecord(target) ? target : null;
}

function readOptionalArray(record: Record<string, unknown>, key: string): unknown[] {
  const value = record[key];
  return Array.isArray(value) ? value : [];
}

function readNonEmptyString(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) throw invalidPayload();
  return value;
}

function readPositiveInteger(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0)
    throw invalidPayload();
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalidPayload(): AppError {
  return new AppError("invalid_payload", "invalid payload");
}
