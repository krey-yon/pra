import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { loadConfig } from "./config.ts";

test("loadConfig throws when FEATURE_REVIEW=off", () => {
  const previousFeatureReview = process.env.FEATURE_REVIEW;
  process.env.FEATURE_REVIEW = "off";
  try {
    expect(() => {
      loadConfig();
    }).toThrow(/^invalid feature flag$/);
    expect(errorFromLoadConfig()).toMatchObject({
      name: "AppError",
      code: "invalid_feature_flag",
    });
    expect(errorFromLoadConfig()).toBeInstanceOf(AppError);
  } finally {
    restoreFeatureReview(previousFeatureReview);
  }
});

test("loadConfig throws when FEATURE_REVIEW_CADENCE=always", () => {
  const previousFeatureReviewCadence = process.env.FEATURE_REVIEW_CADENCE;
  process.env.FEATURE_REVIEW_CADENCE = "always";
  try {
    expectInvalidFeatureFlag();
  } finally {
    restoreEnv("FEATURE_REVIEW_CADENCE", previousFeatureReviewCadence);
  }
});

test("loadConfig throws when FEATURE_REVIEW=manual and FEATURE_REVIEW_CADENCE=every_push", () => {
  const previousFeatureReview = process.env.FEATURE_REVIEW;
  const previousFeatureReviewCadence = process.env.FEATURE_REVIEW_CADENCE;
  process.env.FEATURE_REVIEW = "manual";
  process.env.FEATURE_REVIEW_CADENCE = "every_push";
  try {
    expectInvalidFeatureFlag();
  } finally {
    restoreEnv("FEATURE_REVIEW", previousFeatureReview);
    restoreEnv("FEATURE_REVIEW_CADENCE", previousFeatureReviewCadence);
  }
});

test("loadConfig throws when FEATURE_DESCRIBE=always", () => {
  const previousFeatureDescribe = process.env.FEATURE_DESCRIBE;
  process.env.FEATURE_DESCRIBE = "always";
  try {
    expectInvalidFeatureFlag();
  } finally {
    restoreEnv("FEATURE_DESCRIBE", previousFeatureDescribe);
  }
});

test("loadConfig throws when FEATURE_ASK=auto", () => {
  const previousFeatureAsk = process.env.FEATURE_ASK;
  process.env.FEATURE_ASK = "auto";
  try {
    expectInvalidFeatureFlag();
  } finally {
    restoreEnv("FEATURE_ASK", previousFeatureAsk);
  }
});

test("loadConfig throws when FEATURE_TRIAGE=auto", () => {
  const previousFeatureTriage = process.env.FEATURE_TRIAGE;
  process.env.FEATURE_TRIAGE = "auto";
  try {
    expectInvalidFeatureFlag();
  } finally {
    restoreEnv("FEATURE_TRIAGE", previousFeatureTriage);
  }
});

test("loadConfig throws when FEATURE_VERIFICATION=always", () => {
  const previousFeatureVerification = process.env.FEATURE_VERIFICATION;
  process.env.FEATURE_VERIFICATION = "always";
  try {
    expectInvalidFeatureFlag();
  } finally {
    restoreEnv("FEATURE_VERIFICATION", previousFeatureVerification);
  }
});

test("loadConfig throws when FEATURE_TITLE_REWRITE=yes", () => {
  const previousFeatureTitleRewrite = process.env.FEATURE_TITLE_REWRITE;
  process.env.FEATURE_TITLE_REWRITE = "yes";
  try {
    expectInvalidFeatureFlag();
  } finally {
    restoreEnv("FEATURE_TITLE_REWRITE", previousFeatureTitleRewrite);
  }
});

function expectInvalidFeatureFlag(): void {
  const error = errorFromLoadConfig();
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "invalid_feature_flag",
    message: "invalid feature flag",
  });
}

function errorFromLoadConfig(): unknown {
  try {
    loadConfig();
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

function restoreFeatureReview(previousFeatureReview: string | undefined): void {
  restoreEnv("FEATURE_REVIEW", previousFeatureReview);
}

function restoreEnv(name: FeatureFlagEnv, previous: string | undefined): void {
  if (previous === undefined) {
    delete process.env[name];
    return;
  }
  process.env[name] = previous;
}

type FeatureFlagEnv =
  | "FEATURE_REVIEW"
  | "FEATURE_REVIEW_CADENCE"
  | "FEATURE_DESCRIBE"
  | "FEATURE_ASK"
  | "FEATURE_TRIAGE"
  | "FEATURE_VERIFICATION"
  | "FEATURE_TITLE_REWRITE";
