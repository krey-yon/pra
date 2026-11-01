import { createHash } from "node:crypto";
import { AppError } from "../../errors/app-error.ts";

export type WebhookDelivery = {
  deliveryId: string;
  event: string;
  bodySha256: string;
};

export function recordWebhookDelivery(input: {
  deliveryId: string;
  event: string;
  rawBody: Buffer;
}): WebhookDelivery {
  if (input.deliveryId.length === 0 || input.event.length === 0) {
    throw new AppError("invalid_delivery", "invalid delivery");
  }
  return {
    deliveryId: input.deliveryId,
    event: input.event,
    bodySha256: createHash("sha256").update(input.rawBody).digest("hex"),
  };
}
