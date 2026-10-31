import { expect, test } from "vitest";
import { workRetentionIndexSql } from "./work-retention-index.ts";

test("retention index covers work_item_retention, state, and heartbeat_ms", () => {
  expect(workRetentionIndexSql).toContain("work_item_retention");
  expect(workRetentionIndexSql).toContain("state");
  expect(workRetentionIndexSql).toContain("heartbeat_ms");
});
