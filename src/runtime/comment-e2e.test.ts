import { generateKeyPairSync } from "node:crypto";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { expect, test, vi } from "vitest";
import type { Run, Snapshot } from "../execution/contracts.ts";
import { createGeneration } from "./generation.ts";
import { createGithub, type Fetch } from "./github.ts";

const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 })
  .privateKey.export({ type: "pkcs8", format: "pem" })
  .toString();

const modelCfg = {
  provider: "custom",
  modelId: "fixture-model",
  apiKey: "fixture-key",
  api: "openai-completions",
  baseUrl: "http://127.0.0.1:8000/v1",
  contextWindow: 64_000,
  maxTokens: 4_096,
};

const marker = "<!-- strivon:run:22222222-2222-4222-8222-222222222222 -->";

function assistantJson(obj: unknown): AssistantMessage {
  return {
    role: "assistant",
    api: "openai-completions",
    provider: "custom",
    model: "fixture-model",
    content: [{ type: "text", text: JSON.stringify(obj) }],
    stopReason: "stop",
    timestamp: Date.now(),
    usage: {
      input: 120,
      output: 60,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 180,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  } as AssistantMessage;
}

function makeGithub(publicBaseUrl: string | null, triggerSecret: string | null) {
  let publishedPayload: Record<string, unknown> | null = null;
  const fetcher = vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
    const path = new URL(String(url)).pathname;
    if (path === "/app") return new Response(JSON.stringify({ id: 123, slug: "strivon" }));
    if (path.endsWith("/access_tokens")) {
      return new Response(
        JSON.stringify({
          token: "tok",
          expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        }),
      );
    }
    if (init.method === "POST") {
      publishedPayload = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ id: 901 }));
    }
    return new Response(
      JSON.stringify({
        number: 30,
        head: { sha: "deadbeef1234", ref: "feat/auth", repo: { id: 10 } },
        base: { sha: "base1234", repo: { id: 10 } },
        title: "PR",
        body: "",
        state: "open",
        draft: false,
        changed_files: 4,
      }),
    );
  });

  const scm = createGithub(
    { appId: "123", privateKey, publicBaseUrl, triggerSecret },
    fetcher as Fetch,
  );
  return { scm, getPublished: () => publishedPayload };
}

test("end-to-end high-risk review publishes SVG verdict card, signed triggers, and inline Fix in Claude/Codex buttons", async () => {
  const run: Run = {
    id: "22222222-2222-4222-8222-222222222222",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "api",
    prNumber: 30,
    command: "review",
    requestedHead: "deadbeef1234",
    headSha: "deadbeef1234",
    actor: null,
    question: null,
    dedupeKey: "auto:review:deadbeef1234",
    status: "running",
    output: null,
    attempts: 1,
  };
  const snapshot: Snapshot = {
    headSha: "deadbeef1234",
    baseSha: "base1234",
    headBranch: "feat/auth",
    title: "Enforce session auth",
    body: "",
    state: "open",
    isFork: false,
    draft: false,
    partial: false,
    trustedInstructions: "",
    files: [
      {
        path: "src/auth/session.ts",
        status: "modified",
        additions: 45,
        deletions: 8,
        changedLines: [12],
        patch: "@@ -10,3 +10,3 @@\n context10\n context11\n+export function check() {}",
      },
    ],
  };

  const gen = createGeneration(modelCfg, async () =>
    assistantJson({
      summary: "Session check skips tenant verification.",
      findings: [
        {
          path: "src/auth/session.ts",
          line: 12,
          title: "Missing tenant scope",
          category: "security",
          severity: "high",
          body: "Allows cross-tenant read.",
        },
      ],
    }),
  );
  const output = await gen.generate(run, snapshot, AbortSignal.timeout(2_000));
  const { scm, getPublished } = makeGithub("https://strivon.example.com", "signing-secret");
  await scm.publish(run, output, marker, AbortSignal.timeout(2_000));

  const payload = getPublished()!;
  const body = String(payload.body);
  const comments = payload.comments as { body: string }[];
  expect(body).toContain("Merge Signal `Grade F`");
  expect(body).toContain("https://strivon.example.com/visuals/verdict.svg?");
  expect(body).toContain("https://strivon.example.com/actions/trigger?token=");
  expect(body).not.toContain("[ MERGE SIGNAL ]");
  expect(body.endsWith(marker)).toBe(true);
  expect(comments[0]?.body).toContain("https://strivon.example.com/assets/badges/p0.svg");
  expect(comments[0]?.body).toContain("https://claude.ai/code?");
  expect(comments[0]?.body).toContain("https://chatgpt.com/codex?");
});

