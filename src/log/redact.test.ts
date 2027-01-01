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

test("redactSecrets replaces provider API keys, slack/stripe/google keys, and postgresql URLs", () => {
  expect(redactSecrets("postgresql://svc:supersecret@db:5432/app")).toBe(
    "postgresql://svc:redacted@db:5432/app",
  );
  expect(redactSecrets("AKIAIOSFODNN7EXAMPLE")).toBe("redacted");
  expect(redactSecrets("sk-ant-api03-abcdefghijklmnop123456")).toBe("redacted");
  expect(redactSecrets("xoxb-1234567890-abcdef")).toBe("redacted");
  expect(redactSecrets("sk_live_1234567890abcdef1234")).toBe("redacted");
  expect(redactSecrets("ghs_tokenValue123456")).toBe("redacted");
});
