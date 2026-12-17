import {
  parseCheckRunPayload,
  parseCheckSuitePayload,
  type CheckRunPayload,
  type CheckSuitePayload,
} from "../parse/parse-check-payload.ts";
import {
  parseIssueCommentPayload,
  type IssueCommentPayload,
} from "../parse/parse-issue-comment.ts";
import {
  parsePullRequestReviewCommentPayload,
  type PullRequestReviewCommentPayload,
} from "../parse/parse-pull-request-review-comment.ts";
import {
  parsePullRequestReviewThreadPayload,
  type PullRequestReviewThreadPayload,
} from "../parse/parse-pull-request-review-thread.ts";
import {
  parsePullRequestReviewPayload,
  type PullRequestReviewPayload,
} from "../parse/parse-pull-request-review.ts";
import { parsePullRequestPayload, type PullRequestPayload } from "../parse/parse-pull-request.ts";
import {
  parseStatusPayload,
  parseWorkflowRunPayload,
  type StatusPayload,
  type WorkflowRunPayload,
} from "../parse/parse-workflow-status.ts";
import { webhookSignatureMatches } from "./webhook-signature.ts";

export type WebhookDispatch =
  | { kind: "unmatched" }
  | { kind: "ignored"; event: string }
  | { kind: "pull_request"; payload: PullRequestPayload }
  | { kind: "issue_comment"; payload: IssueCommentPayload }
  | { kind: "pull_request_review"; payload: PullRequestReviewPayload }
  | { kind: "pull_request_review_comment"; payload: PullRequestReviewCommentPayload }
  | { kind: "pull_request_review_thread"; payload: PullRequestReviewThreadPayload }
  | { kind: "check_run"; payload: CheckRunPayload }
  | { kind: "check_suite"; payload: CheckSuitePayload }
  | { kind: "workflow_run"; payload: WorkflowRunPayload }
  | { kind: "status"; payload: StatusPayload };

export function dispatchWebhook(input: {
  event: string | undefined;
  signatureHeader: string | undefined;
  rawBody: Buffer;
  secret: string;
}): WebhookDispatch {
  if (
    input.signatureHeader === undefined ||
    !webhookSignatureMatches(input.rawBody, input.signatureHeader, input.secret)
  ) {
    return { kind: "unmatched" };
  }
  switch (input.event) {
    case "pull_request":
      return { kind: "pull_request", payload: parsePullRequestPayload(input.rawBody) };
    case "issue_comment":
      return { kind: "issue_comment", payload: parseIssueCommentPayload(input.rawBody) };
    case "pull_request_review":
      return {
        kind: "pull_request_review",
        payload: parsePullRequestReviewPayload(input.rawBody),
      };
    case "pull_request_review_comment":
      return {
        kind: "pull_request_review_comment",
        payload: parsePullRequestReviewCommentPayload(input.rawBody),
      };
    case "pull_request_review_thread":
      return {
        kind: "pull_request_review_thread",
        payload: parsePullRequestReviewThreadPayload(input.rawBody),
      };
    case "check_run":
      return { kind: "check_run", payload: parseCheckRunPayload(input.rawBody) };
    case "check_suite":
      return { kind: "check_suite", payload: parseCheckSuitePayload(input.rawBody) };
    case "workflow_run":
      return { kind: "workflow_run", payload: parseWorkflowRunPayload(input.rawBody) };
    case "status":
      return { kind: "status", payload: parseStatusPayload(input.rawBody) };
    case undefined:
      return { kind: "ignored", event: "" };
    default:
      return { kind: "ignored", event: input.event };
  }
}
