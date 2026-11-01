import { expect, test } from "vitest";
import { privateLedger } from "./private-ledger.ts";
test("each specialist gets a private ledger", () => {
  const security = privateLedger("security");
  const quality = privateLedger("quality");
  security.add({ path: "a.ts", note: "read the auth check" });
  expect(quality.entries()).toEqual([]);
  expect(security.entries()).toHaveLength(1);
});
