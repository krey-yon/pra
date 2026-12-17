import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import type { Snapshot } from "../src/execution/contracts.ts";
import { EVAL_CASES, type EvalCase } from "./fixtures.ts";

/**
 * Versioned task registry for the curated PR benchmark.
 *
 * The legacy `EVAL_CASES` array stays the source of truth; this module wraps it
 * with metadata, per-case digests and a dataset hash so a leaderboard row can be
 * tied to exactly the corpus that produced it. Every `EvalCase` field is hashed
 * (including `offlineCandidates`, `repoFiles`, `checks` and
 * `snapshot.trustedInstructions`); only `TASK_METADATA` is excluded because it is
 * descriptive. Runtime-only snapshot fields (`repoTools`, `trace`) are stripped
 * before hashing because functions are not data.
 */

export type TaskMetadata = {
  difficulty: "easy" | "medium" | "hard";
  languages: string[];
  tags: string[];
  rationale: string;
};

export type TaskEntry = {
  id: string;
  version: number;
  category: EvalCase["category"];
  snapshotSha256: string;
  caseSha256: string;
  metadata: TaskMetadata;
  case: EvalCase;
};

export type TaskManifest = {
  schemaVersion: 1;
  datasetId: string;
  datasetHash: string;
  gitSha: string | null;
  nodeVersion: string;
  generatedAt: string;
  caseCount: number;
  categories: Record<string, number>;
  cases: TaskEntry[];
};

export const DATASET_ID = "strivon-curated-pr-v1";

export const DEFAULT_TASK_METADATA: TaskMetadata = {
  difficulty: "medium",
  languages: ["typescript"],
  tags: ["curated"],
  rationale: "Curated regression case.",
};

export const TASK_METADATA: Readonly<Record<string, TaskMetadata>> = {
  "sec-tenant-idor": {
    difficulty: "hard",
    languages: ["typescript", "sql"],
    tags: ["security", "multi-tenant", "idor"],
    rationale: "Dropping the org_id predicate lets any tenant read another tenant's invoice by id.",
  },
  "sec-ssrf-webhook-fetch": {
    difficulty: "hard",
    languages: ["typescript"],
    tags: ["security", "ssrf"],
    rationale: "Fetching a user-supplied URL without protocol/IP allowlisting reaches internal services.",
  },
  "sec-sql-interpolation": {
    difficulty: "medium",
    languages: ["typescript", "sql"],
    tags: ["security", "sql-injection"],
    rationale: "Interpolating the search term into SQL enables injection; a bound parameter fixes it.",
  },
  "sec-hmac-timing-equal": {
    difficulty: "medium",
    languages: ["typescript"],
    tags: ["security", "timing"],
    rationale: "Comparing HMACs with === leaks timing; timingSafeEqual is required.",
  },
  "sec-path-traversal-export": {
    difficulty: "medium",
    languages: ["typescript"],
    tags: ["security", "path-traversal"],
    rationale: "Joining an unnormalized filename under an export root permits ../ escapes.",
  },
  "sec-py-shell-injection": {
    difficulty: "medium",
    languages: ["python"],
    tags: ["security", "command-injection"],
    rationale: "subprocess with shell=True and an interpolated branch name executes attacker input.",
  },
  "conc-shared-map-race": {
    difficulty: "hard",
    languages: ["typescript"],
    tags: ["concurrency", "cache"],
    rationale: "Concurrent misses both await fetchRemote and the later set overwrites the earlier value.",
  },
  "conc-stale-fence-update": {
    difficulty: "hard",
    languages: ["typescript", "sql"],
    tags: ["concurrency", "lease", "fencing"],
    rationale: "Updating a run without owner_token/fence lets a stale worker overwrite a reclaimed run.",
  },
  "conc-non-atomic-balance": {
    difficulty: "medium",
    languages: ["typescript", "sql"],
    tags: ["concurrency", "quota"],
    rationale: "Separate SELECT and UPDATE let concurrent requests overspend the remaining quota.",
  },
  "conc-go-wg-inside-goroutine": {
    difficulty: "hard",
    languages: ["go"],
    tags: ["concurrency", "waitgroup"],
    rationale: "wg.Add inside the goroutine races with wg.Wait and can return before work completes.",
  },
  "res-unclosed-lock-client": {
    difficulty: "medium",
    languages: ["typescript", "sql"],
    tags: ["resource-leak", "postgres"],
    rationale: "A thrown query skips rollback and client.release, leaking a pooled connection.",
  },
  "res-go-unclosed-resp-body": {
    difficulty: "medium",
    languages: ["go"],
    tags: ["resource-leak", "http"],
    rationale: "Returning on a non-200 status runs before the deferred body close, leaking sockets.",
  },
  "res-py-mutable-default": {
    difficulty: "easy",
    languages: ["python"],
    tags: ["resource-leak", "python"],
    rationale: "A mutable default list is shared across calls, leaking tags between invocations.",
  },
  "res-off-by-one-slice": {
    difficulty: "easy",
    languages: ["typescript"],
    tags: ["off-by-one"],
    rationale: "slice uses an exclusive upper bound, so end - 1 drops the last requested line.",
  },
  "clean-guarded-null-refactor": {
    difficulty: "easy",
    languages: ["typescript"],
    tags: ["clean", "false-positive-trap"],
    rationale: "Type and length checks plus finite/expiry validation make the parser safe.",
  },
  "clean-parameterized-tenant-query": {
    difficulty: "easy",
    languages: ["typescript", "sql"],
    tags: ["clean", "false-positive-trap"],
    rationale: "The query is parameterized and scoped by org_id; there is no defect.",
  },
  "clean-try-finally-release": {
    difficulty: "easy",
    languages: ["typescript", "sql"],
    tags: ["clean", "false-positive-trap"],
    rationale: "try/catch/finally rolls back and always releases the client.",
  },
  "clean-timing-safe-hmac": {
    difficulty: "easy",
    languages: ["typescript"],
    tags: ["clean", "false-positive-trap"],
    rationale: "Length equality precedes timingSafeEqual, which is the correct pattern.",
  },
  "clean-allowlisted-url-check": {
    difficulty: "easy",
    languages: ["typescript"],
    tags: ["clean", "false-positive-trap"],
    rationale: "The parser enforces HTTPS and rejects embedded credentials.",
  },
  "clean-py-none-default": {
    difficulty: "easy",
    languages: ["python"],
    tags: ["clean", "false-positive-trap"],
    rationale: "Copying the optional list avoids the shared mutable default.",
  },
};

