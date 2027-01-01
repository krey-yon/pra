import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { expect, test, vi } from "vitest";
import type {
  CheckRunOutcome,
  GeneratedOutput,
  Run,
  RunLease,
  RuntimeDependencies,
  Snapshot,
} from "../execution/contracts.ts";
import { executeRun } from "../execution/orchestrator.ts";
import type { ExecutionStore } from "../execution/store.ts";
import { createGithub, type Fetch } from "../runtime/github.ts";
import { encryptValue, rootKey } from "./crypto.ts";
import { createDatabaseRuntime } from "./worker-runtime.ts";

function makeMockPool(options: {
  key: string;
  orgId: string;
  enabled?: boolean;
  appId?: string;
  privateKey?: string;
}) {
  const derivedKey = rootKey(options.key);
  const githubCiphertext = encryptValue(derivedKey, options.orgId, "github", {
    appId: options.appId ?? "42",
    privateKey: options.privateKey ?? "fixture-key",
    installationId: 10,
  });
  const modelCiphertext = encryptValue(derivedKey, options.orgId, "model", {
    provider: "custom",
    modelId: "model-one",
    apiKey: "fixture-secret",
  });
  const now = new Date();
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("FROM strivon.app_configuration")) {
      return {
        rows: [
          {
            org_id: options.orgId,
            version: "1",
            github_ciphertext: githubCiphertext,
            model_ciphertext: modelCiphertext,
            github_tested_at: now,
            model_tested_at: now,
            completed_at: now,
          },
        ],
        rowCount: 1,
      };
    }
    if (sql.includes("FROM strivon.console_repository")) {
      return {
        rows: [
          {
            github_id: "123",
            installation_id: "10",
            owner: "fixture",
            name: "project",
            url: "https://github.com/fixture/project",
            private: true,
            default_branch: "main",
            description: null,
            enabled: options.enabled ?? true,
          },
        ],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  });
  return { query } as unknown as Pool;
}

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: randomUUID(),
    sourceHost: "github.com",
    installationId: 10,
    owner: "fixture",
    repository: "project",
    prNumber: 1,
    command: "review",
    requestedHead: "head-sha",
    headSha: "head-sha",
    actor: null,
    question: null,
    dedupeKey: "fixture",
    status: "running",
    attempts: 1,
    output: null,
    ...overrides,
  };
}

const dummySnapshot: Snapshot = {
  headSha: "head-sha",
  baseSha: "base-sha",
  title: "Fixture",
  body: "",
  state: "open",
  isFork: false,
  draft: false,
  files: [],
  partial: false,
  trustedInstructions: "",
};

test("createDatabaseRuntime forwards publishCheckRun and returns checkRunId for in_progress and completed states", async () => {
  const key = randomBytes(32).toString("hex");
  const pool = makeMockPool({ key, orgId: "org-1", enabled: true });
  const publishCheckRun = vi.fn<NonNullable<RuntimeDependencies["scm"]["publishCheckRun"]>>(
    async () => "check-run-42",
  );
  const runtime = createDatabaseRuntime(pool, key, () => ({
    generation: { generate: async () => ({ body: "ok", findings: [], partial: false, usage: null }) },
    scm: {
      snapshot: async () => dummySnapshot,
      canExecute: async () => true,
      currentHead: async () => ({ headSha: "head-sha", open: true, isFork: false }),
      publish: async () => "remote-id",
      reconcile: async () => ({ kind: "absent" }),
      publishCheckRun,
    },
  }));

  expect(runtime.scm.publishCheckRun).toBeTypeOf("function");

  const run = makeRun();
  const signal = AbortSignal.timeout(1000);
  const outcome: CheckRunOutcome = {
    conclusion: "failure",
    title: "1 blocking finding",
    summary: "Strivon review completed.",
  };

  await expect(runtime.scm.publishCheckRun!(run, "in_progress", undefined, signal)).resolves.toBe(
    "check-run-42",
  );
  await expect(runtime.scm.publishCheckRun!(run, "completed", outcome, signal)).resolves.toBe(
    "check-run-42",
  );

  expect(publishCheckRun).toHaveBeenCalledTimes(2);
  expect(publishCheckRun).toHaveBeenNthCalledWith(1, run, "in_progress", undefined, signal);
  expect(publishCheckRun).toHaveBeenNthCalledWith(2, run, "completed", outcome, signal);
});

