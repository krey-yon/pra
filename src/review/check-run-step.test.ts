import { expect, test } from "vitest";
import { recordReviewCheckStep } from "./check-run-step.ts";
test("records the review check-run step", () => { expect(recordReviewCheckStep("in_progress")).toEqual({ name: "review", status: "in_progress" }); });
