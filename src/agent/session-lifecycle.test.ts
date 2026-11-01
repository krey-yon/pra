import { expect, test } from "vitest";
import { createSessionLifecycle } from "./session-lifecycle.ts";

test("records session lifecycle events in order", () => {
  const lifecycle = createSessionLifecycle();
  lifecycle.record({ kind: "opened", sessionId: "s1" });
  lifecycle.record({ kind: "turn_started", sessionId: "s1" });
  lifecycle.record({ kind: "turn_finished", sessionId: "s1" });
  lifecycle.record({ kind: "closed", sessionId: "s1" });
  expect(lifecycle.events().map((event) => event.kind)).toEqual([
    "opened",
    "turn_started",
    "turn_finished",
    "closed",
  ]);
});
