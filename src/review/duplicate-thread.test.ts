import { expect, test } from "vitest";
import { keepOldestThread } from "./duplicate-thread.ts";
test("keeps the oldest thread when two report the same defect", () => {
  const kept = keepOldestThread([
    { defectKey: "a.ts:4", createdAt: 20, commentId: 2 },
    { defectKey: "a.ts:4", createdAt: 10, commentId: 1 },
  ]);
  expect(kept).toEqual([{ defectKey: "a.ts:4", createdAt: 10, commentId: 1 }]);
});
