import { expect, test } from "vitest";
import { loadTrustedAgentInstructions } from "./agent-instructions.ts";

test("loads root agent instruction files as trusted context", () => {
  expect(
    loadTrustedAgentInstructions([
      { path: "AGENTS.md", body: "trusted" },
      { path: "README.md", body: "nope" },
    ]),
  ).toEqual(["trusted"]);
});
