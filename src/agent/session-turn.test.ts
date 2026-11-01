import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { streamSessionTurn } from "./session-turn.ts";

test("sends the turn text to the session", async () => {
  const sent: string[] = [];
  await streamSessionTurn(
    {
      prompt: (input) => {
        sent.push(input);
        return Promise.resolve();
      },
    },
    "review the diff",
  );
  expect(sent).toEqual(["review the diff"]);
});

test("rejects an empty turn", async () => {
  await expect(streamSessionTurn({ prompt: () => Promise.resolve() }, "  ")).rejects.toBeInstanceOf(
    AppError,
  );
});
