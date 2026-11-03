import { beforeEach, expect, test } from "vitest";
import { clearPublishIntents, markPublishUnknown, recordPublishIntent } from "./publish-intent.ts";
import { publishWithIntent } from "./resume-intent.ts";

beforeEach(() => {
  clearPublishIntents();
});

test("a resumed intent does not post twice", async () => {
  recordPublishIntent({
    operationKey: "inline:1",
    workItemId: "work-1",
    body: "finding",
  });
  markPublishUnknown("inline:1");
  let sends = 0;
  const first = await publishWithIntent({
    operationKey: "inline:1",
    workItemId: "work-1",
    body: "finding",
    send: async () => {
      sends += 1;
      return "ok";
    },
  });
  const second = await publishWithIntent({
    operationKey: "inline:1",
    workItemId: "work-1",
    body: "finding",
    send: async () => {
      sends += 1;
      return "ok";
    },
  });
  expect(first.intent.status).toBe("accepted");
  expect(second.sent).toBe(false);
  expect(sends).toBe(1);
});