test("end-to-end local self-host falls back cleanly to mdxcn ASCII without broken image tags", async () => {
  const run: Run = {
    id: "22222222-2222-4222-8222-222222222222",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "api",
    prNumber: 30,
    command: "review",
    requestedHead: "deadbeef1234",
    headSha: "deadbeef1234",
    actor: null,
    question: null,
    dedupeKey: "auto:review:deadbeef1234",
    status: "running",
    output: null,
    attempts: 1,
  };
  const snapshot: Snapshot = {
    headSha: "deadbeef1234",
    baseSha: "base1234",
    title: "Refactor worker",
    body: "",
    state: "open",
    isFork: false,
    draft: false,
    partial: false,
    trustedInstructions: "",
    files: [
      {
        path: "src/worker/a.ts",
        additions: 80,
        deletions: 10,
        changedLines: [2],
        patch: "@@ -1,2 +1,2 @@\n context\n+x",
      },
      {
        path: "src/worker/b.ts",
        additions: 50,
        deletions: 5,
        changedLines: [2],
        patch: "@@ -1,2 +1,2 @@\n context\n+y",
      },
      {
        path: "src/worker/c.ts",
        additions: 40,
        deletions: 2,
        changedLines: [2],
        patch: "@@ -1,2 +1,2 @@\n context\n+z",
      },
    ],
  };

  const gen = createGeneration(modelCfg, async () =>
    assistantJson({
      summary: "Worker loop refactored.",
      findings: [
        { path: "src/worker/a.ts", line: 2, severity: "medium", body: "Missing retry jitter." },
      ],
    }),
  );
  const output = await gen.generate(run, snapshot, AbortSignal.timeout(2_000));
  const { scm, getPublished } = makeGithub("http://localhost:7224", "signing-secret");
  await scm.publish(run, output, marker, AbortSignal.timeout(2_000));

  const payload = getPublished()!;
  const body = String(payload.body);
  const comments = payload.comments as { body: string }[];
  expect(body).toContain("[ MERGE SIGNAL ]");
  expect(body).not.toContain("<img");
  expect(comments[0]?.body).not.toContain("<img");
  expect(comments[0]?.body).toContain("https://claude.ai/code?");
});

test("end-to-end /diagram command generates Mermaid click links, mdxcn tree, and source table", async () => {
  const run: Run = {
    id: "22222222-2222-4222-8222-222222222222",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "api",
    prNumber: 30,
    command: "diagram",
    requestedHead: "deadbeef1234",
    headSha: "deadbeef1234",
    actor: null,
    question: null,
    dedupeKey: "comment:5:diagram",
    status: "running",
    output: null,
    attempts: 1,
  };
  const snapshot: Snapshot = {
    headSha: "deadbeef1234",
    baseSha: "base1234",
    title: "Wire router",
    body: "",
    state: "open",
    isFork: false,
    draft: false,
    partial: false,
    trustedInstructions: "",
    files: [
      {
        path: "src/router.ts",
        additions: 15,
        deletions: 2,
        changedLines: [1],
        patch: "@@ -1 +1 @@\n+export {}",
      },
    ],
  };

  const gen = createGeneration(modelCfg, async () =>
    assistantJson({
      explanation: "Routes traffic through router.ts.",
      graph: {
        groups: [{ id: "edge", label: "Edge", description: null }],
        nodes: [
          {
            id: "router",
            label: "Router",
            type: "service",
            description: "Main HTTP router",
            groupId: "edge",
            path: "src/router.ts",
            shape: "hexagon",
          },
        ],
        edges: [],
      },
    }),
  );
  const output = await gen.generate(run, snapshot, AbortSignal.timeout(2_000));
  const { scm, getPublished } = makeGithub("https://strivon.example.com", "signing-secret");
  await scm.publish(run, output, marker, AbortSignal.timeout(2_000));

  const body = String(getPublished()!.body);
  expect(body).toContain("```mermaid");
  expect(body).toContain(
    'click router "https://github.com/acme/api/blob/deadbeef1234/src/router.ts"',
  );
  expect(body).toContain("[ MODULE TREE ]");
  expect(body).toContain("Source Links");
  expect(body.endsWith(marker)).toBe(true);
});
