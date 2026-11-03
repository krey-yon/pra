import { chargeAskQuota, remainingAskQuota } from "./ask-store.ts";

export function acceptAskComment(commentId: string): "accepted" | "refused" {
  const receipt = chargeAskQuota(commentId);
  if (!receipt.charged && remainingAskQuota() <= 0) {
    return "refused";
  }
  return receipt.charged ? "accepted" : "refused";
}
