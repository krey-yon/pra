import { expect, test } from "vitest";
import { DEFAULT_REPO_POLICY, matchGlob, parseRepoPolicyYaml } from "./repo-policy.ts";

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

test("parseRepoPolicyYaml parses inline and multiline admission lists with comments", () => {
  const policy = parseRepoPolicyYaml(`
# Admission filters
ignore_authors: ["dependabot[bot]", 'renovate[bot]'] # inline comment
ignore_labels:
  - skip-review # trailing comment
  - "wip"
target_branches:
  - main
  - "release/*"
ignore: [dist/**, "*.lock"]
skip_drafts: false
dry_run: true
allow_inline_suppressions: false
`);

  expect(policy.ignoreAuthors).toEqual(["dependabot[bot]", "renovate[bot]"]);
  expect(policy.ignoreLabels).toEqual(["skip-review", "wip"]);
  expect(policy.targetBranches).toEqual(["main", "release/*"]);
  expect(policy.ignorePatterns).toEqual(["dist/**", "*.lock"]);
  expect(policy.skipDrafts).toBe(false);
  expect(policy.dryRun).toBe(true);
  expect(policy.allowInlineSuppressions).toBe(false);
});

test("parseRepoPolicyYaml defaults skipDrafts to true, dryRun to false, and allowInlineSuppressions to true", () => {
  const empty = parseRepoPolicyYaml("");
  expect(empty.skipDrafts).toBe(true);
  expect(empty.dryRun).toBe(false);
  expect(empty.allowInlineSuppressions).toBe(true);
  expect(empty.ignoreAuthors).toBeUndefined();
  expect(empty.ignoreLabels).toBeUndefined();
  expect(empty.targetBranches).toBeUndefined();
  expect(DEFAULT_REPO_POLICY.skipDrafts).toBe(true);
  expect(DEFAULT_REPO_POLICY.dryRun).toBe(false);
  expect(DEFAULT_REPO_POLICY.allowInlineSuppressions).toBe(true);
});

test("parseRepoPolicyYaml supports scalar list values and caps list length at 50", () => {
  const many = Array.from({ length: 60 }, (_, i) => `  - bot-${i}[bot]`).join("\n");
  const policy = parseRepoPolicyYaml(`
target_branches: main
ignore_authors:
${many}
`);

  expect(policy.targetBranches).toEqual(["main"]);
  expect(policy.ignoreAuthors).toHaveLength(50);
  expect(policy.ignoreAuthors?.[0]).toBe("bot-0[bot]");
  expect(policy.ignoreAuthors?.[49]).toBe("bot-49[bot]");
});

test("matchGlob evaluates target_branches patterns accurately", () => {
  expect(matchGlob("main", "main")).toBe(true);
  expect(matchGlob("main", "develop")).toBe(false);
  expect(matchGlob("release/*", "release/v1.2")).toBe(true);
  expect(matchGlob("release/*", "release/v1/hotfix")).toBe(false);
  expect(matchGlob("release/**", "release/v1/hotfix")).toBe(true);
});

test("parseRepoPolicyYaml parses nested hygiene block and leaves omitted hygiene undefined", () => {
  const withoutHygiene = parseRepoPolicyYaml("min_severity: medium");
  expect(withoutHygiene.hygiene).toBeUndefined();
  expect(DEFAULT_REPO_POLICY.hygiene).toBeUndefined();

  const policy = parseRepoPolicyYaml(`
ignore_labels:
  - wip
hygiene:
  max_lines: 800 # inline comment
  max_files: 25
  min_description_chars: 20
  require_lockfile_sync: true
  require_changelog: false
  bypass_keyword: "#skip-ai"
extra_instructions: |
  Check error handling.
`);

  expect(policy.ignoreLabels).toEqual(["wip"]);
  expect(policy.extraInstructions).toBe("Check error handling.");
  expect(policy.hygiene).toEqual({
    maxLines: 800,
    maxFiles: 25,
    minDescriptionChars: 20,
    requireLockfileSync: true,
    requireChangelog: false,
    bypassKeyword: "#skip-ai",
  });
});

test("parseRepoPolicyYaml enforces hygiene integer/bool bounds and bypass_keyword disabling", () => {
  const outOfBounds = parseRepoPolicyYaml(`
hygiene:
  max_lines: 0
  max_files: 1001
  min_description_chars: -1
  require_lockfile_sync: maybe
  require_changelog: 1
`);
  expect(outOfBounds.hygiene).toBeUndefined();

  const disabledNone = parseRepoPolicyYaml(`
hygiene:
  bypass_keyword: none
  min_description_chars: 0
`);
  expect(disabledNone.hygiene).toEqual({
    bypassKeyword: "",
    minDescriptionChars: 0,
  });

  const disabledOff = parseRepoPolicyYaml(`
hygiene:
  bypass_keyword: "off"
`);
  expect(disabledOff.hygiene).toEqual({ bypassKeyword: "" });

  const longKeyword = "x".repeat(80);
  const capped = parseRepoPolicyYaml(`
hygiene:
  bypass_keyword: '${longKeyword}'
  max_lines: 100000
  max_files: 1000
  min_description_chars: 10000
`);
  expect(capped.hygiene).toEqual({
    bypassKeyword: "x".repeat(64),
    maxLines: 100_000,
    maxFiles: 1_000,
    minDescriptionChars: 10_000,
  });
});

