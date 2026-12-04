import { randomBytes, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { expect, test, vi } from "vitest";
import type { CheckRunOutcome, Run, RuntimeDependencies, Snapshot } from "../execution/contracts.ts";
import { encryptValue, rootKey } from "./crypto.ts";
import { createDatabaseRuntime } from "./worker-runtime.ts";

function makeMockPool(options: { key: string; orgId: string; enabled?: boolean }) {
  const derivedKey = rootKey(options.key);
  const githubCiphertext = encryptValue(derivedKey, options.orgId, "github", {
    appId: "42",
    privateKey: "fixture-key",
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

test("createDatabaseRuntime forwards publishCheckRun for in_progress and completed states", async () => {
  const key = randomBytes(32).toString("hex");
  const pool = makeMockPool({ key, orgId: "org-1", enabled: true });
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

  const run = makeRun();
  const signal = AbortSignal.timeout(1000);
  const outcome: CheckRunOutcome = {
    conclusion: "failure",
    title: "1 blocking finding",
    summary: "Strivon review completed.",
  };

  await runtime.scm.publishCheckRun!(run, "in_progress", undefined, signal);
  await runtime.scm.publishCheckRun!(run, "completed", outcome, signal);

  expect(publishCheckRun).toHaveBeenCalledTimes(2);
  expect(publishCheckRun).toHaveBeenNthCalledWith(1, run, "in_progress", undefined, signal);
  expect(publishCheckRun).toHaveBeenNthCalledWith(2, run, "completed", outcome, signal);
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
