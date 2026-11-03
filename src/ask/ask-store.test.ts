import { beforeEach, expect, test } from "vitest";
import { chargeAskQuota, clearAskStore, storeAskPublish } from "./ask-store.ts";

beforeEach(() => {
  clearAskStore();
});

test("stores an ask publish record", () => {
  expect(storeAskPublish({ commentId: "c1", replyBody: "hi" }).replyBody).toBe("hi");
  expect(chargeAskQuota("c1").charged).toBe(true);
});
