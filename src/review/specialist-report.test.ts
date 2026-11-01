import { expect, test } from "vitest";
import { runSpecialist } from "./specialist-report.ts";
test("runs one specialist and returns a report", () => { expect(runSpecialist("security", ["token in the log"]).specialist).toBe("security"); });
