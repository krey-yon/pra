import { expect, test } from "vitest";
import { AppError } from "../../errors/app-error.ts";
import { parseStatusPayload, parseWorkflowRunPayload } from "./parse-workflow-status.ts";

test("a workflow run payload with one pull request and a null conclusion maps every field", () => {
  const payload = parseWorkflowRunPayload(Buffer.from(JSON.stringify(minimalWorkflowRun())));
  expect(payload).toEqual({
    action: "completed",
    installationId: 11,
    repositoryFullName: "acme/widget",
    workflowRunId: 9,
    workflowRunName: "ci",
    workflowRunStatus: "completed",
    workflowRunConclusion: null,
    headSha: "headsha",
    pullRequestNumbers: [4],
  });
});

test("a status payload with a null description maps every field", () => {
  const payload = parseStatusPayload(Buffer.from(JSON.stringify(minimalStatus())));
  expect(payload).toEqual({
    installationId: 11,
    repositoryFullName: "acme/widget",
    sha: "headsha",
    state: "success",
    context: "ci/tests",
    description: null,
  });
});

test("a status payload missing state throws invalid payload", () => {
  const error = errorFromParse(Buffer.from(JSON.stringify(statusMissingState())));
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "invalid_payload",
    message: "invalid payload",
  });
});

function minimalWorkflowRun(): Record<string, unknown> {
  return {
    action: "completed",
    installation: { id: 11 },
    repository: { full_name: "acme/widget" },
    workflow_run: {
      id: 9,
      name: "ci",
      status: "completed",
      conclusion: null,
      head_sha: "headsha",
      pull_requests: [{ number: 4 }],
    },
  };
}

function minimalStatus(): Record<string, unknown> {
  return {
    installation: { id: 11 },
    repository: { full_name: "acme/widget" },
    sha: "headsha",
    state: "success",
    context: "ci/tests",
    description: null,
  };
}

function statusMissingState(): Record<string, unknown> {
  return {
    installation: { id: 11 },
    repository: { full_name: "acme/widget" },
    sha: "headsha",
    context: "ci/tests",
    description: null,
  };
}

function errorFromParse(body: Buffer): unknown {
  try {
    parseStatusPayload(body);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}
