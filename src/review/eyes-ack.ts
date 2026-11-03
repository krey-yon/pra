export function ackReviewWithEyes(alreadyAcked: boolean): "eyes" | "skip" {
  return alreadyAcked ? "skip" : "eyes";
}
