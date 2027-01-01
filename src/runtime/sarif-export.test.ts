import { expect, test } from "vitest";
import { buildSarifLog } from "./sarif-export.ts";

test("buildSarifLog exports deduplicated SARIF 2.1.0 results with mapped severity and line regions", () => {
  const sarif = buildSarifLog({
    findings: [
      {
        path: "./src/auth.ts",
        startLine: 10,
        line: 14,
        severity: "high",
        category: "security",
        title: "Missing tenant check",
        body: "Query lacks org_id filter.",
      },
      {
        path: "src/auth.ts",
        startLine: 10,
        line: 14,
        severity: "high",
        category: "security",
        title: "Missing tenant check",
        body: "Query lacks org_id filter.",
      },
    ],
    annotationFindings: [
      {
        path: "/src/util.ts",
        line: 3,
        severity: "low",
        body: "Avoid silent fallback.",
      },
    ],
  });

  expect(sarif.version).toBe("2.1.0");
  expect(sarif.runs[0].tool.driver.name).toBe("Strivon");
  expect(sarif.runs[0].results).toHaveLength(2);
  expect(sarif.runs[0].results[0]).toMatchObject({
    ruleId: "strivon/security",
    level: "error",
    locations: [
      {
        physicalLocation: {
          artifactLocation: { uri: "src/auth.ts" },
          region: { startLine: 10, endLine: 14 },
        },
      },
    ],
  });
  expect(sarif.runs[0].results[1]).toMatchObject({
    ruleId: "strivon/general",
    level: "note",
    locations: [
      {
        physicalLocation: {
          artifactLocation: { uri: "src/util.ts" },
          region: { startLine: 3 },
        },
      },
    ],
  });
});
