import { expect, test } from "vitest";
import { orchestrateReports } from "./orchestrate-reports.ts";
test("the orchestrator keeps one copy of a shared finding", () => {
  expect(orchestrateReports([
    { specialist: "correctness", findings: ["race"] },
    { specialist: "security", findings: ["race", "token"] },
    { specialist: "quality", findings: [] },
    { specialist: "tests", findings: [] },
  ])).toEqual(["race", "token"]);
});
