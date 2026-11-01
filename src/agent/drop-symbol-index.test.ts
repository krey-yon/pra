import { expect, test } from "vitest";
import { dropSymbolIndexSql } from "./drop-symbol-index.ts";

test("the retired symbol index table is dropped", () => {
  expect(dropSymbolIndexSql).toContain("drop table");
  expect(dropSymbolIndexSql).toContain("symbol_index");
});
