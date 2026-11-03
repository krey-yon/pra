export type ReviewMode = "manual" | "auto" | "approval";
export type ForkTrust = "trusted" | "untrusted";

export function shouldStartReviewOnOpen(input: {
  mode: ReviewMode;
  fork: ForkTrust;
  approved: boolean;
}): "start" | "hold" | "skip" {
  if (input.mode === "manual") {
    return "skip";
  }
  if (input.fork === "untrusted" && !input.approved) {
    return "hold";
  }
  if (input.mode === "approval" && !input.approved && input.fork === "trusted") {
    return "hold";
  }
  return "start";
}
