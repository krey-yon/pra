import { beforeEach, expect, test } from "vitest";
import { clearVerdict, keepFirstVerdict } from "./first-verdict.ts";

beforeEach(() => {
  clearVerdict();
});

test("keeps the first verdict when two finishes race", () => {
  expect(keepFirstVerdict({ workItemId: "a", conclusion: "failure" }).workItemId).toBe("a");
  expect(keepFirstVerdict({ workItemId: "b", conclusion: "success" }).workItemId).toBe("a");
});
