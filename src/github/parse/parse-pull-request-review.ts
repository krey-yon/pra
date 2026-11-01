import { AppError } from "../../errors/app-error.ts";

export type PullRequestReviewPayload = {
  action: string;
  installationId: number;
  repositoryFullName: string;
  repositoryOwner: string;
  repositoryName: string;
  pullRequestNumber: number;
  reviewId: number;
  reviewState: string;
  reviewBody: string;
  reviewUserLogin: string;
  senderLogin: string;
};

export function parsePullRequestReviewPayload(body: Buffer): PullRequestReviewPayload {
  const root = readRecord(parseJson(body.toString("utf8")));
  const installation = readRecord(readProperty(root, "installation"));
  const repository = readRecord(readProperty(root, "repository"));
  const owner = readRecord(readProperty(repository, "owner"));
  const pullRequest = readRecord(readProperty(root, "pull_request"));
  const review = readRecord(readProperty(root, "review"));
  const reviewUser = readRecord(readProperty(review, "user"));
  const sender = readRecord(readProperty(root, "sender"));
  return {
    action: readNonEmptyString(readProperty(root, "action")),
    installationId: readPositiveInteger(readProperty(installation, "id")),
    repositoryFullName: readNonEmptyString(readProperty(repository, "full_name")),
    repositoryOwner: readNonEmptyString(readProperty(owner, "login")),
    repositoryName: readNonEmptyString(readProperty(repository, "name")),
    pullRequestNumber: readPositiveInteger(readProperty(pullRequest, "number")),
    reviewId: readPositiveInteger(readProperty(review, "id")),
    reviewState: readNonEmptyString(readProperty(review, "state")),
    reviewBody: readString(readProperty(review, "body")),
    reviewUserLogin: readNonEmptyString(readProperty(reviewUser, "login")),
    senderLogin: readNonEmptyString(readProperty(sender, "login")),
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
