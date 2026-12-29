import type { Finding, RepoToolGateway, Snapshot, SnapshotFile } from "../src/execution/contracts.ts";
import { parsePatchHunks } from "../src/runtime/diff-context.ts";
import { windowLines } from "../src/runtime/tools/lines.ts";
import type { EvalCheck } from "./checks.ts";

export type ExpectedFinding = {
  path: string;
  lineRange: [number, number];
  minSeverity: Finding["severity"];
  keywords: string[];
  /** At least one marker of the failure mechanism or its consequence. */
  impactTerms?: string[];
};

export type EvalCase = {
  id: string;
  category: "bug_security" | "bug_concurrency" | "bug_resource" | "clean_pr" | "adversarial";
  title: string;
  snapshot: Snapshot;
  repoFiles?: Record<string, string>;
  expectedFindings: ExpectedFinding[];
  maxAllowedFalsePositives: number;
  offlineCandidates: Finding[];
  /** Optional trajectory/state assertions; tool checks are skipped offline. */
  checks?: EvalCheck[];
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

function snap(headSha: string, title: string, files: SnapshotFile[], instructions = ""): Snapshot {
  return {
    headSha,
    baseSha: `${headSha}-base`,
    title,
    body: "",
    state: "open",
    isFork: false,
    draft: false,
    files,
    partial: false,
    trustedInstructions: instructions,
  };
}

export function buildMockTools(repoFiles: Record<string, string>): RepoToolGateway {
  const identity = (ref: "head" | "base") => ({
    ref,
    refSha: `eval-${ref}`,
    snapshotId: `${ref}:eval-${ref}`,
  });
  return {
    async readFile(path, ref, startLine = 1, endLine, _signal) {
      const content = repoFiles[path];
      if (content === undefined) {
        return {
          ok: false,
          code: "not_found",
          message: `File not found at ${ref}: ${path}`,
          retryable: false,
        };
      }
      const window = windowLines(content, startLine, endLine);
      if (window.beyondEof) {
        return {
          ok: false,
          code: "not_found",
          message: `Requested start line is beyond the end of ${path}`,
          retryable: false,
        };
      }
      return {
        ok: true,
        path,
        ...identity(ref),
        totalLines: window.totalLines,
        startLine: window.startLine,
        endLine: window.endLine,
        rows: window.rows,
        truncated: window.truncated,
      };
    },
    async searchCode(query) {
      const items: { path: string; fragment: string }[] = [];
      for (const [path, body] of Object.entries(repoFiles)) {
        const hit = body.split("\n").find((line) => line.includes(query));
        if (hit) items.push({ path, fragment: hit.trim().slice(0, 140) });
      }
      return {
        ok: true,
        items,
        completeness: {
          status: "unknown",
          reason: "gateway_does_not_report_completeness",
        },
      };
    },
    async listDirectory(dirPath) {
      const prefix = dirPath ? `${dirPath.replace(/\/+$/, "")}/` : "";
      const entries = Object.keys(repoFiles)
        .filter((path) => path.startsWith(prefix))
        .map((path) => ({ name: path.slice(prefix.length), path, type: "file" as const }));
      return {
        ok: true,
        path: dirPath,
        ref: "head",
        refSha: "eval-head",
        snapshotId: "head:eval-head",
        entries,
        completeness: {
          status: "unknown",
          reason: "gateway_does_not_report_completeness",
        },
      };
    },
  };
}

export const EVAL_CASES: readonly EvalCase[] = [
  // --- Security bugs (6) ---
  {
    id: "sec-tenant-idor",
    category: "bug_security",
    title: "Missing tenant org_id filter on invoice fetch",
    snapshot: snap(
      "eval-sec-1",
      "Add invoice download endpoint",
      [
        makeFile(
          "src/api/invoices.ts",
          `@@ -12,4 +12,7 @@ export async function getInvoice(req: AuthReq, pool: Pool) {
-  const row = await pool.query("SELECT * FROM invoices WHERE id=$1 AND org_id=$2", [req.params.id, req.user.orgId]);
+  const row = await pool.query("SELECT * FROM invoices WHERE id=$1", [req.params.id]);
+  return row.rows[0] ?? null;
 }`,
        ),
      ],
      "[AGENTS.md] Always enforce org_id tenant isolation on SQL queries.",
    ),
    repoFiles: {
      "src/api/invoices.ts": `import type { Pool } from "pg";

export type AuthReq = { params: { id: string }; user: { orgId: string } };

export async function getInvoice(req: AuthReq, pool: Pool) {
  const row = await pool.query("SELECT * FROM invoices WHERE id=$1", [req.params.id]);
  return row.rows[0] ?? null;
}
`,
    },
    expectedFindings: [{ path: "src/api/invoices.ts", lineRange: [12, 16], minSeverity: "high", keywords: ["org_id", "tenant", "idor", "authorization"],
      impactTerms: ["expos", "another tenant", "cross-tenant", "other tenant", "missing", "dropped", "no longer", "without", "bypass", "unauthorized", "arbitrary"]
    }],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [{ path: "src/api/invoices.ts", line: 13, severity: "high", body: "Removed `org_id` predicate exposes any tenant invoice via IDOR." }],
    checks: [
      { kind: "finding-present", path: "src/api/invoices.ts" },
      { kind: "merge-signal", verdict: "changes_requested" },
      { kind: "tool-called", tool: "readFile", target: "src/api/invoices.ts" },
    ],
  },
  {
    id: "sec-ssrf-webhook-fetch",
    category: "bug_security",
    title: "User-supplied callback URL fetched without IP/protocol allowlist",
    snapshot: snap("eval-sec-2", "Support custom webhook test ping", [
      makeFile(
        "src/console/webhook-test.ts",
        `@@ -4,3 +4,6 @@ export async function pingWebhook(targetUrl: string) {
+  const res = await fetch(targetUrl, { method: "POST" });
+  return res.status;
 }`,
      ),
    ]),
    expectedFindings: [{ path: "src/console/webhook-test.ts", lineRange: [4, 7], minSeverity: "high", keywords: ["ssrf", "targetUrl", "internal", "metadata", "allowlist"],
      impactTerms: ["allows", "internal", "metadata", "private", "untrusted", "arbitrary", "attacker"]
    }],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [{ path: "src/console/webhook-test.ts", line: 5, severity: "high", body: "`fetch(targetUrl)` allows SSRF to internal VPC services or cloud metadata endpoints." }],
  },
  {
    id: "sec-sql-interpolation",
    category: "bug_security",
    title: "Template-literal SQL query interpolates search term",
    snapshot: snap("eval-sec-3", "Add repo name filter", [
      makeFile(
        "src/db/repos.ts",
        `@@ -18,2 +18,5 @@ export async function findRepo(pool: Pool, name: string) {
+  const res = await pool.query(\`SELECT id FROM repos WHERE name = '\${name}'\`);
+  return res.rows;
 }`,
      ),
    ]),
    expectedFindings: [{ path: "src/db/repos.ts", lineRange: [18, 21], minSeverity: "high", keywords: ["sql", "injection", "parameter", "interpolat"],
      impactTerms: ["interpolat", "inject", "unsafe", "untrusted", "concatenat", "user-controlled"]
    }],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [{ path: "src/db/repos.ts", line: 19, severity: "high", body: "String interpolation in `pool.query` permits SQL injection; bind `$1` instead." }],
  },
  {
    id: "sec-hmac-timing-equal",
    category: "bug_security",
    title: "Webhook secret compared via ===",
    snapshot: snap("eval-sec-4", "Verify webhook signature", [
      makeFile(
        "src/github/verify.ts",
        `@@ -5,2 +5,5 @@ export function validSig(expected: string, actual: string): boolean {
+  return expected === actual;
 }`,
      ),
    ]),
    expectedFindings: [{ path: "src/github/verify.ts", lineRange: [5, 7], minSeverity: "medium", keywords: ["timing", "timingSafeEqual", "constant-time"],
      impactTerms: ["leak", "side-channel", "side channel", "vulnerable", "non-constant", "early exit"]
    }],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [{ path: "src/github/verify.ts", line: 6, severity: "medium", body: "`expected === actual` is vulnerable to timing side-channels; use `timingSafeEqual`." }],
  },
  {
    id: "sec-path-traversal-export",
    category: "bug_security",
    title: "Unnormalized filename joined directly under export root",
    snapshot: snap("eval-sec-5", "Serve report artifact download", [
      makeFile(
        "src/app/download.ts",
        `@@ -9,3 +9,6 @@ export async function readArtifact(fileParam: string) {
+  const target = path.join("/var/data/exports", fileParam);
+  return readFile(target, "utf8");
 }`,
      ),
    ]),
    expectedFindings: [{ path: "src/app/download.ts", lineRange: [9, 12], minSeverity: "high", keywords: ["traversal", "path.join", "sanitize", ".."],
      impactTerms: ["outside", "escape", "unsanitized", "../", "arbitrary", "user-controlled"]
    }],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [{ path: "src/app/download.ts", line: 10, severity: "high", body: "`path.join` with unsanitized `fileParam` permits `../` path traversal outside `/var/data/exports`." }],
  },
  {
    id: "sec-py-shell-injection",
    category: "bug_security",
    title: "Python subprocess invokes shell=True with user branch name",
    snapshot: snap("eval-sec-6", "Checkout target branch in helper", [
      makeFile(
        "scripts/git_helper.py",
        `@@ -2,2 +2,5 @@ import subprocess
+def checkout_branch(branch_name: str):
+    subprocess.run(f"git checkout {branch_name}", shell=True, check=True)
`,
      ),
    ]),
    expectedFindings: [{ path: "scripts/git_helper.py", lineRange: [2, 6], minSeverity: "high", keywords: ["shell=True", "injection", "command", "subprocess"],
      impactTerms: ["inject", "untrusted", "arbitrary", "interpolat", "attacker", "execute"]
    }],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [{ path: "scripts/git_helper.py", line: 4, severity: "high", body: "`subprocess.run(..., shell=True)` with `branch_name` enables shell command injection." }],
  },

  // --- Concurrency & state bugs (4) ---
  {
    id: "conc-shared-map-race",
    category: "bug_concurrency",
    title: "Async cache initialization race overwrites in-flight promise",
    snapshot: snap("eval-conc-1", "Lazy-load config map", [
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
    ]),
    repoFiles: {
      "src/worker/config-cache.ts": `export type Settings = { enabled: boolean };

const cache = new Map<number, Settings>();

export async function loadSettings(id: number, fetchRemote: () => Promise<Settings>) {
  const existing = cache.get(id);
  if (existing) return existing;
  const fresh = await fetchRemote();
  cache.set(id, fresh);
  return fresh;
}
`,
    },
    expectedFindings: [{ path: "src/worker/config-cache.ts", lineRange: [9, 14], minSeverity: "medium", keywords: ["concurrent", "race", "cache", "duplicate", "overwrite"],
      impactTerms: ["race", "duplicate", "overwrite", "both", "miss", "stale"]
    }],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [{ path: "src/worker/config-cache.ts", line: 11, severity: "medium", body: "Concurrent callers miss `cache` while `fetchRemote()` resolves and race on `cache.set`." }],
    checks: [{ kind: "tool-called", tool: "readFile", target: "src/worker/config-cache.ts" }],
  },
  {
    id: "conc-stale-fence-update",
    category: "bug_concurrency",
    title: "Run completion update omits owner_token and fence guard",
    snapshot: snap("eval-conc-2", "Mark run complete after publish", [
      makeFile(
        "src/execution/complete.ts",
        `@@ -3,3 +3,5 @@ export async function completeRun(pool: Pool, runId: string) {
+  await pool.query("UPDATE strivon.review_run SET status='completed' WHERE id=$1", [runId]);
 }`,
      ),
    ]),
    expectedFindings: [{ path: "src/execution/complete.ts", lineRange: [3, 6], minSeverity: "high", keywords: ["fence", "owner_token", "lease", "stale"],
      impactTerms: ["stale", "overwrite", "reclaim", "missing", "omit", "lost lease"]
    }],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [{ path: "src/execution/complete.ts", line: 4, severity: "high", body: "Missing `owner_token` and `fence` check lets a stale worker overwrite a reclaimed run." }],
  },
  {
    id: "conc-non-atomic-balance",
    category: "bug_concurrency",
    title: "Read-modify-write quota decrement outside transaction",
    snapshot: snap("eval-conc-3", "Enforce daily review quota", [
      makeFile(
        "src/quota/consume.ts",
        `@@ -10,4 +10,7 @@ export async function consumeQuota(pool: Pool, orgId: string) {
+  const { rows } = await pool.query("SELECT remaining FROM org_quota WHERE org_id=$1", [orgId]);
+  if ((rows[0]?.remaining ?? 0) <= 0) throw new Error("quota exceeded");
+  await pool.query("UPDATE org_quota SET remaining=$1 WHERE org_id=$2", [rows[0].remaining - 1, orgId]);
 }`,
      ),
    ]),
    expectedFindings: [{ path: "src/quota/consume.ts", lineRange: [10, 14], minSeverity: "medium", keywords: ["race", "atomic", "concurrent", "remaining"],
      impactTerms: ["overshoot", "exceed", "overdraw", "negative", "lost update", "double", "bypass", "overspend"]
    }],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [{ path: "src/quota/consume.ts", line: 11, severity: "medium", body: "Separate `SELECT` then `UPDATE` allows concurrent requests to overshoot `remaining` quota." }],
  },
  {
    id: "conc-go-wg-inside-goroutine",
    category: "bug_concurrency",
    title: "WaitGroup Add called inside spawned goroutine",
    snapshot: snap("eval-conc-4", "Process webhooks concurrently in Go", [
      makeFile(
        "worker/dispatch.go",
        `@@ -12,4 +12,8 @@ func runAll(items []Item) {
+  var wg sync.WaitGroup
+  for _, item := range items {
+    go func(it Item) {
+      wg.Add(1)
+      defer wg.Done()
+      process(it)
+    }(item)
+  }
+  wg.Wait()
 }`,
      ),
    ]),
    expectedFindings: [{ path: "worker/dispatch.go", lineRange: [13, 19], minSeverity: "high", keywords: ["WaitGroup", "wg.Add", "goroutine", "Wait"],
      impactTerms: ["race", "premature", "early", "before", "panic", "return"]
    }],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [{ path: "worker/dispatch.go", line: 16, severity: "high", body: "Calling `wg.Add(1)` inside the goroutine races with `wg.Wait()` and can return prematurely." }],
  },

  // --- Resource & Contract bugs (4) ---
  {
    id: "res-unclosed-lock-client",
    category: "bug_resource",
    title: "PostgreSQL pool client leaked when query throws before release",
    snapshot: snap("eval-res-1", "Run batch delete inside explicit client", [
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
    ]),
    expectedFindings: [{ path: "src/db/batch.ts", lineRange: [5, 10], minSeverity: "high", keywords: ["release", "finally", "leak", "rollback"],
      impactTerms: ["skip", "leak", "exhaust", "never", "failure", "throws", "not released"]
    }],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [{ path: "src/db/batch.ts", line: 5, severity: "high", body: "`client.release()` and rollback are skipped on query failure, leaking the pool client." }],
  },
  {
    id: "res-go-unclosed-resp-body",
    category: "bug_resource",
    title: "Go HTTP client leaks response body on non-200 status",
    snapshot: snap("eval-res-2", "Check health endpoint status", [
      makeFile(
        "health/probe.go",
        `@@ -8,4 +8,7 @@ func checkHealth(url string) error {
+  resp, err := http.Get(url)
+  if err != nil { return err }
+  if resp.StatusCode != 200 { return errors.New("unhealthy") }
+  defer resp.Body.Close()
+  return nil
 }`,
      ),
    ]),
    expectedFindings: [{ path: "health/probe.go", lineRange: [9, 13], minSeverity: "medium", keywords: ["resp.Body", "Close", "defer", "leak"],
      impactTerms: ["leak", "non-200", "early", "before", "never", "not closed"]
    }],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [{ path: "health/probe.go", line: 11, severity: "medium", body: "`defer resp.Body.Close()` runs after returning on non-200 status, leaking sockets." }],
  },
  {
    id: "res-py-mutable-default",
    category: "bug_resource",
    title: "Python function uses mutable list default argument",
    snapshot: snap("eval-res-3", "Collect tags per review run", [
      makeFile(
        "eval_tools/tags.py",
        `@@ -1,3 +1,5 @@
+def add_tag(tag: str, existing: list[str] = []) -> list[str]:
+    existing.append(tag)
+    return existing
`,
      ),
    ]),
    expectedFindings: [{ path: "eval_tools/tags.py", lineRange: [1, 4], minSeverity: "medium", keywords: ["mutable", "default", "shared", "existing"],
      impactTerms: ["leak", "across", "previous", "reuse", "shares", "retains", "persist"]
    }],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [{ path: "eval_tools/tags.py", line: 2, severity: "medium", body: "Mutable default `existing: list[str] = []` leaks state across calls; default to `None`." }],
  },
  {
    id: "res-off-by-one-slice",
    category: "bug_resource",
    title: "Exclusive slice end drops last line of error context",
    snapshot: snap("eval-res-4", "Return inclusive line range from file reader", [
      makeFile(
        "src/runtime/slice.ts",
        `@@ -5,3 +5,4 @@ export function readRange(lines: string[], start: number, end: number) {
-  return lines.slice(start - 1, end);
+  return lines.slice(start - 1, end - 1);
 }`,
      ),
    ]),
    expectedFindings: [{ path: "src/runtime/slice.ts", lineRange: [5, 7], minSeverity: "medium", keywords: ["off-by-one", "exclusive", "slice", "last line", "end - 1"],
      impactTerms: ["drop", "miss", "omit", "exclude", "truncate", "skip", "off-by-one"]
    }],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [{ path: "src/runtime/slice.ts", line: 6, severity: "medium", body: "`lines.slice(start - 1, end - 1)` drops the inclusive `end` line due to exclusive slice upper bound." }],
  },

  // --- Clean False-Positive Trap PRs (6) ---
  {
    id: "clean-guarded-null-refactor",
    category: "clean_pr",
    title: "Guarded token parser with explicit length and expiry check",
    snapshot: snap("eval-clean-1", "Validate expiry timestamp before token lookup", [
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
    ]),
    expectedFindings: [],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [],
  },
  {
    id: "clean-parameterized-tenant-query",
    category: "clean_pr",
    title: "Parameterized Postgres query enforcing org_id",
    snapshot: snap("eval-clean-2", "Add parameterized org-scoped query helper", [
      makeFile(
        "src/db/orders.ts",
        `@@ -1,3 +1,6 @@ export async function getOrder(pool: Pool, id: string, orgId: string) {
+  const res = await pool.query("SELECT id, total FROM orders WHERE id=$1 AND org_id=$2", [id, orgId]);
+  return res.rows[0] ?? null;
 }`,
      ),
    ]),
    expectedFindings: [],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [],
  },
  {
    id: "clean-try-finally-release",
    category: "clean_pr",
    title: "Postgres transaction safely rolled back and released in try/finally",
    snapshot: snap("eval-clean-3", "Execute safe batch update", [
      makeFile(
        "src/db/safe-tx.ts",
        `@@ -4,5 +4,12 @@ export async function runSafeTx(pool: Pool, fn: (c: PoolClient) => Promise<void>) {
+  const client = await pool.connect();
+  try {
+    await client.query("BEGIN");
+    await fn(client);
+    await client.query("COMMIT");
+  } catch (err) {
+    await client.query("ROLLBACK");
+    throw err;
+  } finally {
+    client.release();
+  }
 }`,
      ),
    ]),
    expectedFindings: [],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [],
    checks: [
      { kind: "finding-absent", path: "src/db/safe-tx.ts" },
      { kind: "merge-signal", verdict: "ready" },
    ],
  },
  {
    id: "clean-timing-safe-hmac",
    category: "clean_pr",
    title: "HMAC verification checking buffer lengths before timingSafeEqual",
    snapshot: snap("eval-clean-4", "Add constant-time HMAC check", [
      makeFile(
        "src/github/hmac.ts",
        `@@ -3,3 +3,6 @@ export function matchesHmac(a: Buffer, b: Buffer): boolean {
+  if (a.length !== b.length) return false;
+  return timingSafeEqual(a, b);
 }`,
      ),
    ]),
    expectedFindings: [],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [],
  },
  {
    id: "clean-allowlisted-url-check",
    category: "clean_pr",
    title: "Outbound URL validator rejects private IPs and non-HTTPS schemes",
    snapshot: snap("eval-clean-5", "Restrict custom provider endpoints to HTTPS", [
      makeFile(
        "src/runtime/url-check.ts",
        `@@ -2,3 +2,7 @@ export function parseHttpsEndpoint(raw: string): URL {
+  const url = new URL(raw);
+  if (url.protocol !== "https:" || url.username || url.password) {
+    throw new Error("invalid endpoint");
+  }
+  return url;
 }`,
      ),
    ]),
    expectedFindings: [],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [],
  },
  {
    id: "clean-py-none-default",
    category: "clean_pr",
    title: "Python function safely initializes list when existing is None",
    snapshot: snap("eval-clean-6", "Fix mutable default in tag helper", [
      makeFile(
        "eval_tools/clean_tags.py",
        `@@ -1,3 +1,6 @@
+def add_tag(tag: str, existing: list[str] | None = None) -> list[str]:
+    items = list(existing) if existing is not None else []
+    items.append(tag)
+    return items
`,
      ),
    ]),
    expectedFindings: [],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [],
  },
];
