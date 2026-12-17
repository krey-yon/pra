import { expect, test } from "vitest";
import { parseRepoPolicyYaml } from "./repo-policy.ts";

test("presets are allowlisted, ordered and subordinate to explicit settings", () => {
  const parsed = parseRepoPolicyYaml(`verify_findings: false
extends:
  - preset:strict
  - https://example.com/policy
  - preset:security
  - __proto__
`);
  expect(parsed).toMatchObject({
    extends: ["preset:strict", "preset:security"],
    failOnSeverity: "high",
    minConfidence: "medium",
    verifyFindings: false,
    extraInstructions: expect.stringContaining("authorization"),
  });
});

test("repository lists extend org lists and explicit default values override inherited controls", () => {
  const org = parseRepoPolicyYaml(
    "extends: [preset:strict]\nignore: [vendor]\nexcluded_checks: [lint]\nmax_findings: 6\nextra_instructions: text",
  );
  const policy = parseRepoPolicyYaml(
    "ignore: [vendor, generated]\nexcluded_checks: [docs]\nfail_on: none\nextra_instructions: ''",
    org,
  );
  expect(policy).toMatchObject({
    ignorePatterns: ["vendor", "generated"],
    excludedChecks: ["lint", "docs"],
    failOnSeverity: "none",
    maxFindings: 6,
    extraInstructions: "",
  });
  expect(org).toMatchObject({
    ignorePatterns: ["vendor"],
    excludedChecks: ["lint"],
    failOnSeverity: "medium",
    extraInstructions: "text",
  });
});
