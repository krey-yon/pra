import { expect, test } from "vitest";
import { askSessionTools, formatAskReply, runAskSession } from "./ask-session.ts";

test("runs the ask session without a ci tool", () => {
  expect(askSessionTools().includes("read")).toBe(true);
  expect((askSessionTools() as readonly string[]).includes("ci")).toBe(false);
  expect(formatAskReply(runAskSession("why"))).toContain("untrusted_question");
});
