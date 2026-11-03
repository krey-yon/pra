import { docsOnlyPath } from "./docs-only.ts";
import { publishInlineComment } from "./inline-comment.ts";
import { publishSummaryComment } from "./publish-summary.ts";
import { setCheckFromFindings } from "./check-from-findings.ts";
import { publishWithIntent } from "../lease/resume-intent.ts";
import { fenceGithubWrite } from "../lease/write-fence.ts";

export type ReviewExecutorInput = {
  workItemId: string;
  pullRequestKey: string;
  holderId: string;
  epoch: number;
  paths: readonly string[];
  findings: readonly { path: string; line: number; body: string; fingerprint: string }[];
  changedLinesByPath: Readonly<Record<string, readonly number[]>>;
};

export type ReviewExecutorResult = {
  path: "short" | "full";
  publishedInline: number;
  summaryBody: string;
  check: "success" | "neutral" | "failure";
  stopped: boolean;
};

export async function runReviewExecutor(
  input: ReviewExecutorInput,
  send: (body: string) => Promise<"ok" | "unknown">,
): Promise<ReviewExecutorResult> {
  const path = docsOnlyPath(input.paths);
  if (path === "short") {
    const summary = publishSummaryComment({ findings: ["Docs-only change."] });
    return {
      path,
      publishedInline: 0,
      summaryBody: summary.body,
      check: "success",
      stopped: false,
    };
  }
  const fenced = fenceGithubWrite({
    pullRequestKey: input.pullRequestKey,
    holderId: input.holderId,
    epoch: input.epoch,
    body: "review",
  });
  if (fenced === null) {
    return {
      path,
      publishedInline: 0,
      summaryBody: "",
      check: "neutral",
      stopped: true,
    };
  }
  let publishedInline = 0;
  for (const finding of input.findings) {
    const lines = input.changedLinesByPath[finding.path] ?? [];
    const comment = publishInlineComment(finding.path, finding.line, finding.body, lines);
    if (comment === null) {
      continue;
    }
    const result = await publishWithIntent({
      operationKey: `inline:${finding.fingerprint}`,
      workItemId: input.workItemId,
      body: comment.body,
      send,
    });
    if (result.sent || result.intent.status === "accepted") {
      publishedInline += 1;
    }
  }
  const summary = publishSummaryComment({
    findings: input.findings.map((finding) => finding.body),
  });
  await publishWithIntent({
    operationKey: `summary:${input.workItemId}`,
    workItemId: input.workItemId,
    body: summary.body,
    send,
  });
  return {
    path,
    publishedInline,
    summaryBody: summary.body,
    check: setCheckFromFindings({
      publishedCount: publishedInline,
      earlierFindingsLoadable: true,
    }),
    stopped: false,
  };
}
