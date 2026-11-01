import { expect, test } from "vitest";
import { createDeliveryLog } from "./delivery-log.ts";
import { recordWebhookDelivery } from "./webhook-delivery.ts";
import { createWorkItem, type WorkItem } from "../../work/work-item.ts";

test("one delivery inserts one work item", () => {
  const delivery = recordWebhookDelivery({
    deliveryId: "d1",
    event: "pull_request",
    rawBody: Buffer.from("a"),
  });
  const work: WorkItem[] = [];
  const log = createDeliveryLog((delivery) => {
    work.push(
      createWorkItem({
        kind: "review",
        dedupeKey: delivery.deliveryId,
        payload: { event: delivery.event },
      }),
    );
  });
  expect(log.save(delivery)).toBe("inserted");
  expect(work).toHaveLength(1);
  expect(work[0]?.kind).toBe("review");
  expect(work[0]?.dedupeKey).toBe("d1");
});

test("a duplicate delivery does not enqueue", () => {
  const delivery = recordWebhookDelivery({
    deliveryId: "d1",
    event: "pull_request",
    rawBody: Buffer.from("a"),
  });
  const work: WorkItem[] = [];
  const log = createDeliveryLog((delivery) => {
    work.push(
      createWorkItem({
        kind: "review",
        dedupeKey: delivery.deliveryId,
        payload: { event: delivery.event },
      }),
    );
  });
  expect(log.save(delivery)).toBe("inserted");
  expect(log.save(delivery)).toBe("duplicate");
  expect(work).toHaveLength(1);
});
