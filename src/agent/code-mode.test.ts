import { expect, test } from "vitest";
import { runCodeModeScript } from "./code-mode.ts";

test("runs a code-mode script in the quickjs cell", async () => {
  await expect(runCodeModeScript("1 + 1")).resolves.toBe(2);
});

test("rejects a script that throws", async () => {
  await expect(runCodeModeScript("throw new Error('no')")).rejects.toMatchObject({
    name: "AppError",
    code: "code_mode_failed",
  });
});
