import { expect, test } from "vitest";
import { workDefinitions } from "./work-definition.ts";
import type { WorkKind } from "./work-item.ts";

const kinds: readonly WorkKind[] = ["review", "describe", "ask", "triage", "verify"];

test("every work kind has a queue equal to pra. plus that key", () => {
  for (const kind of kinds) {
    expect(workDefinitions[kind].queue).toBe(`pra.${kind}`);
  }
});
