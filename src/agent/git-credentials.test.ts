import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { planGitClone } from "./git-credentials.ts";

test("keeps the token out of the clone url", () => {
  const plan = planGitClone("https://github.com/krey-yon/pra.git", "/tmp/pra", "ghs_local");
  expect(plan.args).toEqual(["clone", "https://github.com/krey-yon/pra.git", "/tmp/pra"]);
  expect(plan.args.join(" ")).not.toContain("ghs_local");
  expect(plan.env.PRA_GIT_TOKEN).toBe("ghs_local");
});

test("rejects a url that already contains the token", () => {
  expect(() => {
    planGitClone("https://x-access-token:ghs_local@github.com/krey-yon/pra.git", "/tmp/pra", "ghs_local");
  }).toThrow(AppError);
});
