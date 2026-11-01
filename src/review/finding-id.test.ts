import { expect, test } from "vitest";
import { hiddenFindingId, readHiddenFindingId } from "./finding-id.ts";
test("marks a finding with a hidden id", () => {
  const marker = hiddenFindingId("f1");
  expect(marker.startsWith("<!--")).toBe(true);
  expect(readHiddenFindingId("body " + marker)).toBe("f1");
});
