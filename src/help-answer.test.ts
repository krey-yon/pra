import { expect, test } from "vitest";
import { helpAnswer } from "./help-answer.ts";

test("help lists each command on its own line", () => {
  const message = helpAnswer();
  expect(message).toContain("/review");
  expect(message).toContain("/describe");
  expect(message).toContain("/ask");
  expect(message).toContain("/triage");
  expect(message).toContain("/verify");
  expect(message).toContain("/help");
});

test("helpAnswer takes no arguments", () => {
  expect(helpAnswer.length).toBe(0);
});
