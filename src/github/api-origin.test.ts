import { expect, test } from "vitest";
import { DEFAULT_GITHUB_API_ORIGIN, resolveGithubApiOrigin } from "./api-origin.ts";

test("resolveGithubApiOrigin defaults to api.github.com and normalizes GHES origins", () => {
  expect(resolveGithubApiOrigin({})).toBe(DEFAULT_GITHUB_API_ORIGIN);
  expect(resolveGithubApiOrigin({ GITHUB_API_URL: "https://ghe.example.com/api/v3///" })).toBe(
    "https://ghe.example.com/api/v3",
  );
  expect(
    resolveGithubApiOrigin({ STRIVON_GITHUB_API_URL: "https://api.github.com/" }),
  ).toBe("https://api.github.com");
});

test("resolveGithubApiOrigin rejects non-HTTPS, credentials, queries, fragments, and metadata hosts", () => {
  for (const invalid of [
    "http://ghe.example.com/api/v3",
    "https://user:pass@ghe.example.com/api/v3",
    "https://ghe.example.com/api/v3?token=1",
    "https://ghe.example.com/api/v3#frag",
    "https://169.254.169.254/latest",
    "https://metadata.google.internal/computeMetadata/v1",
    "not-a-url",
  ]) {
    expect(() => resolveGithubApiOrigin({ GITHUB_API_URL: invalid })).toThrow();
  }
});
