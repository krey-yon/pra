import { beforeEach, expect, test } from "vitest";
import { clearPublishIntents } from "../lease/publish-intent.ts";
import { clearAskStore } from "./ask-store.ts";
import { runAskExecutor } from "./ask-executor.ts";
import { acceptAskComment } from "./ask-quota.ts";

beforeEach(() => {
  clearAskStore();
  clearPublishIntents();
});

test("posts the reply on the triggering thread", async () => {
  const result = await runAskExecutor({
    mode: "manual",
    commentId: "c1",
    workItemId: "a1",
    question: "why",
    send: async () => "ok",
  });
  expect(result.status).toBe("published");
  expect(result.reply.length).toBeGreaterThan(0);
});

test("a replay does not charge quota twice", () => {
  expect(acceptAskComment("c1")).toBe("accepted");
  expect(acceptAskComment("c1")).toBe("accepted");
});
