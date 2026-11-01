import { expect, test } from "vitest";
import { classifyGithubMutationError } from "./github-mutation-error.ts";

test("status 404 is not_found", () => {
  expect(classifyGithubMutationError({ status: 404 })).toBe("not_found");
});

test("status 422 is validation", () => {
  expect(classifyGithubMutationError({ status: 422 })).toBe("validation");
});

test("status 429 is rate_limit", () => {
  expect(classifyGithubMutationError({ status: 429 })).toBe("rate_limit");
});

test("status 403 without rate headers is forbidden", () => {
  expect(classifyGithubMutationError({ status: 403 })).toBe("forbidden");
  expect(
    classifyGithubMutationError({
      status: 403,
      response: { headers: { "x-github-request-id": "abc", "X-RateLimit-Remaining": "1" } },
    }),
  ).toBe("forbidden");
});

test("status 403 with retry-after is rate_limit", () => {
  expect(
    classifyGithubMutationError({
      status: 403,
      response: { headers: { "Retry-After": "30" } },
    }),
  ).toBe("rate_limit");
});

test("status 403 with x-ratelimit-remaining 0 is rate_limit", () => {
  expect(
    classifyGithubMutationError({
      status: 403,
      response: { headers: { "X-RateLimit-Remaining": "0" } },
    }),
  ).toBe("rate_limit");
});

test("status 503 is unavailable", () => {
  expect(classifyGithubMutationError({ status: 503 })).toBe("unavailable");
});

test("a plain Error is unknown", () => {
  expect(classifyGithubMutationError(new Error("failed"))).toBe("unknown");
});

test("a thrown string is unknown", () => {
  expect(classifyGithubMutationError("failed")).toBe("unknown");
});
