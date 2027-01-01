import type {
  HygieneCheckResult,
  HygieneGateReport,
  RepoPolicy,
  Snapshot,
} from "../execution/contracts.ts";

export const DEFAULT_BYPASS_KEYWORD = "#trivial";

type LockfilePair = {
  manifests: readonly string[];
  lockfiles: readonly string[];
};

const LOCKFILE_PAIRS: readonly LockfilePair[] = [
  {
    manifests: ["package.json"],
    lockfiles: [
      "package-lock.json",
      "pnpm-lock.yaml",
      "yarn.lock",
      "bun.lock",
      "bun.lockb",
      "npm-shrinkwrap.json",
      "shrinkwrap.yaml",
    ],
  },
  {
    manifests: ["cargo.toml"],
    lockfiles: ["cargo.lock"],
  },
  {
    manifests: ["go.mod"],
    lockfiles: ["go.sum"],
  },
  {
    manifests: ["pyproject.toml", "pipfile"],
    lockfiles: ["poetry.lock", "uv.lock", "pipfile.lock"],
  },
  {
    manifests: ["composer.json"],
    lockfiles: ["composer.lock"],
  },
  {
    manifests: ["gemfile"],
    lockfiles: ["gemfile.lock"],
  },
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function baseNameLower(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/").replace(/^\.\//, "");
  const base = normalized.split("/").pop() ?? normalized;
  return base.toLowerCase();
}

function isChangelogPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
  const base = normalized.split("/").pop() ?? normalized;
  return (
    base.startsWith("changelog") ||
    base.startsWith("changes") ||
    normalized.startsWith(".changeset/") ||
    normalized.includes("/.changeset/")
  );
}

/**
 * Checks whether the PR title or body contains the explicitly configured bypass
 * keyword from `.strivon.yml` (`hygiene.bypass_keyword`) as a standalone
 * case-insensitive token. Returns `false` when no keyword is configured.
 */
export function hasHygieneBypassKeyword(
  snapshot: Pick<Snapshot, "title" | "body">,
  policy?: RepoPolicy,
): boolean {
  const keyword = policy?.hygiene?.bypassKeyword;
  if (!keyword) return false;
  const trimmed = keyword.trim();
  if (!trimmed) return false;

  const pattern = new RegExp(`(?:^|\\s)${escapeRegExp(trimmed)}(?=$|\\s|[^\\w#-])`, "i");
  return pattern.test(snapshot.title) || pattern.test(snapshot.body);
}

/**
 * Deterministically evaluates configured PR hygiene gates against the PR snapshot
 * without invoking any LLM or external process.
 */
export function evaluateHygieneGates(
  snapshot: Snapshot,
  policy: RepoPolicy | undefined = snapshot.repoPolicy,
): HygieneGateReport {
  const hygiene = policy?.hygiene;
  const bypassed = hasHygieneBypassKeyword(snapshot, policy);
  if (!hygiene) {
    return { checks: [], failedCount: 0, warnCount: 0, bypassed };
  }

  const allPaths = Array.from(
    new Set([
      ...snapshot.files.map((f) => f.path),
      ...(snapshot.skippedFiles ?? []).map((s) => s.path),
    ]),
  );
  const removedPaths = new Set(
    snapshot.files.filter((f) => f.status === "removed").map((f) => f.path),
  );
  const checks: HygieneCheckResult[] = [];

  if (hygiene.maxFiles !== undefined) {
    const count = allPaths.length;
    const passed = count <= hygiene.maxFiles;
    checks.push({
      id: "diff_files",
      label: "Changed files",
      status: passed ? "pass" : "fail",
      detail: `${count} / ${hygiene.maxFiles} max files`,
    });
  }

  if (hygiene.maxLines !== undefined) {
    const totalLines = snapshot.files.reduce((sum, file) => {
      if (file.additions !== undefined || file.deletions !== undefined) {
        return sum + (file.additions ?? 0) + (file.deletions ?? 0);
      }
      return sum + file.changedLines.length;
    }, 0);
    const passed = totalLines <= hygiene.maxLines;
    checks.push({
      id: "diff_lines",
      label: "Diff lines",
      status: passed ? "pass" : "fail",
      detail: `${totalLines} / ${hygiene.maxLines} max lines`,
    });
  }

  if (hygiene.minDescriptionChars !== undefined) {
    const length = snapshot.body.trim().length;
    const passed = length >= hygiene.minDescriptionChars;
    checks.push({
      id: "description",
      label: "PR description",
      status: passed ? "pass" : "fail",
      detail: `${length} / ${hygiene.minDescriptionChars} min chars`,
    });
  }

  if (hygiene.requireLockfileSync === true) {
    const activeBases = new Set(allPaths.map(baseNameLower));
    const missingForManifests: string[] = [];

    for (const path of allPaths) {
      if (removedPaths.has(path)) continue;
      const base = baseNameLower(path);
      for (const pair of LOCKFILE_PAIRS) {
        if (!pair.manifests.includes(base)) continue;
        const hasLockfile = pair.lockfiles.some((lock) => activeBases.has(lock));
        if (!hasLockfile) {
          missingForManifests.push(path);
        }
      }
    }

    const passed = missingForManifests.length === 0;
    checks.push({
      id: "lockfile_sync",
      label: "Lockfile sync",
      status: passed ? "pass" : "fail",
      detail: passed
        ? "Manifests and lockfiles are in sync"
        : `Missing lockfile update for: ${missingForManifests.join(", ")}`,
    });
  }

  if (hygiene.requireChangelog === true) {
    const passed = allPaths.some(isChangelogPath);
    checks.push({
      id: "changelog",
      label: "Changelog",
      status: passed ? "pass" : "fail",
      detail: passed
        ? "Changelog or changeset entry updated"
        : "No changelog or .changeset entry updated",
    });
  }

  if (hygiene.checkMigrations === true) {
    const sqlMigrations = snapshot.files.filter(
      (file) => file.status !== "removed" && isSqlMigrationPath(file.path),
    );
    if (sqlMigrations.length > 0) {
      const issues = findUnsafeMigrationStatements(sqlMigrations);
      const passed = issues.length === 0;
      checks.push({
        id: "migration_safety",
        label: "Migration safety",
        status: passed ? "pass" : "warn",
        detail: passed
          ? `Checked ${sqlMigrations.length} SQL migration file(s); no risky locking DDL found`
          : issues.slice(0, 5).join("; "),
      });
    }
  }

  return {
    checks,
    failedCount: checks.filter((c) => c.status === "fail").length,
    warnCount: checks.filter((c) => c.status === "warn").length,
    bypassed,
  };
}

function isSqlMigrationPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/").toLowerCase();
  if (!normalized.endsWith(".sql")) return false;
  return (
    normalized.includes("migrations/") ||
    normalized.includes("migrate/") ||
    normalized.includes("/db/") ||
    normalized.startsWith("db/")
  );
}

const SQL_MIGRATION_RULES: readonly { id: string; pattern: RegExp; hint: string }[] = [
  {
    id: "create_index_locking",
    pattern: /\bCREATE\s+(?:UNIQUE\s+)?INDEX\b(?!\s+CONCURRENTLY\b)/i,
    hint: "CREATE INDEX without CONCURRENTLY locks writes",
  },
  {
    id: "drop_index_locking",
    pattern: /\bDROP\s+INDEX\b(?!\s+CONCURRENTLY\b)/i,
    hint: "DROP INDEX without CONCURRENTLY locks writes",
  },
  {
    id: "drop_table",
    pattern: /\bDROP\s+TABLE\b/i,
    hint: "DROP TABLE is destructive",
  },
  {
    id: "drop_column",
    pattern: /\bALTER\s+TABLE\b[\s\S]{0,120}\bDROP\s+COLUMN\b/i,
    hint: "DROP COLUMN can break running app instances",
  },
  {
    id: "truncate_table",
    pattern: /\bTRUNCATE\b/i,
    hint: "TRUNCATE removes data destructively",
  },
  {
    id: "alter_column_type",
    pattern: /\bALTER\s+COLUMN\b[\s\S]{0,80}\bTYPE\b/i,
    hint: "ALTER COLUMN TYPE may rewrite table under lock",
  },
  {
    id: "rename_object",
    pattern: /\bRENAME\s+(?:COLUMN|TO)\b/i,
    hint: "RENAME breaks running app queries during rollout",
  },
];

function stripSqlLineComments(sql: string): string {
  return sql.replace(/--[^\n]*/g, " ").replace(/\/\*[\s\S]*?\*\//g, " ");
}

function addedLinesFromPatch(patch: string): string {
  const added: string[] = [];
  for (const line of patch.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) {
      added.push(line.slice(1));
    }
  }
  return added.join("\n");
}

function findUnsafeMigrationStatements(files: readonly Snapshot["files"][number][]): string[] {
  const issues: string[] = [];
  for (const file of files) {
    const cleaned = stripSqlLineComments(addedLinesFromPatch(file.patch));
    if (!cleaned.trim()) continue;
    for (const statement of cleaned.split(";")) {
      const normalized = statement.replace(/\s+/g, " ").trim();
      if (!normalized) continue;
      for (const rule of SQL_MIGRATION_RULES) {
        if (rule.pattern.test(normalized)) {
          issues.push(`${file.path}: ${rule.hint}`);
        }
      }
      if (
        /\bADD\s+COLUMN\b/i.test(normalized) &&
        /\bNOT\s+NULL\b/i.test(normalized) &&
        !/\bDEFAULT\b/i.test(normalized)
      ) {
        issues.push(`${file.path}: ADD COLUMN NOT NULL without DEFAULT locks/fails on existing rows`);
      }
    }
  }
  return [...new Set(issues)];
}
