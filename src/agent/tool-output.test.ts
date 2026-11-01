import { expect, test } from "vitest";
import { capToolOutput } from "./tool-output.ts";

test("caps tool output at the byte limit", () => {
  expect(capToolOutput("abcdef", 3)).toBe("abc");
});
