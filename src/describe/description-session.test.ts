import { expect, test } from "vitest";
import { descriptionPrompt, runDescriptionSession } from "./description-session.ts";

test("runs the description session", () => {
  expect(descriptionPrompt.length).toBeGreaterThan(0);
  expect(runDescriptionSession("adds lease").managedBody).toContain("adds lease");
});
