import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { AppError } from "../../errors/app-error.ts";
import { recordWebhookDelivery } from "./webhook-delivery.ts";

test("delivery id d1 event pull_request and body abc returns that id event and sha256", () => {
  const delivery = recordWebhookDelivery({
    deliveryId: "d1",
    event: "pull_request",
    rawBody: Buffer.from("abc"),
  });
  expect(delivery).toEqual({
    deliveryId: "d1",
    event: "pull_request",
    bodySha256: createHash("sha256").update(Buffer.from("abc")).digest("hex"),
  });
});

test("empty delivery id throws invalid delivery", () => {
  const error = errorFromRecord({
    deliveryId: "",
    event: "pull_request",
    rawBody: Buffer.from("abc"),
  });
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "invalid_delivery",
    message: "invalid delivery",
  });
});

function errorFromRecord(input: { deliveryId: string; event: string; rawBody: Buffer }): unknown {
  try {
    recordWebhookDelivery(input);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}
