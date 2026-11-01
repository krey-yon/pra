import { AppError } from "../../errors/app-error.ts";
import type { WebhookDelivery } from "./webhook-delivery.ts";

export type DeliverySave = "inserted" | "duplicate";

export function createDeliveryLog(onInsert: (delivery: WebhookDelivery) => void): {
  save: (delivery: WebhookDelivery) => DeliverySave;
} {
  const stored = new Map<string, string>();
  return {
    save(delivery: WebhookDelivery): DeliverySave {
      const previous = stored.get(delivery.deliveryId);
      if (previous === delivery.bodySha256) {
        return "duplicate";
      }
      if (previous !== undefined) {
        throw new AppError("delivery_replay", "delivery replay");
      }
      stored.set(delivery.deliveryId, delivery.bodySha256);
      onInsert(delivery);
      return "inserted";
    },
  };
}