test("tools allowlist parses as an override that cannot widen base policy", () => {
  expect(parseRepoPolicyYaml("tools:\n  - read_file\n  - search_code\n").allowedTools).toEqual([
    "read_file",
    "search_code",
  ]);
  expect(parseRepoPolicyYaml("allowed_tools: [read_file]").allowedTools).toEqual(["read_file"]);
  expect(parseRepoPolicyYaml("tools: []").allowedTools).toEqual([]);

  const base = { ...DEFAULT_REPO_POLICY, allowedTools: ["read_file"] };
  expect(
    parseRepoPolicyYaml("tools:\n  - read_file\n  - search_code\n", base).allowedTools,
  ).toEqual(["read_file"]);
});

test("parseRepoPolicyYaml parses valid consensus_passes and min_confidence_score and ignores invalid values", () => {
  expect(DEFAULT_REPO_POLICY.consensusPasses).toBeUndefined();
  expect(DEFAULT_REPO_POLICY.minConfidenceScore).toBeUndefined();

  const valid = parseRepoPolicyYaml("consensus_passes: 3\nmin_confidence_score: 75\n");
  expect(valid.consensusPasses).toBe(3);
  expect(valid.minConfidenceScore).toBe(75);

  const bounds = parseRepoPolicyYaml("consensus_passes: 1\nmin_confidence_score: 0\n");
  expect(bounds.consensusPasses).toBe(1);
  expect(bounds.minConfidenceScore).toBe(0);

  const upper = parseRepoPolicyYaml("consensus_passes: 2\nmin_confidence_score: 100\n");
  expect(upper.consensusPasses).toBe(2);
  expect(upper.minConfidenceScore).toBe(100);

  for (const raw of ["0", "4", "1.5", "two", ""]) {
    expect(parseRepoPolicyYaml(`consensus_passes: ${raw}`).consensusPasses).toBeUndefined();
  }
  for (const raw of ["-1", "101", "50.5", "high", ""]) {
    expect(parseRepoPolicyYaml(`min_confidence_score: ${raw}`).minConfidenceScore).toBeUndefined();
  }
});

test("parseRepoPolicyYaml parses and clamps optional scheduler narrowing block", () => {
  const parsed = parseRepoPolicyYaml(
    [
      "scheduler:",
      "  max_bundles: 5",
      "  max_active_bundles: 1",
      "  max_active_calls: 2",
      "  max_optional_calls: 0",
      "  max_run_micros: 200000",
      "  final_reserve_micros: 40000",
      "  final_reserve_ms: 12000",
    ].join("\n"),
  );
  expect(parsed.scheduler).toEqual({
    maxBundles: 5,
    maxActiveBundles: 1,
    maxActiveCalls: 2,
    maxOptionalCalls: 0,
    maxRunMicros: "200000",
    finalReserveMicros: "40000",
    finalReserveMs: 12_000,
  });

  const invalid = parseRepoPolicyYaml(
    [
      "scheduler:",
      "  max_bundles: 99",
      "  max_run_micros: -50",
      "  final_reserve_ms: 999999",
    ].join("\n"),
  );
  expect(invalid.scheduler).toBeUndefined();
});

test("parseRepoPolicyYaml parses strictness presets, redact_secrets, and hygiene.check_migrations", () => {
  const quiet = parseRepoPolicyYaml("strictness: quiet\nmax_findings: 3\nredact_secrets: false\nhygiene:\n  check_migrations: true\n");
  expect(quiet).toMatchObject({
    strictness: "quiet",
    minSeverity: "high",
    minConfidence: "high",
    maxFindings: 3,
    verifyFindings: true,
    redactSecrets: false,
    hygiene: { checkMigrations: true },
  });

  const balanced = parseRepoPolicyYaml("strictness: balanced\n");
  expect(balanced).toMatchObject({
    strictness: "balanced",
    minSeverity: "medium",
    minConfidence: "medium",
    maxFindings: 7,
  });

  const unknown = parseRepoPolicyYaml("strictness: ultra\n");
  expect(unknown.strictness).toBeUndefined();
  expect(unknown.maxFindings).toBe(DEFAULT_REPO_POLICY.maxFindings);
});
