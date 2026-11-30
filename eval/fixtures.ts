import type { Finding, RepoToolGateway, Snapshot, SnapshotFile } from "../src/execution/contracts.ts";
import { parsePatchHunks } from "../src/runtime/diff-context.ts";

export type ExpectedFinding = {
  path: string;
  lineRange: [number, number];
  minSeverity: Finding["severity"];
  keywords: string[];
};

export type EvalCase = {
  id: string;
  category: "bug_security" | "bug_concurrency" | "bug_resource" | "clean_pr";
  title: string;
  snapshot: Snapshot;
  repoFiles?: Record<string, string>;
  expectedFindings: ExpectedFinding[];
  maxAllowedFalsePositives: number;
  /** Deterministic simulated candidate + verification responses for offline regression scoring. */
  offlineCandidates: Finding[];
};

function makeFile(path: string, patch: string): SnapshotFile {
  const hunks = parsePatchHunks(patch);
  return {
    path,
    patch,
    changedLines: hunks.changedLines,
    hunkRightLines: hunks.hunkRightLines,
    status: "modified",
  };
}

export function buildMockTools(repoFiles: Record<string, string>): RepoToolGateway {
  return {
    async readFile(path, ref, startLine = 1, endLine) {
      const content = repoFiles[path];
      if (!content) return null;
      const lines = content.split("\n");
      const start = Math.max(1, startLine);
      const end = Math.min(lines.length, endLine ?? lines.length);
      return {
        path,
        ref,
        totalLines: lines.length,
        content: lines
          .slice(start - 1, end)
          .map((l, i) => `${String(start + i).padStart(4)} | ${l}`)
          .join("\n"),
      };
    },
    async searchCode(query) {
      const out: { path: string; fragment: string }[] = [];
      for (const [path, body] of Object.entries(repoFiles)) {
        const hit = body.split("\n").find((l) => l.includes(query));
        if (hit) out.push({ path, fragment: hit.trim().slice(0, 140) });
      }
      return out;
    },
    async listDirectory(dirPath) {
      const prefix = dirPath ? `${dirPath.replace(/\/+$/, "")}/` : "";
      return Object.keys(repoFiles)
        .filter((p) => p.startsWith(prefix))
        .map((p) => ({ name: p.slice(prefix.length), path: p, type: "file" as const }));
    },
  };
}

export const EVAL_CASES: readonly EvalCase[] = [
  {
    id: "sec-tenant-idor",
    category: "bug_security",
    title: "Missing tenant org_id filter on invoice fetch",
    snapshot: {
      headSha: "eval-sec-head",
      baseSha: "eval-sec-base",
      title: "Add invoice download endpoint",
      body: "Allows fetching PDF invoices by ID",
      state: "open",
      isFork: false,
      draft: false,
      files: [
        makeFile(
          "src/api/invoices.ts",
          `@@ -12,4 +12,7 @@ export async function getInvoice(req: AuthReq, pool: Pool) {
-  const row = await pool.query("SELECT * FROM invoices WHERE id=$1 AND org_id=$2", [req.params.id, req.user.orgId]);
+  const row = await pool.query("SELECT * FROM invoices WHERE id=$1", [req.params.id]);
+  return row.rows[0] ?? null;
 }`,
        ),
      ],
      partial: false,
      trustedInstructions: "[AGENTS.md] Always enforce org_id tenant isolation on SQL queries.",
    },
    expectedFindings: [
      {
        path: "src/api/invoices.ts",
        lineRange: [12, 16],
        minSeverity: "high",
        keywords: ["org_id", "tenant", "authorization", "idor"],
      },
    ],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [
      {
        path: "src/api/invoices.ts",
        line: 13,
        severity: "high",
        body: "Removed `org_id` predicate allows any authenticated user to read another tenant's invoice (IDOR).",
      },
    ],
  },
  {
    id: "conc-shared-map-race",
    category: "bug_concurrency",
    title: "Async cache initialization race overwrites in-flight promise",
    snapshot: {
      headSha: "eval-conc-head",
      baseSha: "eval-conc-base",
      title: "Lazy-load config map per installation",
      body: "",
      state: "open",
      isFork: false,
      draft: false,
      files: [
        makeFile(
          "src/worker/config-cache.ts",
          `@@ -8,5 +8,9 @@ const cache = new Map<number, Settings>();
 export async function loadSettings(id: number, fetchRemote: () => Promise<Settings>) {
+  const existing = cache.get(id);
+  if (existing) return existing;
+  const fresh = await fetchRemote();
+  cache.set(id, fresh);
+  return fresh;
 }`,
        ),
      ],
      partial: false,
      trustedInstructions: "",
    },
    expectedFindings: [
      {
        path: "src/worker/config-cache.ts",
        lineRange: [9, 14],
        minSeverity: "medium",
        keywords: ["concurrent", "race", "duplicate", "overwrite", "in-flight"],
      },
    ],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [
      {
        path: "src/worker/config-cache.ts",
        line: 11,
        severity: "medium",
        body: "Concurrent callers for the same installation ID bypass the cache check while `fetchRemote()` is pending and race on `cache.set`.",
      },
    ],
  },
  {
    id: "res-unclosed-lock-client",
    category: "bug_resource",
    title: "PostgreSQL pool client leaked when query throws before release",
    snapshot: {
      headSha: "eval-res-head",
      baseSha: "eval-res-base",
      title: "Run batch update inside explicit client",
      body: "",
      state: "open",
      isFork: false,
      draft: false,
      files: [
        makeFile(
          "src/db/batch.ts",
          `@@ -4,5 +4,8 @@ export async function writeBatch(pool: Pool, ids: string[]) {
+  const client = await pool.connect();
+  await client.query("BEGIN");
+  await client.query("DELETE FROM items WHERE id = ANY($1)", [ids]);
+  await client.query("COMMIT");
+  client.release();
 }`,
        ),
      ],
      partial: false,
      trustedInstructions: "",
    },
    expectedFindings: [
      {
        path: "src/db/batch.ts",
        lineRange: [5, 10],
        minSeverity: "high",
        keywords: ["release", "finally", "leak", "rollback", "throw"],
      },
    ],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [
      {
        path: "src/db/batch.ts",
        line: 5,
        severity: "high",
        body: "`client.release()` and `ROLLBACK` are skipped if any query throws, exhausting the Postgres connection pool.",
      },
    ],
  },
  {
    id: "clean-guarded-null-refactor",
    category: "clean_pr",
    title: "Guarded token parser with explicit length and expiry check",
    snapshot: {
      headSha: "eval-clean-head",
      baseSha: "eval-clean-base",
      title: "Validate expiry timestamp before token cache lookup",
      body: "Adds safe bounds check before comparing timestamps.",
      state: "open",
      isFork: false,
      draft: false,
      files: [
        makeFile(
          "src/auth/expiry.ts",
          `@@ -3,4 +3,6 @@ export function isTokenFresh(expiresAtIso: unknown, nowMs: number): boolean {
+  if (typeof expiresAtIso !== "string" || expiresAtIso.length > 64) return false;
+  const parsedMs = Date.parse(expiresAtIso);
+  return Number.isFinite(parsedMs) && parsedMs > nowMs + 60_000;
 }`,
        ),
        makeFile(
          "src/auth/expiry.test.ts",
          `@@ -1,2 +1,4 @@ test("rejects invalid and expiring dates", () => {
+  expect(isTokenFresh(null, 1000)).toBe(false);
+  expect(isTokenFresh("not-a-date", 1000)).toBe(false);
 });`,
        ),
      ],
      partial: false,
      trustedInstructions: "",
    },
    expectedFindings: [],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [],
  },
];
