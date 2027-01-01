import { expect, test } from "vitest";
import type { RepoPolicy, Snapshot } from "../execution/contracts.ts";
import {
  DEFAULT_BYPASS_KEYWORD,
  evaluateHygieneGates,
  hasHygieneBypassKeyword,
} from "./hygiene-gates.ts";
import { DEFAULT_REPO_POLICY } from "./repo-policy.ts";

function makeSnapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    headSha: "abc1234",
    baseSha: "def5678",
    title: "feat: improve caching",
    body: "Adds deterministic cache key generation for review prompts.",
    state: "open",
    isFork: false,
    draft: false,
    files: [
      {
        path: "src/cache.ts",
        patch: "+const key = 1;",
        changedLines: [1],
        additions: 10,
        deletions: 2,
      },
    ],
    partial: false,
    trustedInstructions: "",
    ...overrides,
  };
}

function withHygiene(hygiene: RepoPolicy["hygiene"]): RepoPolicy {
  return { ...DEFAULT_REPO_POLICY, ignorePatterns: [], hygiene };
}

test("evaluateHygieneGates emits zero checks when no hygiene rules are configured", () => {
  const report = evaluateHygieneGates(makeSnapshot(), DEFAULT_REPO_POLICY);
  expect(report).toEqual({
    checks: [],
    failedCount: 0,
    warnCount: 0,
    bypassed: false,
  });
});

test("evaluateHygieneGates evaluates maxFiles, maxLines (including changedLines fallback), and minDescriptionChars", () => {
  const snapshot = makeSnapshot({
    body: "  too short  ",
    files: [
      { path: "src/a.ts", patch: "", changedLines: [1, 2], additions: 8, deletions: 4 },
      { path: "src/b.ts", patch: "", changedLines: [1, 2, 3] }, // falls back to 3 changedLines
    ],
    skippedFiles: [{ path: "package-lock.json", reason: "lockfile" }],
  });
  const policy = withHygiene({
    maxFiles: 2,
    maxLines: 14,
    minDescriptionChars: 20,
  });

  const report = evaluateHygieneGates(snapshot, policy);
  expect(report.failedCount).toBe(3);
  expect(report.warnCount).toBe(0);
  expect(report.checks).toEqual([
    { id: "diff_files", label: "Changed files", status: "fail", detail: "3 / 2 max files" },
    { id: "diff_lines", label: "Diff lines", status: "fail", detail: "15 / 14 max lines" },
    { id: "description", label: "PR description", status: "fail", detail: "9 / 20 min chars" },
  ]);

  const passing = evaluateHygieneGates(
    makeSnapshot({
      body: "Detailed description explaining why this change is safe.",
      files: [{ path: "src/a.ts", patch: "", changedLines: [1, 2], additions: 10, deletions: 4 }],
    }),
    withHygiene({ maxFiles: 2, maxLines: 14, minDescriptionChars: 20 }),
  );
  expect(passing.failedCount).toBe(0);
  expect(passing.checks.every((c) => c.status === "pass")).toBe(true);
});

test("evaluateHygieneGates deduplicates paths across files and skippedFiles", () => {
  const snapshot = makeSnapshot({
    files: [{ path: "src/a.ts", patch: "", changedLines: [1], additions: 1, deletions: 0 }],
    skippedFiles: [
      { path: "src/a.ts", reason: "duplicate" },
      { path: "dist/a.js", reason: "generated/build artifact" },
    ],
  });
  const report = evaluateHygieneGates(snapshot, withHygiene({ maxFiles: 2 }));
  expect(report.failedCount).toBe(0);
  expect(report.checks[0]?.detail).toBe("2 / 2 max files");
});

test("requireLockfileSync recognizes lockfiles in skippedFiles and ignores removed manifests", () => {
  const policy = withHygiene({ requireLockfileSync: true });

  const missingLock = evaluateHygieneGates(
    makeSnapshot({
      files: [{ path: "package.json", patch: "", changedLines: [5], status: "modified" }],
    }),
    policy,
  );
  expect(missingLock.failedCount).toBe(1);
  expect(missingLock.checks[0]).toMatchObject({
    id: "lockfile_sync",
    status: "fail",
  });
  expect(missingLock.checks[0]?.detail).toContain("package.json");

  const syncedInSkipped = evaluateHygieneGates(
    makeSnapshot({
      files: [{ path: "package.json", patch: "", changedLines: [5], status: "modified" }],
      skippedFiles: [{ path: "pnpm-lock.yaml", reason: "lockfile" }],
    }),
    policy,
  );
  expect(syncedInSkipped.failedCount).toBe(0);
  expect(syncedInSkipped.checks[0]?.status).toBe("pass");

  const removedManifest = evaluateHygieneGates(
    makeSnapshot({
      files: [{ path: "packages/legacy/Cargo.toml", patch: "", changedLines: [], status: "removed" }],
    }),
    policy,
  );
  expect(removedManifest.failedCount).toBe(0);
  expect(removedManifest.checks[0]?.status).toBe("pass");

  const missingRustAndGo = evaluateHygieneGates(
    makeSnapshot({
      files: [
        { path: "Cargo.toml", patch: "", changedLines: [1], status: "modified" },
        { path: "services/api/go.mod", patch: "", changedLines: [1], status: "modified" },
      ],
    }),
    policy,
  );
  expect(missingRustAndGo.failedCount).toBe(1);
  expect(missingRustAndGo.checks[0]?.detail).toContain("Cargo.toml");
  expect(missingRustAndGo.checks[0]?.detail).toContain("services/api/go.mod");
});

