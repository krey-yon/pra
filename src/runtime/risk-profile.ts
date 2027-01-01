import type { SnapshotFile } from "../execution/contracts.ts";

export type RiskCategory =
  | "security_auth"
  | "concurrency_state"
  | "api_contract"
  | "resource_lifecycle"
  | "test_gaps";

export type RiskProfile = {
  categories: RiskCategory[];
  summary: string;
  guidance: string[];
};

const securityImports = new Set([
  "crypto",
  "node:crypto",
  "jsonwebtoken",
  "jose",
  "bcrypt",
  "bcryptjs",
  "argon2",
  "helmet",
  "cors",
  "child_process",
  "node:child_process",
]);

const dbOrQueueImports = new Set([
  "pg",
  "pg-boss",
  "mysql2",
  "prisma",
  "@prisma/client",
  "drizzle-orm",
  "ioredis",
  "redis",
  "sqlite3",
  "better-sqlite3",
]);

function isTestFile(path: string): boolean {
  return (
    /\.(test|spec)\.[cm]?[jt]sx?$/i.test(path) ||
    /_test\.(go|py|rs)$/i.test(path) ||
    path.includes("/__tests__/") ||
    path.startsWith("tests/")
  );
}

/** Extracts imported module specifiers added or present in a diff patch. */
export function extractImportedModules(patch: string): string[] {
  const modules: string[] = [];
  for (const line of patch.split("\n")) {
    const clean = line.startsWith("+") || line.startsWith("-") ? line.slice(1) : line;
    const esm = /\bfrom\s+["']([^"']+)["']/.exec(clean);
    if (esm?.[1]) modules.push(esm[1]);
    const cjs = /\brequire\(\s*["']([^"']+)["']\s*\)/.exec(clean);
    if (cjs?.[1]) modules.push(cjs[1]);
    const py = /^\s*(?:from\s+([A-Za-z0-9_.]+)\s+import|import\s+([A-Za-z0-9_.]+))/.exec(clean);
    if (py?.[1]) modules.push(py[1]);
    else if (py?.[2]) modules.push(py[2]);
  }
  return modules;
}

/**
 * Deterministic semantic pre-review classifier combining file paths, imported dependencies,
 * and structural control-flow/resource tokens in diff hunks.
 */
export function buildRiskProfile(files: readonly SnapshotFile[]): RiskProfile {
  const active = new Map<RiskCategory, { label: string; instruction: string }>();
  let touchedCodeFiles = 0;
  let touchedTestFiles = 0;

  for (const file of files) {
    if (isTestFile(file.path)) {
      touchedTestFiles++;
      continue;
    }
    const lower = file.path.toLowerCase();
    const isDocOrConfig =
      lower.endsWith(".md") || lower.endsWith(".txt") || lower.startsWith("docs/");
    if (!isDocOrConfig) touchedCodeFiles++;

    const imports = extractImportedModules(file.patch);
    const addedLines = file.patch
      .split("\n")
      .filter((l) => l.startsWith("+"))
      .map((l) => l.slice(1))
      .join("\n");

    const hasSecuritySignal =
      /(auth|oauth|jwt|session|crypto|secret|permission|acl|rbac|security|webhook|proxy|ssrf)/i.test(
        file.path,
      ) ||
      imports.some((m) => securityImports.has(m)) ||
      /\b(hmac|timingSafeEqual|authorize|permission|org_id|tenant|eval\(|new Function|exec\(|spawn\(|fetch\()/i.test(
        addedLines,
      ) ||
      (/\b(SELECT|INSERT|UPDATE|DELETE)\b/i.test(addedLines) && /\$\{/.test(addedLines));

    if (hasSecuritySignal && !active.has("security_auth")) {
      active.set("security_auth", {
        label: "auth/security",
        instruction:
          "SECURITY PASS: Verify authentication, tenant/org scoping, actor permission checks, signature verification, SQL parameterization, path sanitization, and SSRF guards on modified trust boundaries. Check query-param pollution, `%2F`/`%00`/path-normalization bypasses, JWT algorithm pinning, untrusted `X-Forwarded-For`, IDOR hierarchy IDs (`teamId`/`userId` vs authenticated principal), and inverted auth predicates; CDN/WAF never excuses missing handler auth.",
      });
    }

    const hasConcurrencySignal =
      /(worker|queue|store|lock|lease|orchestrat|migration|cache|transaction|pool)/i.test(
        file.path,
      ) ||
      imports.some((m) => dbOrQueueImports.has(m)) ||
      /\b(Promise\.all|Promise\.race|mutex|semaphore|lease|fence|FOR UPDATE|BEGIN|COMMIT|setInterval|setTimeout)\b/.test(
        addedLines,
      ) ||
      (/\bawait\b/.test(addedLines) && /\.(set|delete|push|splice)\(/.test(addedLines));

    if (hasConcurrencySignal && !active.has("concurrency_state")) {
      active.set("concurrency_state", {
        label: "concurrency/state",
        instruction:
          "CONCURRENCY & STATE PASS: Trace concurrent async callers, cache stampedes, lease/lock expiry, transaction isolation, TOCTOU races, and non-atomic shared state updates.",
      });
    }

    const hasResourceSignal =
      /\b(pool\.connect|acquire|createReadStream|open\(|BEGIN|rollback)\b/i.test(addedLines) &&
      (!/\bfinally\b/.test(addedLines) || !/\brelease\b/.test(addedLines));

    if (hasResourceSignal && !active.has("resource_lifecycle")) {
      active.set("resource_lifecycle", {
        label: "resource-lifecycle",
        instruction:
          "RESOURCE & ERROR PASS: Verify database clients, transactions, streams, and locks are released or rolled back inside try/finally on error paths.",
      });
    }

    const hasContractSignal =
      /(contract|schema|route|api|controller|endpoint|migration|types\.ts|cli)/i.test(file.path) ||
      /\b(export\s+(?:type|interface|function|class|const)|ALTER\s+TABLE|CREATE\s+TABLE|JSON\.parse)\b/.test(
        addedLines,
      );

    if (hasContractSignal && !active.has("api_contract")) {
      active.set("api_contract", {
        label: "api/schema-contract",
        instruction:
          "CONTRACT PASS: Check backward compatibility of changed exports, API payloads, schemas, null/undefined handling, and caller assumptions across files.",
      });
    }
  }

  if (touchedCodeFiles >= 2 && touchedTestFiles === 0) {
    active.set("test_gaps", {
      label: "untested-logic-changes",
      instruction:
        "TESTING PASS: Multiple runtime files changed with no test files in this PR; verify whether critical branches or regressions lack test assertions.",
    });
  }

  const categories = [...active.keys()];
  const labels = [...active.values()].map((v) => v.label);
  const guidance = [...active.values()].map((v) => v.instruction);

  return {
    categories,
    summary: labels.length > 0 ? labels.join(", ") : "standard-correctness",
    guidance,
  };
}
