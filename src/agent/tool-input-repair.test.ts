import { expect, test } from "vitest";
import { validateThenRepair } from "./tool-input.ts";

test("an invalid tool payload is repaired once", () => {
  let repairs = 0;
  const repaired = validateThenRepair({ path: 1 }, () => {
    repairs += 1;
    return { path: "src/app/index.ts" };
  });
  expect(repairs).toBe(1);
  expect(repaired.path).toBe("src/app/index.ts");
});
