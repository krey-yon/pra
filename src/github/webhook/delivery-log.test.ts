import { expect, test } from "vitest";
import { AppError } from "../../errors/app-error.ts";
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

test("a second save with the same delivery id and body hash bbb throws delivery replay", () => {
  const inserted: WebhookDelivery[] = [];
  const log = createDeliveryLog((delivery) => {
    inserted.push(delivery);
  });
  const first: WebhookDelivery = {
    deliveryId: "d1",
    event: "pull_request",
    bodySha256: "aaa",
  };
  expect(log.save(first)).toBe("inserted");
  const error = errorFromSave(log, {
    deliveryId: "d1",
    event: "pull_request",
    bodySha256: "bbb",
  });
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "delivery_replay",
    message: "delivery replay",
  });
  expect(inserted).toEqual([first]);
});

function errorFromSave(
  log: ReturnType<typeof createDeliveryLog>,
  delivery: WebhookDelivery,
): unknown {
  try {
    log.save(delivery);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}