test("createDatabaseRuntime forwards dismissReview and skips when repository is disabled", async () => {
  const key = randomBytes(32).toString("hex");
  const enabledPool = makeMockPool({ key, orgId: "org-1", enabled: true });
  const dismissReview = vi.fn<NonNullable<RuntimeDependencies["scm"]["dismissReview"]>>(
    async () => {},
  );
  const runtime = createDatabaseRuntime(enabledPool, key, () => ({
    generation: { generate: async () => ({ body: "ok", findings: [], partial: false, usage: null }) },
    scm: {
      snapshot: async () => dummySnapshot,
      canExecute: async () => true,
      currentHead: async () => ({ headSha: "head-sha", open: true, isFork: false }),
      publish: async () => "remote-id",
      reconcile: async () => ({ kind: "absent" }),
      dismissReview,
    },
  }));

  const run = makeRun();
  const signal = AbortSignal.timeout(1000);
  await runtime.scm.dismissReview!(run, "review-99", "Superseded by newer review", signal);
  expect(dismissReview).toHaveBeenCalledTimes(1);
  expect(dismissReview).toHaveBeenCalledWith(run, "review-99", "Superseded by newer review", signal);

  const disabledPool = makeMockPool({ key, orgId: "org-1", enabled: false });
  const disabledDismiss = vi.fn<NonNullable<RuntimeDependencies["scm"]["dismissReview"]>>(
    async () => {},
  );
  const disabledRuntime = createDatabaseRuntime(disabledPool, key, () => ({
    generation: { generate: async () => ({ body: "ok", findings: [], partial: false, usage: null }) },
    scm: {
      snapshot: async () => dummySnapshot,
      canExecute: async () => true,
      currentHead: async () => ({ headSha: "head-sha", open: true, isFork: false }),
      publish: async () => "remote-id",
      reconcile: async () => ({ kind: "absent" }),
      dismissReview: disabledDismiss,
    },
  }));

  await expect(
    disabledRuntime.scm.dismissReview!(run, "review-99", "Superseded by newer review", signal),
  ).resolves.toBeUndefined();
  expect(disabledDismiss).not.toHaveBeenCalled();
});

test("createDatabaseRuntime does not forward publishCheckRun when repository is disabled", async () => {
  const key = randomBytes(32).toString("hex");
  const pool = makeMockPool({ key, orgId: "org-1", enabled: false });
  const publishCheckRun = vi.fn<NonNullable<RuntimeDependencies["scm"]["publishCheckRun"]>>(
    async () => {},
  );
  const runtime = createDatabaseRuntime(pool, key, () => ({
    generation: { generate: async () => ({ body: "ok", findings: [], partial: false, usage: null }) },
    scm: {
      snapshot: async () => dummySnapshot,
      canExecute: async () => true,
      currentHead: async () => ({ headSha: "head-sha", open: true, isFork: false }),
      publish: async () => "remote-id",
      reconcile: async () => ({ kind: "absent" }),
      publishCheckRun,
    },
  }));

  expect(runtime.scm.publishCheckRun).toBeTypeOf("function");

  await runtime.scm.publishCheckRun!(makeRun(), "in_progress", undefined, AbortSignal.timeout(1000));
  expect(publishCheckRun).not.toHaveBeenCalled();
});

