import { expect, test } from "vitest";
import { parseAsk, queueAskFromComment } from "./queue-ask.ts";

test("queues an ask from a comment", () => {
  expect(parseAsk("/ask why", "strivon")).toBe("why");
  expect(parseAsk("@strivon how", "strivon")).toBe("how");
  expect(queueAskFromComment("off", "why")).toBe("refuse");
  expect(queueAskFromComment("manual", "why")).toBe("queue");
});
