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

  return {
    checks,
    failedCount: checks.filter((c) => c.status === "fail").length,
    warnCount: checks.filter((c) => c.status === "warn").length,
    bypassed,
  };
}
