import { expect, test } from "vitest";
import { AppError } from "./app-error.ts";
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

function errorFromLoadConfig(): unknown {
  try {
    loadConfig();
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

function restoreFeatureReview(previousFeatureReview: string | undefined): void {
  if (previousFeatureReview === undefined) {
    delete process.env.FEATURE_REVIEW;
    return;
  }
  process.env.FEATURE_REVIEW = previousFeatureReview;
}
