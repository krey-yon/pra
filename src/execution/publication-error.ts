import { AppError } from "../errors/app-error.ts";

/** Raised only before any remote mutation request begins. Never use for a write timeout. */
export class PublicationNotSent extends AppError {
  readonly reason: string;
  constructor(reason = "publication_preflight_failed") {
    super("publication_not_sent", "publication was not sent");
    this.reason = /^[a-z][a-z0-9_]{0,63}$/.test(reason) ? reason : "publication_preflight_failed";
  }
}

/** One bounded remote-write operation. Marker/slot choice is already decided before the request. */
export type PublicationOperation =
  | "review_post"
  | "reply_post"
  | "comment_post"
  | "comment_patch"
  | "pr_body_patch";

/**
 * `never` means the same request cannot become valid by waiting (bad payload, revoked access).
 * `after_interval` means the remote refused the request but a later identical write is safe.
 */
export type PublicationRetry = "never" | "after_interval";

export type PublicationRejectionOutcome = "invalid_payload" | "permission_revoked" | "throttled";

/**
 * A remote refusal that proves the mutation did not happen. Never raised for a timeout,
 * disconnect, 5xx, truncated success body or any other ambiguous outcome: those stay unknown
 * and are resolved by reconciliation, never by an automatic resend.
 */
export class PublicationRejected extends AppError {
  readonly operation: PublicationOperation;
  readonly status: number | null;
  readonly reason: string;
  readonly retry: PublicationRetry;
  readonly retryAfterSeconds: number | null;
  readonly outcome: PublicationRejectionOutcome;

  constructor(input: {
    operation: PublicationOperation;
    status: number | null;
    reason: string;
    retry: PublicationRetry;
    retryAfterSeconds?: number | null;
    outcome: PublicationRejectionOutcome;
  }) {
    super("publication_rejected", "publication was rejected");
    this.operation = input.operation;
    this.status = input.status;
    this.reason = boundedCode(input.reason);
    this.retry = input.retry;
    this.retryAfterSeconds =
      input.retryAfterSeconds !== null &&
      input.retryAfterSeconds !== undefined &&
      Number.isFinite(input.retryAfterSeconds)
        ? Math.min(86_400, Math.max(1, Math.floor(input.retryAfterSeconds)))
        : null;
    this.outcome = input.outcome;
  }
}

/** Transport facts preserved from one non-success HTTP response, before any generic mapping. */
export type ScmFailureFacts = {
  status: number;
  rateLimited: boolean;
  retryAfterSeconds: number | null;
  /** True only when the body proves a structured validation refusal (field + code). */
  validationFailure: boolean;
  validationFields?: readonly string[];
};

/**
 * Explicit operation/status allowlist. Everything not listed stays an unknown outcome so the
 * caller reconciles instead of resending. 422 is accepted only as a proven validation refusal.
 */
export function classifyPublicationRejection(
  operation: PublicationOperation,
  facts: ScmFailureFacts,
): PublicationRejected | null {
  if (facts.status === 429 || (facts.status === 403 && facts.rateLimited)) {
    return new PublicationRejected({
      operation,
      status: facts.status,
      reason: "scm_rate_limit",
      retry: "after_interval",
      retryAfterSeconds: facts.retryAfterSeconds,
      outcome: "throttled",
    });
  }
  if (facts.status === 401) {
    return new PublicationRejected({
      operation,
      status: facts.status,
      reason: "scm_auth",
      retry: "never",
      outcome: "permission_revoked",
    });
  }
  if (facts.status === 403) {
    return new PublicationRejected({
      operation,
      status: facts.status,
      reason: "scm_permission",
      retry: "never",
      outcome: "permission_revoked",
    });
  }
  if (facts.status === 422 && facts.validationFailure) {
    const anchorFields = new Set([
      "line",
      "start_line",
      "side",
      "start_side",
      "position",
      "path",
    ]);
    const invalidAnchor = (facts.validationFields ?? []).some((field) =>
      anchorFields.has(field),
    );
    return new PublicationRejected({
      operation,
      status: facts.status,
      reason: invalidAnchor ? "invalid_anchor" : "validation_failed",
      retry: "never",
      outcome: "invalid_payload",
    });
  }
  return null;
}

function boundedCode(value: string): string {
  return /^[a-z][a-z0-9_]{0,63}$/.test(value) ? value : "publication_rejected";
}
