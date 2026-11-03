import { beforeEach, expect, test } from "vitest";
import {
  clearPublishIntents,
  getPublishIntent,
  markPublishAccepted,
  recordPublishIntent,
} from "./publish-intent.ts";

beforeEach(() => {
  clearPublishIntents();
});

test("records the intent before the github call returns", () => {
  const intent = recordPublishIntent({
    operationKey: "summary:1",
    workItemId: "work-1",
    body: "summary body",
  });
  expect(intent.status).toBe("pending");
  expect(getPublishIntent("summary:1")?.body).toBe("summary body");
  markPublishAccepted("summary:1");
  expect(getPublishIntent("summary:1")?.status).toBe("accepted");
});

test("recording the same operation key returns the stored intent", () => {
  recordPublishIntent({
    operationKey: "summary:1",
    workItemId: "work-1",
    body: "first",
  });
  const again = recordPublishIntent({
    operationKey: "summary:1",
    workItemId: "work-1",
    body: "second",
  });
  expect(again.body).toBe("first");
});