test("createDatabaseRuntime forwards listBotReviewThreads and resolveReviewThreads and handles disabled repositories", async () => {
  const key = randomBytes(32).toString("hex");
  const enabledPool = makeMockPool({ key, orgId: "org-1", enabled: true });
  const threads = [
    {
      threadNodeId: "PRRT_1",
      commentId: "42",
      path: "src/a.ts",
      line: 10,
      isResolved: false,
      body: "Existing finding",
    },
  ];
  const findings = [
    {
      fingerprint: "fp-1",
      path: "src/a.ts",
      line: 10,
      severity: "high" as const,
      body: "Existing finding",
      status: "resolved" as const,
      headSha: "head-sha",
      threadNodeId: "PRRT_1",
    },
  ];
  const listBotReviewThreads = vi.fn(async () => threads);
  const resolveReviewThreads = vi.fn(async () => 1);
  const runtime = createDatabaseRuntime(enabledPool, key, () => ({
    generation: { generate: async () => ({ body: "ok", findings: [], partial: false, usage: null }) },
    scm: {
      snapshot: async () => dummySnapshot,
      canExecute: async () => true,
      currentHead: async () => ({ headSha: "head-sha", open: true, isFork: false }),
      publish: async () => "remote-id",
      reconcile: async () => ({ kind: "absent" }),
      listBotReviewThreads,
      resolveReviewThreads,
    },
  }));

  const run = makeRun();
  const signal = AbortSignal.timeout(1000);
  await expect(runtime.scm.listBotReviewThreads!(run, signal)).resolves.toEqual(threads);
  await expect(runtime.scm.resolveReviewThreads!(run, findings, signal)).resolves.toBe(1);
  expect(listBotReviewThreads).toHaveBeenCalledWith(run, signal);
  expect(resolveReviewThreads).toHaveBeenCalledWith(run, findings, signal);

  const disabledPool = makeMockPool({ key, orgId: "org-1", enabled: false });
  const disabledList = vi.fn(async () => threads);
  const disabledResolve = vi.fn(async () => 1);
  const disabledRuntime = createDatabaseRuntime(disabledPool, key, () => ({
    generation: { generate: async () => ({ body: "ok", findings: [], partial: false, usage: null }) },
    scm: {
      snapshot: async () => dummySnapshot,
      canExecute: async () => true,
      currentHead: async () => ({ headSha: "head-sha", open: true, isFork: false }),
      publish: async () => "remote-id",
      reconcile: async () => ({ kind: "absent" }),
      listBotReviewThreads: disabledList,
      resolveReviewThreads: disabledResolve,
    },
  }));

  await expect(disabledRuntime.scm.listBotReviewThreads!(run, signal)).resolves.toEqual([]);
  await expect(disabledRuntime.scm.resolveReviewThreads!(run, findings, signal)).resolves.toBe(0);
  expect(disabledList).not.toHaveBeenCalled();
  expect(disabledResolve).not.toHaveBeenCalled();
});

function makeExecutionStore(initialRun: Run): ExecutionStore {
  const run: Run = { ...initialRun };
  const lease: RunLease = { run, token: "lease-1", fence: 1 };
  let publication: {
    id: string;
    runId: string;
    marker: string;
    status: "inflight" | "uncertain" | "acknowledged";
    externalId: string | null;
  } | null = null;
  return {
    claimRun: vi.fn(async () => lease),
    renew: vi.fn(async () => true),
    getPublication: vi.fn(async () => publication),
    lastCompletedReviewHead: vi.fn(async () => null),
    cancelActiveRuns: vi.fn(async () => 0),
    setHead: vi.fn(async (_l: RunLease, head: string) => {
      run.headSha = head;
    }),
    saveOutput: vi.fn(async (_l: RunLease, output: GeneratedOutput) => {
      run.output = output;
    }),
    finish: vi.fn(async (_l: RunLease, status: Run["status"]) => {
      run.status = status;
    }),
    preparePublication: vi.fn(async () => {
      publication = {
        id: "pub-1",
        runId: run.id,
        marker: "<!-- strivon:run:11111111-1111-4111-8111-111111111111 -->",
        status: "inflight",
        externalId: null,
      };
      return publication;
    }),
    acknowledge: vi.fn(async () => {
      if (publication) publication.status = "acknowledged";
      run.status = "completed";
    }),
    releaseRun: vi.fn(async () => {}),
    rejectPublication: vi.fn(async () => {
      publication = null;
    }),
    unknown: vi.fn(async () => {
      if (publication) publication.status = "uncertain";
    }),
  } as unknown as ExecutionStore;
}

const rsaPrivateKey = generateKeyPairSync("rsa", { modulusLength: 2048 })
  .privateKey.export({ type: "pkcs8", format: "pem" })
  .toString();

