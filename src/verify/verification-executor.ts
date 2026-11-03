import { publishWithIntent } from "../lease/resume-intent.ts";
import { fenceGithubWrite } from "../lease/write-fence.ts";
import {
  recheckOpenFindings,
  skipVerificationWhenEmpty,
  type OpenFinding,
} from "./recheck-findings.ts";
import {
  editVerificationStub,
  finishOlderHeadVerification,
  publishVerificationFailure,
} from "./verification-run.ts";
export async function runVerificationExecutor(input: {
  mode: "off" | "manual" | "auto";
  workItemId: string;
  pullRequestKey: string;
  holderId: string;
  epoch: number;
  headMatches: boolean;
  findings: readonly OpenFinding[];
  send: (body: string) => Promise<"ok" | "unknown">;
}): Promise<{ status: "skipped" | "stopped" | "done"; outcome: string }> {
  if (input.mode === "off") {
    return { status: "skipped", outcome: "off" };
  }
  if (skipVerificationWhenEmpty(input.findings.length)) {
    return { status: "skipped", outcome: "empty" };
  }
  const fenced = fenceGithubWrite({
    pullRequestKey: input.pullRequestKey,
    holderId: input.holderId,
    epoch: input.epoch,
    body: "verify",
  });
  if (fenced === null) {
    return { status: "stopped", outcome: "lease_lost" };
  }
  const rechecked = recheckOpenFindings(input.findings);
  const outcome = finishOlderHeadVerification(input.headMatches);
  const stub = editVerificationStub("verification", outcome);
  if (rechecked.remaining.length > 0) {
    publishVerificationFailure("verify-signal", "open findings remain");
  }
  await publishWithIntent({
    operationKey: `verify:${input.workItemId}`,
    workItemId: input.workItemId,
    body: stub,
    send: input.send,
  });
  return { status: "done", outcome };
}
