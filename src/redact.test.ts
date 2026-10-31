import { expect, test } from "vitest";
import { redactSecrets } from "./redact.ts";

test("redactSecrets replaces postgres url passwords", () => {
  expect(redactSecrets("postgres://user:password@host")).toBe("postgres://user:redacted@host");
});

test("redactSecrets replaces github tokens", () => {
  expect(redactSecrets("ghp_abc123 github_pat_def456")).toBe("redacted redacted");
});

test("redactSecrets replaces pem blocks", () => {
  const pem = "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----";
  expect(redactSecrets(`before ${pem} after`)).toBe("before redacted after");
});