function makeGithubFakeFetch(checkRunsDenied: boolean) {
  const policyYaml = "fail_on: high\n";
  const fetcher = vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
    const pathname = new URL(String(url)).pathname;
    const method = init.method ?? "GET";
    let body: unknown = null;
    if (pathname === "/app") {
      body = { id: 123, slug: "fixture-agent" };
    } else if (pathname.endsWith("/access_tokens")) {
      body = {
        token: "installation-fixture-token",
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      };
    } else if (pathname.endsWith("/contents/.strivon.yml")) {
      body = {
        type: "file",
        encoding: "base64",
        size: Buffer.byteLength(policyYaml),
        content: Buffer.from(policyYaml, "utf8").toString("base64"),
      };
    } else if (pathname.includes("/contents/")) {
      return new Response("", { status: 404 });
    } else if (pathname.endsWith("/pulls/1/files")) {
      body = [{ filename: "src/a.ts", patch: "@@ -1 +1 @@\n+x" }];
    } else if (pathname.endsWith("/pulls/1/commits") || pathname.endsWith("/pulls/1/comments")) {
      body = [];
    } else if (pathname.endsWith("/commits/head-sha/check-runs")) {
      body = { check_runs: [] };
    } else if (pathname.endsWith("/pulls/1")) {
      body = {
        number: 1,
        head: { sha: "head-sha", ref: "feat", repo: { id: 10 } },
        base: { sha: "base-sha", repo: { id: 10 } },
        title: "PR",
        body: "",
        state: "open",
        draft: false,
        changed_files: 1,
      };
    } else if (method === "POST" && pathname.endsWith("/pulls/1/reviews")) {
      body = { id: 888 };
    } else if (method === "POST" && pathname.endsWith("/check-runs")) {
      if (checkRunsDenied) return new Response("", { status: 403 });
      body = { id: 777 };
    } else if (method === "POST" && pathname.endsWith("/statuses/head-sha")) {
      body = { id: 999 };
    }
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  return fetcher;
}

test.each([false, true])(
  "executeRun emits in_progress then failure through createDatabaseRuntime -> createGithub (checkRunsDenied=%s)",
  async (checkRunsDenied) => {
    const key = randomBytes(32).toString("hex");
    const pool = makeMockPool({
      key,
      orgId: "org-1",
      enabled: true,
      appId: "123",
      privateKey: rsaPrivateKey,
    });
    const run = makeRun({ status: "queued", headSha: null, attempts: 0 });
    const store = makeExecutionStore(run);
    const fetcher = makeGithubFakeFetch(checkRunsDenied);

    const runtime = createDatabaseRuntime(pool, key, (settings) => ({
      scm: createGithub(
        {
          ...settings.github!,
          getPublicBaseUrl: async () => "https://strivon.example.com",
        },
        fetcher as Fetch,
      ),
      generation: {
        generate: async () => ({
          body: "Review",
          findings: [{ path: "src/a.ts", line: 1, body: "High bug", severity: "high" }],
          partial: false,
          usage: null,
        }),
      },
    }));

    await executeRun(store, run.id, runtime, AbortSignal.timeout(5000));

    const checkRunPosts = fetcher.mock.calls
      .filter(([url, init]) => String(url).endsWith("/check-runs") && (init?.method ?? "GET") === "POST")
      .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
    expect(checkRunPosts).toHaveLength(2);
    expect(checkRunPosts[0]).toMatchObject({ status: "in_progress", head_sha: "head-sha" });
    expect(checkRunPosts[1]).toMatchObject({
      status: "completed",
      conclusion: "failure",
      head_sha: "head-sha",
    });

    const statusPosts = fetcher.mock.calls
      .filter(
        ([url, init]) =>
          String(url).endsWith("/statuses/head-sha") && (init?.method ?? "GET") === "POST",
      )
      .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);

    if (checkRunsDenied) {
      expect(statusPosts).toHaveLength(2);
      expect(statusPosts[0]).toMatchObject({
        state: "pending",
        context: "strivon/review",
        target_url: "https://strivon.example.com/#reviews",
      });
      expect(statusPosts[1]).toMatchObject({
        state: "failure",
        context: "strivon/review",
        target_url: "https://strivon.example.com/#reviews",
      });
    } else {
      expect(statusPosts).toHaveLength(0);
    }
  },
);
