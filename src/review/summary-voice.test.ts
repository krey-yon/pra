import { expect, test } from "vitest";
import { voiceSummary } from "./summary-voice.ts";

test("voices the summary in the pr voice contract", () => {
  expect(voiceSummary("finding")).toBe("finding.");
  expect(voiceSummary("")).toBe("No findings.");
});
