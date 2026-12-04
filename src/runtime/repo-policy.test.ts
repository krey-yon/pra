import { expect, test } from "vitest";
import { DEFAULT_REPO_POLICY, matchGlob, parseRepoPolicyYaml } from "./repo-policy.ts";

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
`);

  expect(policy.ignoreAuthors).toEqual(["dependabot[bot]", "renovate[bot]"]);
  expect(policy.ignoreLabels).toEqual(["skip-review", "wip"]);
  expect(policy.targetBranches).toEqual(["main", "release/*"]);
  expect(policy.ignorePatterns).toEqual(["dist/**", "*.lock"]);
  expect(policy.skipDrafts).toBe(false);
  expect(policy.dryRun).toBe(true);
});

test("parseRepoPolicyYaml defaults skipDrafts to true and dryRun to false", () => {
  const empty = parseRepoPolicyYaml("");
  expect(empty.skipDrafts).toBe(true);
  expect(empty.dryRun).toBe(false);
  expect(empty.ignoreAuthors).toBeUndefined();
  expect(empty.ignoreLabels).toBeUndefined();
  expect(empty.targetBranches).toBeUndefined();
  expect(DEFAULT_REPO_POLICY.skipDrafts).toBe(true);
  expect(DEFAULT_REPO_POLICY.dryRun).toBe(false);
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
