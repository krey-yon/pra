import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { requireFindingOnPatch } from "./finding-line.ts";
test("rejects a finding whose line is outside the patch", () => {
  expect(() => requireFindingOnPatch({ path: "a.ts", line: 9, body: "race", severity: "high" }, [{ path: "a.ts", lines: [4] }])).toThrow(AppError);
});
