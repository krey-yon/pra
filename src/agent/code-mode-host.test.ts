import { expect, test } from "vitest";
import { runCodeModeScript } from "./code-mode.ts";

test("a code-mode script cannot touch the host", async () => {
  await expect(runCodeModeScript("process.env")).rejects.toMatchObject({ code: "code_mode_failed" });
  await expect(runCodeModeScript("require('node:fs')")).rejects.toMatchObject({
    code: "code_mode_failed",
  });
});