test("requireChangelog checks changelog*, changes*, and .changeset/* across all paths", () => {
  const policy = withHygiene({ requireChangelog: true });

  expect(evaluateHygieneGates(makeSnapshot(), policy).failedCount).toBe(1);

  expect(
    evaluateHygieneGates(
      makeSnapshot({
        files: [{ path: "CHANGELOG.md", patch: "", changedLines: [1] }],
      }),
      policy,
    ).failedCount,
  ).toBe(0);

  expect(
    evaluateHygieneGates(
      makeSnapshot({
        files: [{ path: "docs/CHANGES.rst", patch: "", changedLines: [1] }],
      }),
      policy,
    ).failedCount,
  ).toBe(0);

  expect(
    evaluateHygieneGates(
      makeSnapshot({
        skippedFiles: [{ path: ".changeset/bright-otters-run.md", reason: "repo ignore policy" }],
      }),
      policy,
    ).failedCount,
  ).toBe(0);
});

test("hasHygieneBypassKeyword is opt-in and matches whole tokens case-insensitively when configured", () => {
  expect(DEFAULT_BYPASS_KEYWORD).toBe("#trivial");

  // Unconfigured repos ignore #trivial so untrusted authors cannot skip review.
  expect(hasHygieneBypassKeyword(makeSnapshot({ title: "[WIP] #trivial doc fix" }))).toBe(false);
  expect(hasHygieneBypassKeyword(makeSnapshot({ body: "Minor typo\n\n#trivial" }))).toBe(false);
  expect(
    hasHygieneBypassKeyword(makeSnapshot({ title: "[WIP] #trivial doc fix" }), DEFAULT_REPO_POLICY),
  ).toBe(false);

  const trivialPolicy = withHygiene({ bypassKeyword: "#trivial" });
  expect(
    hasHygieneBypassKeyword(makeSnapshot({ title: "[WIP] #trivial doc fix" }), trivialPolicy),
  ).toBe(true);
  expect(hasHygieneBypassKeyword(makeSnapshot({ title: "Docs: #TRIVIAL." }), trivialPolicy)).toBe(
    true,
  );
  expect(hasHygieneBypassKeyword(makeSnapshot({ body: "Minor typo\n\n#trivial" }), trivialPolicy)).toBe(
    true,
  );

  expect(
    hasHygieneBypassKeyword(makeSnapshot({ title: "Refactor #trivialize helper" }), trivialPolicy),
  ).toBe(false);
  expect(hasHygieneBypassKeyword(makeSnapshot({ title: "Fix foo#trivial" }), trivialPolicy)).toBe(
    false,
  );
  expect(
    hasHygieneBypassKeyword(makeSnapshot({ title: "Fix #trivial-mode" }), trivialPolicy),
  ).toBe(false);

  expect(
    hasHygieneBypassKeyword(
      makeSnapshot({ title: "[WIP] #trivial doc fix" }),
      withHygiene({ bypassKeyword: "" }),
    ),
  ).toBe(false);

  expect(
    hasHygieneBypassKeyword(
      makeSnapshot({ title: "chore: [skip-ai] update readme" }),
      withHygiene({ bypassKeyword: "[skip-ai]" }),
    ),
  ).toBe(true);
});

test("checkMigrations flags risky locking DDL in added SQL lines and passes safe migrations", () => {
  const policy = withHygiene({ checkMigrations: true });
  const risky = evaluateHygieneGates(
    makeSnapshot({
      files: [
        {
          path: "migrations/0026_add_idx.sql",
          patch: [
            "@@ -0,0 +1,4 @@",
            "+-- CREATE INDEX old_commented ON t(a);",
            "+CREATE INDEX idx_users_email ON users(email);",
            "+ALTER TABLE users ADD COLUMN tenant_id text NOT NULL;",
          ].join("\n"),
          changedLines: [1, 2, 3],
        },
      ],
    }),
    policy,
  );
  expect(risky.warnCount).toBe(1);
  expect(risky.failedCount).toBe(0);
  expect(risky.checks[0]?.id).toBe("migration_safety");
  expect(risky.checks[0]?.status).toBe("warn");
  expect(risky.checks[0]?.detail).toContain("CONCURRENTLY");
  expect(risky.checks[0]?.detail).toContain("ADD COLUMN NOT NULL");
  expect(risky.checks[0]?.detail).not.toContain("old_commented");

  const safe = evaluateHygieneGates(
    makeSnapshot({
      files: [
        {
          path: "migrations/0027_safe.sql",
          patch: [
            "@@ -0,0 +1,2 @@",
            "+CREATE INDEX CONCURRENTLY idx_users_email ON users(email);",
            "+ALTER TABLE users ADD COLUMN role text NOT NULL DEFAULT 'member';",
          ].join("\n"),
          changedLines: [1, 2],
        },
      ],
    }),
    policy,
  );
  expect(safe.warnCount).toBe(0);
  expect(safe.checks[0]).toMatchObject({ id: "migration_safety", status: "pass" });
});
