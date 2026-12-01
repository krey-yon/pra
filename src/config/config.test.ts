import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { loadConfig } from "./config.ts";

function environment(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    DATABASE_URL: "postgresql://fixture:fixture@localhost:5432/fixture",
    WEBHOOK_SECRET: "test-only-webhook-secret",
    ...overrides,
  };
}

test("configuration reads the supplied environment and disables unfinished features", () => {
  const config = loadConfig(environment());
  expect(config).toMatchObject({
    role: "web",
    port: 7224,
    featureReview: "approval",
    featureReviewCadence: "once",
    featureDescribe: "auto",
    featureAsk: "manual",
    featureTriage: "off",
    featureVerification: "off",
    featureTitleRewrite: false,
    webhookSecret: "test-only-webhook-secret",
  });
});

test.each([
  { FEATURE_REVIEW: "off" },
  { FEATURE_REVIEW_CADENCE: "always" },
  { FEATURE_REVIEW: "manual", FEATURE_REVIEW_CADENCE: "every_push" },
  { FEATURE_DESCRIBE: "always" },
  { FEATURE_ASK: "auto" },
  { FEATURE_TRIAGE: "auto" },
  { FEATURE_VERIFICATION: "always" },
  { FEATURE_TITLE_REWRITE: "yes" },
])("rejects invalid feature combinations: %j", (flags) => {
  let error: unknown;
  try {
    loadConfig(environment(flags));
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({ code: "invalid_feature_flag", message: "invalid feature flag" });
});

test.each(["1", "7224", "65535"])("accepts valid PORT=%s", (port) => {
  expect(loadConfig(environment({ PORT: port })).port).toBe(Number(port));
});

test.each(["", "0", "-1", "65536", "1.5", "1e3", " 7224", "7224x", "999999999999999999"])(
  "rejects invalid PORT without silently falling back: %s",
  (port) => expect(() => loadConfig(environment({ PORT: port }))).toThrow("invalid PORT"),
);

test("unknown roles fail rather than starting a web process", () => {
  expect(() => loadConfig(environment({ ROLE: "accidental-secret-value" }))).toThrow(
    "invalid ROLE",
  );
});

test("database connection configuration has no credential default", () => {
  expect(() => loadConfig({ WEBHOOK_SECRET: "test-webhook" })).toThrow("DATABASE_URL");
});

test.each([
  "https://example.com/db",
  "postgres://",
  "postgres://localhost",
  "postgres://localhost/db#fragment",
  "postgres://local\nhost/db",
  " postgres://localhost/db",
  "",
])("rejects invalid database URL without exposing it", (url) => {
  expect(() => loadConfig(environment({ DATABASE_URL: url }))).toThrow(AppError);
  try {
    loadConfig(environment({ DATABASE_URL: url }));
  } catch (error) {
    expect((error as Error).message).not.toContain("example.com");
    expect((error as Error).message).not.toContain("fragment");
  }
});

test("both PostgreSQL URL protocols are accepted", () => {
  for (const protocol of ["postgres", "postgresql"]) {
    const url = `${protocol}://fixture:fixture@localhost:5432/fixture`;
    expect(loadConfig(environment({ DATABASE_URL: url })).databaseUrl).toBe(url);
  }
});

test("web requires webhook secret; worker does not; all requires webhook secret", () => {
  expect(() => loadConfig(environment({ WEBHOOK_SECRET: undefined }))).toThrow("WEBHOOK_SECRET");
  expect(
    loadConfig(environment({ ROLE: "worker", WEBHOOK_SECRET: undefined })).webhookSecret,
  ).toBeUndefined();
  expect(() => loadConfig(environment({ ROLE: "all", WEBHOOK_SECRET: undefined }))).toThrow(
    "WEBHOOK_SECRET",
  );
  expect(loadConfig(environment({ ROLE: "all" })).role).toBe("all");
});

test("AUTO_MIGRATE accepts true/false and rejects invalid values", () => {
  expect(loadConfig(environment()).autoMigrate).toBe(false);
  expect(loadConfig(environment({ AUTO_MIGRATE: "false" })).autoMigrate).toBe(false);
  expect(loadConfig(environment({ AUTO_MIGRATE: "true" })).autoMigrate).toBe(true);
  expect(() => loadConfig(environment({ AUTO_MIGRATE: "yes" }))).toThrow("invalid AUTO_MIGRATE");
});

test("configuration errors never expose a malformed URL or secret value", () => {
  const secret = "private-value-not-for-errors";
  try {
    loadConfig(environment({ DATABASE_URL: `https://user:${secret}@example.com/db` }));
    throw new Error("expected invalid config");
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as Error).message).not.toContain(secret);
    expect((error as Error).message).not.toContain("example.com");
  }
});
