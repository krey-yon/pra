import { expect, test } from "vitest";
import { hotWorkReadIndexSql } from "./work-hot-index.ts";

test("hot read index covers work_item_hot_reads, state, and dedupe_key", () => {
  expect(hotWorkReadIndexSql).toContain("work_item_hot_reads");
  expect(hotWorkReadIndexSql).toContain("state");
  expect(hotWorkReadIndexSql).toContain("dedupe_key");
});
