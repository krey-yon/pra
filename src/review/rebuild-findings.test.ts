import { expect, test } from "vitest";
import { hiddenFindingId } from "./finding-id.ts";
import { rebuildOpenFindings } from "./rebuild-findings.ts";
test("rebuilds open findings from github comments", () => {
  const body = "race " + hiddenFindingId("f1");
  expect(rebuildOpenFindings([{ body }, { body: "thanks" }])).toEqual([{ id: "f1", body }]);
});
