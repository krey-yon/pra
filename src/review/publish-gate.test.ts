import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { requireLedgerEvidence } from "./publish-gate.ts";
test("refuses to publish without ledger evidence for the file", () => {
  expect(() => requireLedgerEvidence([{ path: "b.ts", note: "read" }], "a.ts")).toThrow(AppError);
});
