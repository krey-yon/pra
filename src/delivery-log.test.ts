import { expect, test } from "vitest";
import { createDeliveryLog } from "./delivery-log.ts";
import type { WebhookDelivery } from "./webhook-delivery.ts";

test("two saves of the same delivery call onInsert once and the second result is duplicate", () => {
  const inserted: WebhookDelivery[] = [];
  const log = createDeliveryLog((delivery) => {
    inserted.push(delivery);
  });
  const delivery: WebhookDelivery = {
    deliveryId: "d1",
    event: "pull_request",
    bodySha256: "abc",
  };
  expect(log.save(delivery)).toBe("inserted");
  expect(log.save(delivery)).toBe("duplicate");
  expect(inserted).toEqual([delivery]);
});
