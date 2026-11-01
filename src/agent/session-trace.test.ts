import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { traceSessionTurn } from "./session-trace.ts";

test("a turn trace stores the prompt hash and not the prompt", () => {
  const prompt = "secret prompt text";
  const trace = traceSessionTurn("s1", prompt);
  expect(trace.sessionId).toBe("s1");
  expect(trace.promptSha256).toBe(createHash("sha256").update(prompt).digest("hex"));
  expect(JSON.stringify(trace)).not.toContain(prompt);
});
