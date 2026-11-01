import { expect, test } from "vitest";
import { createEvidenceLedger } from "./evidence-ledger.ts";
test("keeps evidence for a run", () => {
  const ledger = createEvidenceLedger();
  ledger.add({ path: "a.ts", note: "read the lock" });
  expect(ledger.entries()).toEqual([{ path: "a.ts", note: "read the lock" }]);
});
