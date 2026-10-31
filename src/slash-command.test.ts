import { expect, test } from "vitest";
import { parseSlashCommand } from "./slash-command.ts";

test("/review returns name review and an empty rest", () => {
  expect(parseSlashCommand("/review")).toEqual({ name: "review", rest: "" });
});

test("/ask what changed returns name ask and rest what changed", () => {
  expect(parseSlashCommand("/ask what changed")).toEqual({
    name: "ask",
    rest: "what changed",
  });
});

test("/Review returns null", () => {
  expect(parseSlashCommand("/Review")).toBeNull();
});

test("please /review returns null", () => {
  expect(parseSlashCommand("please /review")).toBeNull();
});

test("a first line of /help keeps later lines in the trimmed rest", () => {
  expect(parseSlashCommand("/help\n\n  later lines  ")).toEqual({
    name: "help",
    rest: "later lines",
  });
});
