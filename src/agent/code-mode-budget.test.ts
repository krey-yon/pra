import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { runBoundedCodeModeScript } from "./code-mode-budget.ts";

test("kills a code-mode script that exceeds its budget", async () => {
  await expect(runBoundedCodeModeScript("while (true) {}", 20)).rejects.toBeInstanceOf(AppError);
});
