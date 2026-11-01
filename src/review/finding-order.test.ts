import { expect, test } from "vitest";
import { sortFindings } from "./finding-order.ts";
test("sorts findings by path then line", () => {
  const sorted = sortFindings([
    { path: "b.ts", line: 2, body: "b", severity: "low" },
    { path: "a.ts", line: 8, body: "a8", severity: "low" },
    { path: "a.ts", line: 3, body: "a3", severity: "low" },
  ]);
  expect(sorted.map((finding) => finding.body)).toEqual(["a3", "a8", "b"]);
});
