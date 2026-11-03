import { expect, test } from "vitest";
import { mergeManagedBlock, refuseUnsupportedVisual, sanitizeDiagram } from "./merge-body.ts";

test("merges the managed block and keeps the author text", () => {
  const merged = mergeManagedBlock("Author note", "Managed summary");
  expect(merged).toContain("Author note");
  expect(merged).toContain("Managed summary");
  expect(refuseUnsupportedVisual("see screenshot", ["a.ts"])).toBe(true);
  expect(sanitizeDiagram("<script>x</script>graph")).toBe("graph");
});
