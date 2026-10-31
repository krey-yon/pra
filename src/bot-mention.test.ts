import { expect, test } from "vitest";
import { parseBotMention } from "./bot-mention.ts";

test("@pra-bot /review with login pra-bot returns /review", () => {
  expect(parseBotMention("@pra-bot /review", "pra-bot")).toBe("/review");
});

test("see @pra-bot with login pra-bot returns an empty string", () => {
  expect(parseBotMention("see @pra-bot", "pra-bot")).toBe("");
});

test("@other hi with login pra-bot returns null", () => {
  expect(parseBotMention("@other hi", "pra-bot")).toBeNull();
});

test("@pra-bot-extra hi with login pra-bot returns null", () => {
  expect(parseBotMention("@pra-bot-extra hi", "pra-bot")).toBeNull();
});
