import { expect, test } from "vitest";
import { streamSessionTurn } from "./session-turn.ts";
import { createFakePiSession } from "./fake-session.ts";

test("a fake session records the turn", async () => {
  const session = createFakePiSession();
  await streamSessionTurn(session, "look at the diff");
  expect(session.prompts).toEqual(["look at the diff"]);
});
