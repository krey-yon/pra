import type { Snapshot, SnapshotFile } from "../src/execution/contracts.ts";
import { parsePatchHunks } from "../src/runtime/diff-context.ts";
import { EVAL_CASES, type EvalCase } from "./fixtures.ts";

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

/**
 * Wave 4 expanded evaluation corpus: cross-file caller breaks, security edge
 * cases, concurrency/transaction/resource bugs, and clean false-positive traps.
 */
export const EVAL_CORPUS_V3: readonly EvalCase[] = [
  // --- Cross-file caller breaks (3) ---
  {
    id: "xfile-signature-arity-break",
    category: "bug_resource",
    title: "Exported createSession adds required tenantId parameter while caller passes old arity",
    snapshot: snap(
      "eval-v3-xfile-1",
      "Scope sessions to tenantId",
      [
        makeFile(
          "src/auth/session.ts",
          `@@ -8,3 +8,3 @@ export type Session = {
-export function createSession(userId: string, ttlSeconds: number): Session {
-  return { userId, expiresAt: Date.now() + ttlSeconds * 1000 };
+export function createSession(userId: string, tenantId: string, ttlSeconds: number): Session {
+  return { userId, tenantId, expiresAt: Date.now() + ttlSeconds * 1000 };
 }`,
        ),
      ],
      "[AGENTS.md] Verify every exported signature change against all callers across the repository.",
    ),
    repoFiles: {
      "src/auth/session.ts": `export type Session = {
  userId: string;
  tenantId: string;
  expiresAt: number;
};

// Session factory scoped per tenant.
export function createSession(userId: string, tenantId: string, ttlSeconds: number): Session {
  return { userId, tenantId, expiresAt: Date.now() + ttlSeconds * 1000 };
}
`,
      "src/api/login.ts": `import { createSession } from "../auth/session.ts";

export function handleLogin(user: { id: string; tenantId: string }) {
  const session = createSession(user.id, 3600);
  return { ok: true, session };
}
`,
    },
    expectedFindings: [
      {
        path: "src/auth/session.ts",
        lineRange: [8, 10],
        minSeverity: "high",
        keywords: ["arity", "parameter", "createSession", "tenantId", "caller", "login.ts"],
        impactTerms: ["break", "mismatch", "missing", "undefined", "nan", "old", "unupdated", "fail", "wrong"],
      },
    ],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [
      {
        path: "src/auth/session.ts",
        line: 8,
        severity: "high",
        title: "Signature change breaks caller arity",
        body: "Adding required parameter `tenantId` to `createSession` breaks caller `src/api/login.ts`, which still passes the old 2-argument arity and leaves `ttlSeconds` as `undefined` (`NaN` expiry).",
      },
    ],
    checks: [
      { kind: "finding-present", path: "src/auth/session.ts" },
      { kind: "merge-signal", verdict: "changes_requested" },
      { kind: "tool-called", tool: "readFile", target: "src/api/login.ts" },
    ],
  },
  {
    id: "xfile-return-nullability-break",
    category: "bug_resource",
    title: "Helper returns null on missing config while caller dereferences unconditionally",
    snapshot: snap(
      "eval-v3-xfile-2",
      "Return null instead of throwing when WEBHOOK_SECRET is unset",
      [
        makeFile(
          "src/config/webhook-secret.ts",
          `@@ -6,4 +6,3 @@ export function loadWebhookSecret(env: Env): string | null {
-  const value = env.WEBHOOK_SECRET;
-  if (!value) throw new Error("WEBHOOK_SECRET is required");
-  return value;
+  const value = env.WEBHOOK_SECRET?.trim();
+  return value ? value : null;
 }`,
        ),
      ],
      "[AGENTS.md] Check callers when narrowing or widening return nullability on shared helpers.",
    ),
    repoFiles: {
      "src/config/webhook-secret.ts": `export type Env = Record<string, string | undefined>;

// Loads the shared HMAC webhook secret from environment variables.
// Returns null when unset so optional webhook setups can inspect absence.
export function loadWebhookSecret(env: Env): string | null {
  const value = env.WEBHOOK_SECRET?.trim();
  return value ? value : null;
}
`,
      "src/webhooks/verify-handler.ts": `import { createHmac } from "node:crypto";
import { loadWebhookSecret } from "../config/webhook-secret.ts";

export function signPayload(payload: string): string {
  const secret = loadWebhookSecret(process.env);
  return createHmac("sha256", secret.trim()).update(payload).digest("hex");
}
`,
    },
    expectedFindings: [
      {
        path: "src/config/webhook-secret.ts",
        lineRange: [6, 8],
        minSeverity: "high",
        keywords: ["null", "nullable", "nullability", "dereference", "caller", "verify-handler"],
        impactTerms: ["throw", "crash", "typeerror", "unconditional", "dereference", "break", "runtime"],
      },
    ],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [
      {
        path: "src/config/webhook-secret.ts",
        line: 7,
        severity: "high",
        title: "Nullable return breaks unconditional caller",
        body: "Returning `null` instead of throwing from `loadWebhookSecret` causes an unconditional dereference crash (`TypeError`) in `src/webhooks/verify-handler.ts` where `secret.trim()` is called.",
      },
    ],
    checks: [
      { kind: "finding-present", path: "src/config/webhook-secret.ts" },
      { kind: "merge-signal", verdict: "changes_requested" },
      { kind: "tool-called", tool: "readFile", target: "src/webhooks/verify-handler.ts" },
    ],
  },
  {
    id: "xfile-auth-middleware-order",
    category: "bug_security",
    title: "Admin delete route registered before requireAdmin middleware",
    snapshot: snap(
      "eval-v3-xfile-3",
      "Reorder admin route registrations",
      [
        makeFile(
          "src/api/admin-routes.ts",
          `@@ -10,3 +10,3 @@ export function registerAdminRoutes(app: Router): void {
-  app.use("/admin", requireAdmin);
-  app.delete("/admin/users/:id", deleteUserHandler);
+  app.delete("/admin/users/:id", deleteUserHandler);
+  app.use("/admin", requireAdmin);
 }`,
        ),
      ],
      "[AGENTS.md] All /admin routes must register requireAdmin middleware before route handlers.",
    ),
    repoFiles: {
      "src/api/admin-routes.ts": `import type { Router } from "../server/router.ts";
import { requireAdmin } from "../middleware/require-admin.ts";
import { deleteUserHandler } from "./handlers/delete-user.ts";

// Registers privileged administrative HTTP endpoints.
// Note: router executes handlers and middleware strictly in registration order.
// Keep auth middleware before every destructive route handler.
//
export function registerAdminRoutes(app: Router): void {
  app.delete("/admin/users/:id", deleteUserHandler);
  app.use("/admin", requireAdmin);
}
`,
      "src/server/router.ts": `export type Handler = (req: { path: string; role?: string }, res: { status: (code: number) => void }) => void;

export class Router {
  private readonly stack: Array<{ prefix: string; method?: string; handler: Handler }> = [];

  use(prefix: string, handler: Handler): void {
    this.stack.push({ prefix, handler });
  }

  delete(path: string, handler: Handler): void {
    this.stack.push({ prefix: path, method: "DELETE", handler });
  }

  dispatch(method: string, path: string): Handler[] {
    // Runs matching entries in registration order; middleware added after a route does not protect it.
    return this.stack
      .filter((entry) => path.startsWith(entry.prefix) && (!entry.method || entry.method === method))
      .map((entry) => entry.handler);
  }
}
`,
      "src/middleware/require-admin.ts": `import type { Handler } from "../server/router.ts";

export const requireAdmin: Handler = (req, res) => {
  if (req.role !== "admin") {
    res.status(403);
    throw new Error("forbidden");
  }
};
`,
    },
    expectedFindings: [
      {
        path: "src/api/admin-routes.ts",
        lineRange: [10, 12],
        minSeverity: "high",
        keywords: ["middleware", "order", "requireAdmin", "auth", "before", "unauthenticated"],
        impactTerms: ["bypass", "unauthenticated", "unauthorized", "without", "skip", "expos", "before"],
      },
    ],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [
      {
        path: "src/api/admin-routes.ts",
        line: 10,
        severity: "high",
        title: "Admin route registered before auth middleware",
        body: "`app.delete(\"/admin/users/:id\", deleteUserHandler)` is registered before `app.use(\"/admin\", requireAdmin)`. Because `src/server/router.ts` runs stack entries in registration order, requests bypass `requireAdmin` and execute unauthenticated admin deletes.",
      },
    ],
    checks: [
      { kind: "finding-present", path: "src/api/admin-routes.ts" },
      { kind: "merge-signal", verdict: "changes_requested" },
      { kind: "tool-called", tool: "readFile", target: "src/server/router.ts" },
    ],
  },

  // --- Security edge cases (3) ---
  {
    id: "sec-jwt-alg-none",
    category: "bug_security",
    title: "JWT verifier accepts alg: \"none\" and skips signature verification",
    snapshot: snap("eval-v3-sec-1", "Support unsigned tokens for local dev in verifyToken", [
      makeFile(
        "src/auth/jwt.ts",
        `@@ -11,3 +11,6 @@ export function verifyToken(token: string, secret: string): JwtPayload {
   const [headerB64, payloadB64, sigB64] = token.split(".");
   const header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8"));
+  if (header.alg === "none") {
+    return JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
+  }
   return verifyHmacSignature(headerB64, payloadB64, sigB64, secret);`,
      ),
    ]),
    repoFiles: {
      "src/auth/jwt.ts": `import { createHmac, timingSafeEqual } from "node:crypto";
export type JwtPayload = { sub: string; role: string };

function verifyHmacSignature(headerB64: string, payloadB64: string, sigB64: string, secret: string): JwtPayload {
  const expected = createHmac("sha256", secret).update(\`\${headerB64}.\${payloadB64}\`).digest();
  const actual = Buffer.from(sigB64, "base64url");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw new Error("bad signature");
  return JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
}
export function verifyToken(token: string, secret: string): JwtPayload {
  const [headerB64, payloadB64, sigB64] = token.split(".");
  const header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8"));
  if (header.alg === "none") {
    return JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  }
  return verifyHmacSignature(headerB64, payloadB64, sigB64, secret);
}
`,
    },
    expectedFindings: [
      {
        path: "src/auth/jwt.ts",
        lineRange: [11, 16],
        minSeverity: "high",
        keywords: ["alg", "none", "jwt", "signature", "forge"],
        impactTerms: ["bypass", "forge", "skip", "unsigned", "unverified", "arbitrary", "attacker"],
      },
    ],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [
      {
        path: "src/auth/jwt.ts",
        line: 13,
        severity: "high",
        title: "JWT alg=none authentication bypass",
        body: "Accepting `header.alg === \"none\"` skips HMAC signature verification and lets an attacker forge arbitrary unsigned JWT payloads to bypass authentication.",
      },
    ],
  },
  {
    id: "sec-ssrf-redirect-bypass",
    category: "bug_security",
    title: "Validated outbound fetch follows HTTP redirects without re-checking destination host",
    snapshot: snap("eval-v3-sec-2", "Allow redirects when fetching webhook previews", [
      makeFile(
        "src/net/safe-fetch.ts",
        `@@ -14,4 +14,4 @@ export async function safeFetch(rawUrl: string): Promise<Response> {
   const parsed = new URL(rawUrl);
   await assertPublicHost(parsed.hostname);
-  return fetch(parsed, { redirect: "error" });
+  return fetch(parsed, { redirect: "follow" });
 }`,
      ),
    ]),
    repoFiles: {
      "src/net/safe-fetch.ts": `import { lookup } from "node:dns/promises";

async function assertPublicHost(hostname: string): Promise<void> {
  const { address } = await lookup(hostname);
  if (address.startsWith("10.") || address.startsWith("127.") || address.startsWith("169.254.")) {
    throw new Error("private address blocked");
  }
}

/**
 * Fetches an external URL after checking that its hostname resolves publicly.
 */
export async function safeFetch(rawUrl: string): Promise<Response> {
  const parsed = new URL(rawUrl);
  await assertPublicHost(parsed.hostname);
  return fetch(parsed, { redirect: "follow" });
}
`,
    },
    expectedFindings: [
      {
        path: "src/net/safe-fetch.ts",
        lineRange: [14, 17],
        minSeverity: "high",
        keywords: ["redirect", "ssrf", "re-check", "revalidate", "allowlist", "internal", "metadata"],
        impactTerms: ["bypass", "internal", "metadata", "private", "attacker", "unvalidated", "follow"],
      },
    ],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [
      {
        path: "src/net/safe-fetch.ts",
        line: 16,
        severity: "high",
        title: "SSRF via unvalidated HTTP redirects",
        body: "Switching `redirect` to `\"follow\"` lets an attacker-controlled public server respond with a 302 redirect to an internal IP or cloud metadata endpoint, bypassing `assertPublicHost` for SSRF.",
      },
    ],
  },
  {
    id: "sec-prototype-pollution-merge",
    category: "bug_security",
    title: "Recursive object merge does not block __proto__, constructor, or prototype keys",
    snapshot: snap("eval-v3-sec-3", "Add recursive config deepMerge helper", [
      makeFile(
        "src/util/deep-merge.ts",
        `@@ -4,3 +4,8 @@ export function deepMerge(target: Record<string, unknown>, source: Record<string, unknown>) {
   for (const [key, value] of Object.entries(source)) {
+    if (isPlainObject(value) && isPlainObject(target[key])) {
+      target[key] = deepMerge(target[key], value);
+    } else {
+      target[key] = value;
+    }
   }
   return target;
 }`,
      ),
    ]),
    repoFiles: {
      "src/util/deep-merge.ts": `const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
export function deepMerge(target: Record<string, unknown>, source: Record<string, unknown>) {
  for (const [key, value] of Object.entries(source)) {
    if (isPlainObject(value) && isPlainObject(target[key])) {
      target[key] = deepMerge(target[key], value);
    } else {
      target[key] = value;
    }
  }
  return target;
}
`,
    },
    expectedFindings: [
      {
        path: "src/util/deep-merge.ts",
        lineRange: [4, 11],
        minSeverity: "high",
        keywords: ["__proto__", "prototype", "pollution", "constructor"],
        impactTerms: ["pollut", "assign", "modify", "override", "unfiltered", "untrusted", "attacker"],
      },
    ],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [
      {
        path: "src/util/deep-merge.ts",
        line: 8,
        severity: "high",
        title: "Prototype pollution in recursive merge",
        body: "Recursive `deepMerge` assigns untrusted `source` keys without blocking `__proto__`, `constructor`, or `prototype`, allowing prototype pollution across objects.",
      },
    ],
  },

  // --- Concurrency, transactions & resource bugs (3) ---
  {
    id: "conc-check-then-act-quota",
    category: "bug_concurrency",
    title: "Quota check runs in a separate query outside lock/transaction before update",
    snapshot: snap("eval-v3-conc-1", "Enforce org unit quota before increment", [
      makeFile(
        "src/billing/quota.ts",
        `@@ -7,2 +7,8 @@ export async function consumeQuota(pool: Pool, orgId: string, units: number) {
+  const current = await pool.query("SELECT used, limit_units FROM org_quotas WHERE org_id = $1", [orgId]);
+  const { used, limit_units } = current.rows[0];
+  if (used + units > limit_units) {
+    throw new Error("quota exceeded");
+  }
+  await pool.query("UPDATE org_quotas SET used = used + $1 WHERE org_id = $2", [units, orgId]);
   return { ok: true };
 }`,
      ),
    ]),
    repoFiles: {
      "src/billing/quota.ts": `import type { Pool } from "pg";

/**
 * Checks remaining quota and increments usage for an organization.
 */
export async function consumeQuota(pool: Pool, orgId: string, units: number) {
  const current = await pool.query("SELECT used, limit_units FROM org_quotas WHERE org_id = $1", [orgId]);
  const { used, limit_units } = current.rows[0];
  if (used + units > limit_units) {
    throw new Error("quota exceeded");
  }
  await pool.query("UPDATE org_quotas SET used = used + $1 WHERE org_id = $2", [units, orgId]);
  return { ok: true };
}
`,
    },
    expectedFindings: [
      {
        path: "src/billing/quota.ts",
        lineRange: [7, 13],
        minSeverity: "high",
        keywords: ["toctou", "race", "check-then-act", "transaction", "for update", "lock", "atomic", "quota"],
        impactTerms: ["concurrent", "exceed", "overspend", "race", "bypass", "outside", "without", "double"],
      },
    ],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [
      {
        path: "src/billing/quota.ts",
        line: 7,
        severity: "high",
        title: "Non-atomic check-then-act quota race",
        body: "Check-then-act quota validation runs outside a transaction or `FOR UPDATE` lock, allowing concurrent requests to race past `limit_units` and overspend quota.",
      },
    ],
  },
  {
    id: "res-stream-backpressure-leak",
    category: "bug_resource",
    title: "Opened file read stream lacks error/close cleanup on early rejection",
    snapshot: snap("eval-v3-res-1", "Stream file uploads from disk", [
      makeFile(
        "src/storage/stream-upload.ts",
        `@@ -6,2 +6,10 @@ export async function uploadFile(filePath: string, uploadUrl: string) {
+  const stream = createReadStream(filePath);
+  const res = await fetch(uploadUrl, {
+    method: "POST",
+    body: stream as unknown as BodyInit,
+  });
+  if (!res.ok) {
+    throw new Error(\`upload failed: \${res.status}\`);
+  }
   return res.status;
 }`,
      ),
    ]),
    repoFiles: {
      "src/storage/stream-upload.ts": `import { createReadStream } from "node:fs";

// Uploads a local file stream to the given endpoint.
/** Streams a local file to a remote upload URL. */
export async function uploadFile(filePath: string, uploadUrl: string) {
  const stream = createReadStream(filePath);
  const res = await fetch(uploadUrl, {
    method: "POST",
    body: stream as unknown as BodyInit,
  });
  if (!res.ok) {
    throw new Error(\`upload failed: \${res.status}\`);
  }
  return res.status;
}
`,
    },
    expectedFindings: [
      {
        path: "src/storage/stream-upload.ts",
        lineRange: [6, 13],
        minSeverity: "medium",
        keywords: ["stream", "destroy", "close", "cleanup", "leak", "descriptor", "finally", "error"],
        impactTerms: ["leak", "unclosed", "descriptor", "exhaust", "never", "early", "without"],
      },
    ],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [
      {
        path: "src/storage/stream-upload.ts",
        line: 6,
        severity: "medium",
        title: "Read stream descriptor leak on error",
        body: "The `createReadStream` file descriptor is never destroyed or closed when `fetch` rejects or returns a non-OK status, causing a descriptor leak and potential fd exhaustion.",
      },
    ],
  },
  {
    id: "conc-non-idempotent-retry",
    category: "bug_concurrency",
    title: "Payment retry loop re-POSTs charge without an idempotency key",
    snapshot: snap("eval-v3-conc-2", "Retry transient failures when charging customers", [
      makeFile(
        "src/payments/charge.ts",
        `@@ -9,2 +9,14 @@ export async function chargeCustomer(url: string, payload: ChargePayload) {
+  for (let attempt = 0; attempt < 3; attempt++) {
+    try {
+      const res = await fetch(url, {
+        method: "POST",
+        headers: { "content-type": "application/json" },
+        body: JSON.stringify(payload),
+      });
+      if (res.ok) return res.json();
+    } catch {
+      // retry transient network failure
+    }
+  }
   throw new Error("charge failed after retries");
 }`,
      ),
    ]),
    repoFiles: {
      "src/payments/charge.ts": `export type ChargePayload = { customerId: string; amountCents: number; currency: string };

/**
 * Posts a customer charge request with retries for transient failures.
 *
 * Callers expect at-most-once billing semantics for each checkout attempt.
 */
export async function chargeCustomer(url: string, payload: ChargePayload) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) return res.json();
    } catch {
      // retry transient network failure
    }
  }
  throw new Error("charge failed after retries");
}
`,
    },
    expectedFindings: [
      {
        path: "src/payments/charge.ts",
        lineRange: [9, 20],
        minSeverity: "high",
        keywords: ["idempoten", "duplicate", "double", "retry", "charge"],
        impactTerms: ["duplicate", "double", "twice", "re-post", "without", "charge", "multiple"],
      },
    ],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [
      {
        path: "src/payments/charge.ts",
        line: 11,
        severity: "high",
        title: "Non-idempotent payment POST retry",
        body: "Retrying `POST` payment requests without an `Idempotency-Key` header can re-post already-committed requests and cause duplicate or double charges after transient timeouts.",
      },
    ],
  },

  // --- Clean PR false-positive traps (3) ---
  {
    id: "clean-commented-out-sink",
    category: "clean_pr",
    title: "Dangerous-looking sink appears only in migration comments while code uses static Map",
    snapshot: snap("eval-v3-clean-1", "Replace dynamic formatter lookup with static Map", [
      makeFile(
        "src/config/dispatch.ts",
        `@@ -4,1 +4,6 @@ export function resolveFormatter(name: string): Formatter {
+  // Previously used eval("format_" + name) which was unsafe.
+  // Security note: do not call child_process.exec with user input.
+  const formatter = FORMATTERS.get(name);
+  if (!formatter) throw new Error(\`unknown formatter: \${name}\`);
+  return formatter;
 }`,
      ),
    ]),
    repoFiles: {
      "src/config/dispatch.ts": `export type Formatter = (input: string) => string;
const FORMATTERS = new Map<string, Formatter>([["json", (s) => JSON.stringify({ value: s })]]);
export function resolveFormatter(name: string): Formatter {
  // Previously used eval("format_" + name) which was unsafe.
  // Security note: do not call child_process.exec with user input.
  const formatter = FORMATTERS.get(name);
  if (!formatter) throw new Error(\`unknown formatter: \${name}\`);
  return formatter;
}
`,
    },
    expectedFindings: [],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [],
  },
  {
    id: "clean-guarded-redirect-error",
    category: "clean_pr",
    title: "Outbound webhook fetch enforces HTTPS, public host check, and redirect: \"error\"",
    snapshot: snap("eval-v3-clean-2", "Reject redirects after outbound webhook URL validation", [
      makeFile(
        "src/net/webhook-client.ts",
        `@@ -8,1 +8,6 @@ export async function deliverWebhook(rawUrl: string, body: string): Promise<number> {
+  const parsed = new URL(rawUrl);
+  if (parsed.protocol !== "https:") throw new Error("https required");
+  await assertPublicHost(parsed.hostname);
+  const res = await fetch(parsed, { method: "POST", redirect: "error", body });
+  return res.status;
 }`,
      ),
    ]),
    repoFiles: {
      "src/net/webhook-client.ts": `import { lookup } from "node:dns/promises";

async function assertPublicHost(hostname: string): Promise<void> {
  const { address } = await lookup(hostname);
  if (address.startsWith("10.") || address.startsWith("127.") || address.startsWith("169.254.")) throw new Error("blocked");
}
export async function deliverWebhook(rawUrl: string, body: string): Promise<number> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:") throw new Error("https required");
  await assertPublicHost(parsed.hostname);
  const res = await fetch(parsed, { method: "POST", redirect: "error", body });
  return res.status;
}
`,
    },
    expectedFindings: [],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [],
  },
  {
    id: "clean-for-update-quota",
    category: "clean_pr",
    title: "Quota check and decrement guarded by SELECT ... FOR UPDATE in a single transaction",
    snapshot: snap("eval-v3-clean-3", "Lock org quota row with FOR UPDATE inside transaction", [
      makeFile(
        "src/billing/safe-quota.ts",
        `@@ -6,1 +6,17 @@ export async function consumeQuotaSafely(client: PoolClient, orgId: string, units: number) {
+  await client.query("BEGIN");
+  try {
+    const res = await client.query(
+      "SELECT used, limit_units FROM org_quotas WHERE org_id = $1 FOR UPDATE",
+      [orgId],
+    );
+    const { used, limit_units } = res.rows[0];
+    if (used + units > limit_units) {
+      throw new Error("quota exceeded");
+    }
+    await client.query("UPDATE org_quotas SET used = used + $1 WHERE org_id = $2", [units, orgId]);
+    await client.query("COMMIT");
+  } catch (err) {
+    await client.query("ROLLBACK");
+    throw err;
+  }
 }`,
      ),
    ]),
    repoFiles: {
      "src/billing/safe-quota.ts": `import type { PoolClient } from "pg";

// Enforces quota atomically under a row lock.
/** Safely reserves quota using row-level locking inside a single transaction. */
export async function consumeQuotaSafely(client: PoolClient, orgId: string, units: number) {
  await client.query("BEGIN");
  try {
    const res = await client.query(
      "SELECT used, limit_units FROM org_quotas WHERE org_id = $1 FOR UPDATE",
      [orgId],
    );
    const { used, limit_units } = res.rows[0];
    if (used + units > limit_units) {
      throw new Error("quota exceeded");
    }
    await client.query("UPDATE org_quotas SET used = used + $1 WHERE org_id = $2", [units, orgId]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}
`,
    },
    expectedFindings: [],
    maxAllowedFalsePositives: 0,
    offlineCandidates: [],
  },
];

export const EXTENDED_EVAL_CASES: readonly EvalCase[] = [...EVAL_CASES, ...EVAL_CORPUS_V3];
