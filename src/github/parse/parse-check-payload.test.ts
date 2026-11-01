import { expect, test } from "vitest";
import { AppError } from "../../errors/app-error.ts";
import { parseCheckRunPayload, parseCheckSuitePayload } from "./parse-check-payload.ts";

test("a minimal check run payload maps every field", () => {
  const payload = parseCheckRunPayload(Buffer.from(JSON.stringify(minimalCheckRun())));
  expect(payload).toEqual({
    action: "created",
    installationId: 11,
    repositoryFullName: "acme/widget",
    checkRunId: 7,
    checkRunName: "ci",
    checkRunStatus: "queued",
    checkRunConclusion: null,
    checkSuiteId: 3,
    headSha: "headsha",
  });
});

test("a minimal check suite payload maps every field", () => {
  const payload = parseCheckSuitePayload(Buffer.from(JSON.stringify(minimalCheckSuite())));
  expect(payload).toEqual({
    action: "completed",
    installationId: 11,
    repositoryFullName: "acme/widget",
    checkSuiteId: 3,
    checkSuiteStatus: "completed",
    checkSuiteConclusion: "success",
    headSha: "headsha",
  });
});

test("a check run payload missing check_run.name throws invalid payload", () => {
  const error = errorFromParse(Buffer.from(JSON.stringify(checkRunMissingName())));
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "invalid_payload",
    message: "invalid payload",
  });
});

function minimalCheckRun(): Record<string, unknown> {
  return {
    action: "created",
    installation: { id: 11 },
    repository: { full_name: "acme/widget" },
    check_run: {
      id: 7,
      name: "ci",
      status: "queued",
      conclusion: null,
      check_suite: { id: 3 },
      head_sha: "headsha",
    },
  };
}

function minimalCheckSuite(): Record<string, unknown> {
  return {
    action: "completed",
    installation: { id: 11 },
    repository: { full_name: "acme/widget" },
    check_suite: {
      id: 3,
      status: "completed",
      conclusion: "success",
      head_sha: "headsha",
    },
  };
}

function checkRunMissingName(): Record<string, unknown> {
  return {
    action: "created",
    installation: { id: 11 },
    repository: { full_name: "acme/widget" },
    check_run: {
      id: 7,
      status: "queued",
      conclusion: null,
      check_suite: { id: 3 },
      head_sha: "headsha",
    },
  };
}

function errorFromParse(body: Buffer): unknown {
  try {
    parseCheckRunPayload(body);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}
