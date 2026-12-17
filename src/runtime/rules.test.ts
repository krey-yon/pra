import { generateKeyPairSync } from "node:crypto";
import { expect, test, vi } from "vitest";
import type { Pool } from "pg";
import type { Run } from "../execution/contracts.ts";
import { PostgresAgentMemory } from "./memory.ts";
import { parseRuleMarkdown, ruleAppliesToPaths, scopeGlobForPath } from "./rules.ts";
import { createGithub, type Fetch } from "./github.ts";

const run: Run = {
  id: "run-1",
  sourceHost: "github.com",
  installationId: 1,
  owner: "acme",
  repository: "repo",
  prNumber: 5,
  command: "review",
  requestedHead: "head",
  headSha: "head",
  actor: null,
  question: null,
  dedupeKey: "d",
  status: "running",
  output: null,
  attempts: 1,
};

test("parseRuleMarkdown parses frontmatter globs and alwaysApply safely", () => {
  const plain = parseRuleMarkdown(".strivon/rules/plain.md", "Use tabs.");
  expect(plain).toMatchObject({ globs: [], alwaysApply: true, hasFrontmatter: false });
  expect(ruleAppliesToPaths(plain, ["src/any.ts"])).toBe(true);

  const react = parseRuleMarkdown(
    ".strivon/rules/react.md",
    '---\nglobs: ["src/ui/**/*.tsx", "site/**"]\nalwaysApply: false\n---\nKeep components pure.\n',
  );
  expect(react).toMatchObject({
    globs: ["src/ui/**/*.tsx", "site/**"],
    alwaysApply: false,
    body: "Keep components pure.",
  });
  expect(ruleAppliesToPaths(react, ["src/ui/Button.tsx"])).toBe(true);
  expect(ruleAppliesToPaths(react, ["src/api/handler.ts"])).toBe(false);

  const always = parseRuleMarkdown(
    ".strivon/rules/always.md",
    "---\nglobs: src/db/**\nalwaysApply: true\n---\nNo raw SQL.\n",
  );
  expect(ruleAppliesToPaths(always, ["README.md"])).toBe(true);
  expect(scopeGlobForPath("src/api/handler.ts")).toBe("src/api/**");
  expect(scopeGlobForPath("README.md")).toBe("*");
});

test("loadContext filters and ranks path-scoped repo memory against changed files", async () => {
  const queries: { sql: string; params: unknown[] }[] = [];
  const pool = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("FROM strivon.pr_finding_memory")) return { rows: [], rowCount: 0 };
      return {
        rows: [
          {
            kind: "convention",
            pattern_key: "db",
            rule_text: "db rule",
            hit_count: 9,
            path_globs: ["db/**"],
          },
          {
            kind: "convention",
            pattern_key: "api",
            rule_text: "api rule",
            hit_count: 1,
            path_globs: ["src/api/**"],
          },
          {
            kind: "convention",
            pattern_key: "global",
            rule_text: "global rule",
            hit_count: 5,
            path_globs: [],
          },
        ],
        rowCount: 3,
      };
    }),
  } as unknown as Pool;
  const memory = new PostgresAgentMemory(pool);
  const context = await memory.loadContext(run, [{ path: "src/api/handler.ts" }]);
  expect(context.repoRules.map((rule) => rule.patternKey)).toEqual(["api", "global"]);
  expect(context.repoRules[0]).toMatchObject({ pathGlobs: ["src/api/**"] });
  expect(queries.some((query) => query.sql.includes("path_globs"))).toBe(true);
});

test("applyFeedback /remember stores path globs derived from inline comment location", async () => {
  const calls: { sql: string; params: unknown[] }[] = [];
  const pool = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      return { rows: [], rowCount: 1 };
    }),
  } as unknown as Pool;
  const memory = new PostgresAgentMemory(pool);
  const result = await memory.applyFeedback({
    ...run,
    question: "/remember validate all request bodies",
    commentPath: "src/api/handler.ts",
  });
  expect(result.handled).toBe(true);
  const insert = calls.find((call) => call.sql.includes("INSERT INTO strivon.repo_memory"))!;
  expect(insert.params.at(-1)).toEqual(["src/api/**"]);
  expect(insert.sql).toContain("path_globs");
});

test("snapshot fetches .strivon/rules/*.md at baseSha and filters by changed paths", async () => {
  const key = generateKeyPairSync("rsa", { modulusLength: 2048 })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString();
  const config = { appId: "123", privateKey: key };
  const filesRule = (content: string) => ({
    type: "file",
    encoding: "base64",
    content: Buffer.from(content).toString("base64"),
    size: Buffer.byteLength(content),
  });
  const fetcher = vi.fn(async (url: string | URL | Request) => {
    const rawUrl = String(url);
    const path = rawUrl.slice("https://api.github.com".length);
    let value: unknown;
    if (path === "/app") value = { id: 123, slug: "fixture-agent" };
    else if (path.endsWith("/access_tokens"))
      value = {
        token: "installation-fixture-token",
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      };
    else if (path.includes("/files?"))
      value = [
        {
          filename: "src/app/Button.tsx",
          patch: "@@ -1 +1 @@\n-old\n+new",
        },
      ];
    else if (path.includes("/contents/.strivon/rules?ref=base"))
      value = [
        { name: "react.md", type: "file", path: ".strivon/rules/react.md" },
        { name: "sql.md", type: "file", path: ".strivon/rules/sql.md" },
        { name: "always.md", type: "file", path: ".strivon/rules/always.md" },
      ];
    else if (path.includes("/contents/.strivon/rules/react.md?ref=base"))
      value = filesRule("---\nglobs: src/app/**\n---\nUse React rules.");
    else if (path.includes("/contents/.strivon/rules/sql.md?ref=base"))
      value = filesRule("---\nglobs: db/**\n---\nUse SQL rules.");
    else if (path.includes("/contents/.strivon/rules/always.md?ref=base"))
      value = filesRule("---\nalwaysApply: true\n---\nAlways follow this.");
    else if (path.includes("/contents/")) value = new Response("", { status: 404 });
    else
      value = {
        number: 5,
        head: { sha: "head", repo: { id: 10 } },
        base: { sha: "base", repo: { id: 10 } },
        title: "Change",
        body: "",
        state: "open",
        draft: false,
        changed_files: 1,
      };
    return value instanceof Response
      ? value
      : new Response(JSON.stringify(value), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
  });
  const gateway = createGithub(config, fetcher as Fetch);
  const snapshot = await gateway.snapshot(run, AbortSignal.timeout(1000));
  expect(snapshot.trustedInstructions).toContain("Use React rules.");
  expect(snapshot.trustedInstructions).toContain("Always follow this.");
  expect(snapshot.trustedInstructions).not.toContain("Use SQL rules.");
  expect(
    fetcher.mock.calls.some(([url]) => String(url).includes("/contents/.strivon/rules?ref=base")),
  ).toBe(true);
});
