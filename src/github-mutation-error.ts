export type GithubMutationFailure =
  | "not_found"
  | "forbidden"
  | "validation"
  | "rate_limit"
  | "unavailable"
  | "unknown";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readStatus(error: Record<string, unknown>): number | undefined {
  const status = error.status;
  if (typeof status === "number" && Number.isFinite(status)) {
    return status;
  }
  return undefined;
}

function readResponseHeaders(error: Record<string, unknown>): Record<string, unknown> | undefined {
  const response = error.response;
  if (!isRecord(response)) {
    return undefined;
  }
  const headers = response.headers;
  if (!isRecord(headers)) {
    return undefined;
  }
  return headers;
}

function readHeader(headers: Record<string, unknown>, name: string): unknown {
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted) {
      return headers[key];
    }
  }
  return undefined;
}

function isForbiddenRateLimit(headers: Record<string, unknown>): boolean {
  const retryAfter = readHeader(headers, "retry-after");
  if (retryAfter) {
    return true;
  }
  return readHeader(headers, "x-ratelimit-remaining") === "0";
}

export function classifyGithubMutationError(error: unknown): GithubMutationFailure {
  if (!isRecord(error)) {
    return "unknown";
  }
  const status = readStatus(error);
  if (status === 404) {
    return "not_found";
  }
  if (status === 422) {
    return "validation";
  }
  if (status === 429) {
    return "rate_limit";
  }
  if (status === 403) {
    const headers = readResponseHeaders(error);
    if (headers !== undefined && isForbiddenRateLimit(headers)) {
      return "rate_limit";
    }
    return "forbidden";
  }
  if (status !== undefined && status >= 500) {
    return "unavailable";
  }
  return "unknown";
}