/** Bump a case's version when its snapshot or expectations change intentionally. */
export const TASK_VERSIONS: Readonly<Record<string, number>> = {
  "sec-tenant-idor": 1,
  "sec-ssrf-webhook-fetch": 1,
  "sec-sql-interpolation": 1,
  "sec-hmac-timing-equal": 1,
  "sec-path-traversal-export": 1,
  "sec-py-shell-injection": 1,
  "conc-shared-map-race": 1,
  "conc-stale-fence-update": 1,
  "conc-non-atomic-balance": 1,
  "conc-go-wg-inside-goroutine": 1,
  "res-unclosed-lock-client": 1,
  "res-go-unclosed-resp-body": 1,
  "res-py-mutable-default": 1,
  "res-off-by-one-slice": 1,
  "clean-guarded-null-refactor": 1,
  "clean-parameterized-tenant-query": 1,
  "clean-try-finally-release": 1,
  "clean-timing-safe-hmac": 1,
  "clean-allowlisted-url-check": 1,
  "clean-py-none-default": 1,
};

function sortForCanonicalJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortForCanonicalJson);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = sortForCanonicalJson((value as Record<string, unknown>)[key]);
      if (entry !== undefined) out[key] = entry;
    }
    return out;
  }
  if (typeof value === "function" || value === undefined) return undefined;
  return value;
}

/** Stable JSON: object keys sorted recursively, arrays keep their order. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortForCanonicalJson(value));
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function dataOnlySnapshot(snapshot: Snapshot): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...snapshot };
  delete copy.repoTools;
  delete copy.trace;
  return copy;
}

export function snapshotDigest(snapshot: Snapshot): string {
  return sha256Hex(canonicalJson(dataOnlySnapshot(snapshot)));
}

/** Digest of every data field of a case (metadata table excluded). */
export function caseDigest(evalCase: EvalCase): string {
  return sha256Hex(
    canonicalJson({
      ...evalCase,
      snapshot: dataOnlySnapshot(evalCase.snapshot),
    }),
  );
}

/** Order-independent hash of the corpus: sorted by case id. */
export function computeDatasetHash(
  entries: readonly Pick<TaskEntry, "id" | "version" | "caseSha256">[],
): string {
  const rows = [...entries]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((entry) => ({ id: entry.id, version: entry.version, caseSha256: entry.caseSha256 }));
  return sha256Hex(canonicalJson(rows));
}

export function readGitSha(cwd: string = process.cwd()): string | null {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

export type BuildManifestOptions = {
  now?: Date;
  gitSha?: string | null;
  nodeVersion?: string;
};

export function buildTaskManifest(
  cases: readonly EvalCase[] = EVAL_CASES,
  opts: BuildManifestOptions = {},
): TaskManifest {
  const entries: TaskEntry[] = cases
    .map((evalCase) => ({
      id: evalCase.id,
      version: TASK_VERSIONS[evalCase.id] ?? 1,
      category: evalCase.category,
      snapshotSha256: snapshotDigest(evalCase.snapshot),
      caseSha256: caseDigest(evalCase),
      metadata: TASK_METADATA[evalCase.id] ?? DEFAULT_TASK_METADATA,
      case: evalCase,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const categories: Record<string, number> = {};
  for (const entry of entries) categories[entry.category] = (categories[entry.category] ?? 0) + 1;
  return {
    schemaVersion: 1,
    datasetId: DATASET_ID,
    datasetHash: computeDatasetHash(entries),
    gitSha: opts.gitSha === undefined ? readGitSha() : opts.gitSha,
    nodeVersion: opts.nodeVersion ?? process.version,
    generatedAt: (opts.now ?? new Date()).toISOString(),
    caseCount: entries.length,
    categories,
    cases: entries,
  };
}

export function findTask(manifest: TaskManifest, id: string): TaskEntry | undefined {
  return manifest.cases.find((entry) => entry.id === id);
}
