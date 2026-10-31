import { expect, test } from "vitest";
import { loadConfig } from "./config.ts";

test("loadConfig throws when FEATURE_REVIEW=off", () => {
  const previousFeatureReview = process.env.FEATURE_REVIEW;
  process.env.FEATURE_REVIEW = "off";
  try {
    expect(() => {
      loadConfig();
    }).toThrow(/^invalid feature flag$/);
  } finally {
    restoreFeatureReview(previousFeatureReview);
  }
});

function restoreFeatureReview(previousFeatureReview: string | undefined): void {
  if (previousFeatureReview === undefined) {
    delete process.env.FEATURE_REVIEW;
    return;
  }
  process.env.FEATURE_REVIEW = previousFeatureReview;
}
