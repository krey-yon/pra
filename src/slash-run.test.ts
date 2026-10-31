import { expect, test } from "vitest";
import { createSlashRunGate, slashRunKey } from "./slash-run.ts";

test("the same review key admits once, then false, then after finish admits again", () => {
  const gate = createSlashRunGate();
  const key = slashRunKey({
    repository: "acme/widgets",
    pullNumber: 12,
    command: "review",
  });
  expect(gate.admit(key)).toBe(true);
  expect(gate.admit(key)).toBe(false);
  gate.finish(key);
  expect(gate.admit(key)).toBe(true);
});

test("a review key and an ask key for the same repository and pull number can both be active", () => {
  const gate = createSlashRunGate();
  const review = slashRunKey({
    repository: "acme/widgets",
    pullNumber: 12,
    command: "review",
  });
  const ask = slashRunKey({
    repository: "acme/widgets",
    pullNumber: 12,
    command: "ask",
  });
  expect(gate.admit(review)).toBe(true);
  expect(gate.admit(ask)).toBe(true);
});
