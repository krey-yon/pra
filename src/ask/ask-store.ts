export type AskPublishRecord = {
  commentId: string;
  replyBody: string;
};

export type AskQuotaReceipt = {
  commentId: string;
  charged: boolean;
};

const publishes = new Map<string, AskPublishRecord>();
const receipts = new Map<string, AskQuotaReceipt>();
let remaining = 10;

export function storeAskPublish(record: AskPublishRecord): AskPublishRecord {
  const existing = publishes.get(record.commentId);
  if (existing !== undefined) {
    return existing;
  }
  publishes.set(record.commentId, record);
  return record;
}

export function chargeAskQuota(commentId: string): AskQuotaReceipt {
  const existing = receipts.get(commentId);
  if (existing !== undefined) {
    return existing;
  }
  if (remaining <= 0) {
    const refused = { commentId, charged: false };
    receipts.set(commentId, refused);
    return refused;
  }
  remaining -= 1;
  const receipt = { commentId, charged: true };
  receipts.set(commentId, receipt);
  return receipt;
}

export function remainingAskQuota(): number {
  return remaining;
}

export function clearAskStore(): void {
  publishes.clear();
  receipts.clear();
  remaining = 10;
}

export function setAskQuota(value: number): void {
  remaining = value;
}
