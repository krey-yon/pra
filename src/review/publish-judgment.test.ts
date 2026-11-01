import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { requireJudgment } from "./publish-judgment.ts";
test("refuses to publish an unjudged report", () => { expect(() => requireJudgment({ body: "race" })).toThrow(AppError); });
