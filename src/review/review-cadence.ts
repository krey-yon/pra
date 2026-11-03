export type ReviewCadence = "once" | "every_push";
export type FeatureReview = "manual" | "auto" | "approval";

export function shouldReviewPush(input: {
  cadence: ReviewCadence;
  mode: FeatureReview;
  isFirstHead: boolean;
}): boolean {
  if (input.mode === "manual" && input.cadence === "every_push") {
    throw new Error("invalid feature flag");
  }
  if (input.cadence === "once") {
    return input.isFirstHead;
  }
  return true;
}
