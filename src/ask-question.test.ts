import { expect, test } from "vitest";
import { parseAskQuestion } from "./ask-question.ts";

test("/ask what changed with login pra-bot returns what changed", () => {
  expect(parseAskQuestion("/ask what changed", "pra-bot")).toBe("what changed");
});

test("/ask returns null", () => {
  expect(parseAskQuestion("/ask", "pra-bot")).toBeNull();
});

test("/review returns null", () => {
  expect(parseAskQuestion("/review", "pra-bot")).toBeNull();
});

test("@pra-bot why returns why", () => {
  expect(parseAskQuestion("@pra-bot why", "pra-bot")).toBe("why");
});

test("@pra-bot /ask why returns why", () => {
  expect(parseAskQuestion("@pra-bot /ask why", "pra-bot")).toBe("why");
});

test("@pra-bot /review returns null", () => {
  expect(parseAskQuestion("@pra-bot /review", "pra-bot")).toBeNull();
});
