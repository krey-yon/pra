import { expect, test } from "vitest";
import { AppError } from "../../errors/app-error.ts";
import { acceptOpenPullRequest } from "./pull-request-state.ts";

test("open does not throw", () => {
  expect(() => {
    acceptOpenPullRequest("open");
  }).not.toThrow();
});

test("closed throws closed pull request", () => {
  expectClosed("closed");
});

test("merged throws closed pull request", () => {
  expectClosed("merged");
});

function expectClosed(state: string): void {
  const error = errorFromAccept(state);
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "closed_pull_request",
    message: "closed pull request",
  });
}

function errorFromAccept(state: string): unknown {
  try {
    acceptOpenPullRequest(state);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}
