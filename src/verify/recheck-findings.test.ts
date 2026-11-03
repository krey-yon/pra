import { expect, test } from "vitest";
import {
  recheckOpenFindings,
  resolveFixedQuietly,
  skipVerificationWhenEmpty,
} from "./recheck-findings.ts";

test("rechecks an open finding against the current head", () => {
  const result = recheckOpenFindings([
    { id: "1", fingerprint: "a", stillPresent: false },
    { id: "2", fingerprint: "b", stillPresent: true },
  ]);
  expect(result.resolved).toEqual(["1"]);
  expect(resolveFixedQuietly(result.resolved)).toEqual(["1"]);
  expect(skipVerificationWhenEmpty(0)).toBe(true);
});
