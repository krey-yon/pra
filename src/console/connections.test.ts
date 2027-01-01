import { generateKeyPairSync } from "node:crypto";
import { expect, test, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  allowedLocalAddress,
  createConnectionServices,
  createManagedGeneration,
  isMetadataAddress,
  listModels,
  localPresetProviders,
  orderPublicAddresses,
  parsePrivateHostAllowlist,
  publicAddress,
  requireGithubCapabilities,
  publicModelEndpoint,
  validatePath,
  providerChoices,
} from "./connections.ts";
const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 })
  .privateKey.export({ format: "pem", type: "pkcs8" })
  .toString();
test.each(providerChoices.filter((p) => p.id !== "custom" && !localPresetProviders.has(p.id)))(
  "$name catalog choices can construct the actual worker runtime",
  ({ id }) => {
    const models = listModels(id);
    expect(models.length).toBeGreaterThan(0);
    const selected = models[0]!;
    expect(
      typeof createManagedGeneration({ provider: id, modelId: selected.id, apiKey: "fixture-key" })
        .generate,
    ).toBe("function");
  },
);
function json(value: unknown) {
  return new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });
}

test.each([
  "127.0.0.1",
  "10.1.2.3",
  "172.16.1.2",
  "192.168.1.1",
  "169.254.169.254",
  "100.64.0.1",
  "0.0.0.0",
  "::1",
  "::ffff:127.0.0.1",
  "fc00::1",
  "fe80::1",
  "2001:db8::1",
])("private/reserved address cannot become a model endpoint: %s", (value) => {
  expect(publicAddress(value)).toBe(false);
});
test("public addresses remain eligible and prototype names do not become provider factories", () => {
  expect(publicAddress("8.8.8.8")).toBe(true);
  expect(publicAddress("2606:4700:4700::1111")).toBe(true);
  expect(listModels("constructor")).toEqual([]);
  expect(listModels("__proto__")).toEqual([]);
  expect(listModels("openai").length).toBeGreaterThan(0);
});
test.each([
  "http://127.0.0.1:8000/v1",
  "https://127.0.0.1/v1",
  "https://169.254.169.254/v1",
  "https://user:password@api.example.com/v1",
  "https://localhost/v1",
  "ftp://api.example.com/v1",
])("unsafe model origin is rejected before a probe: %s", async (value) => {
  await expect(publicModelEndpoint(value)).rejects.toMatchObject({ code: "invalid_connection" });
});
test.each(["../secret", "a/../secret", "/etc/passwd", "a\\b", "a/./b"])(
  "repository traversal is refused: %s",
  (value) => {
    expect(() => validatePath(value)).toThrow();
  },
);

test("GitHub connection validates App identity and discovers real installation repositories without returning credentials", async () => {
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(String(input).startsWith("https://api.github.com/")).toBe(true);
    expect(init?.redirect).toBe("error");
    const path = new URL(String(input)).pathname;
    if (path === "/app") return json({ id: 1, slug: "fixture-app" });
    if (path === "/app/installations")
      return json([
        {
          id: 10,
          account: { login: "fixture" },
          permissions: { contents: "read", pull_requests: "write", issues: "write" },
          events: ["pull_request", "issue_comment"],
        },
      ]);
    if (path.endsWith("/access_tokens")) return json({ token: "test-installation-token" });
    if (path === "/installation/repositories")
      return json({
        repositories: [
          {
            id: 123,
            name: "repo",
            owner: { login: "fixture" },
            html_url: "https://github.com/fixture/repo",
            private: true,
            default_branch: "main",
            description: "Source",
          },
        ],
      });
    throw Error("unexpected test request");
  });
  const result = await createConnectionServices(fetcher).github(
    { appId: "1", privateKey },
    AbortSignal.timeout(5000),
  );
  expect(result.installationId).toBe(10);
  expect(result.repositories[0]).toMatchObject({ githubId: "123", enabled: false, name: "repo" });
  expect(JSON.stringify(result)).not.toContain(privateKey);
  expect(JSON.stringify(result)).not.toContain("test-installation-token");
});
test("valid App without installations keeps an install link and no imaginary repository", async () => {
  const fetcher = vi.fn(async (input: RequestInfo | URL) =>
    new URL(String(input)).pathname === "/app" ? json({ id: 1, slug: "fixture-app" }) : json([]),
  );
  const result = await createConnectionServices(fetcher).github(
    { appId: "1", privateKey },
    AbortSignal.timeout(5000),
  );
  expect(result.installationId).toBe(0);
  expect(result.repositories).toEqual([]);
  expect(result.installUrl).toBe("https://github.com/apps/fixture-app/installations/new");
});
test("GitHub errors are normalized and cannot echo a rejected private key", async () => {
  const fetcher = vi.fn(
    async () => new Response("rejected sensitive token " + privateKey, { status: 403 }),
  );
  await expect(
    createConnectionServices(fetcher).github({ appId: "1", privateKey }, AbortSignal.timeout(5000)),
  ).rejects.toMatchObject({
    code: "github_connection_failed",
    message: "GitHub rejected this request. Check App credentials, installation and permissions.",
  });
});
test("source reads are repository-scoped and pinned to an immutable commit", async () => {
  const sha = "a".repeat(40);
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/access_tokens")) {
      expect(JSON.parse(String(init?.body))).toEqual({ repositories: ["repo"] });
      return json({ token: "test-token" });
    }
    if (url.pathname.includes("/commits/")) return json({ sha });
    expect(url.searchParams.get("ref")).toBe(sha);
    return json({
      type: "file",
      encoding: "base64",
      size: 13,
      content: Buffer.from("const x = 1;").toString("base64"),
    });
  });
  const repo = {
    githubId: "123",
    installationId: 10,
    owner: "fixture",
    name: "repo",
    url: "https://github.com/fixture/repo",
    private: true,
    defaultBranch: "main",
    description: null,
    enabled: true,
  };
  const result = await createConnectionServices(fetcher).tree(
    { appId: "1", privateKey, installationId: 10 },
    repo,
    "index.ts",
    AbortSignal.timeout(5000),
  );
  expect(result.kind).toBe("file");
  expect(result.content).toBe("const x = 1;");
});

test.each([
  {},
  {
    permissions: { contents: "read", pull_requests: "read", issues: "write" },
    events: ["pull_request", "issue_comment"],
  },
  {
    permissions: { contents: "read", pull_requests: "write", issues: "write" },
    events: ["pull_request"],
  },
  {
    permissions: { contents: "read", pull_requests: "write", issues: "write" },
    events: ["pull_request", "issue_comment"],
    suspended_at: "2026-11-30",
  },
])("installation lacks required review capabilities and cannot be marked connected", (value) => {
  expect(() => requireGithubCapabilities(value)).toThrow(
    "Update the GitHub App and reauthorize its installation.",
  );
});

test("custom model cannot pass setup when the actual review context budget is unusable", async () => {
  await expect(
    createConnectionServices().testModel(
      {
        provider: "custom",
        modelId: "small",
        apiKey: "fixture-key",
        baseUrl: "https://api.example.com/v1",
        api: "openai-completions",
        contextWindow: 8192,
        maxTokens: 4096,
      },
      AbortSignal.timeout(1000),
    ),
  ).rejects.toMatchObject({
    code: "invalid_connection",
    message: "Choose a model with enough context for a bounded PR review.",
  });
});

test("manual native-provider model IDs use explicit metadata without inventing an endpoint", () => {
  const native = listModels("openai")[0]!;
  const config = {
    provider: "openai",
    modelId: "future-manual-model",
    apiKey: "fixture-key",
    baseUrl: native.baseUrl,
    api: native.api,
    contextWindow: 32000,
    maxTokens: 4096,
  };
  expect(typeof createManagedGeneration(config).generate).toBe("function");
  expect(listModels("openai")[0]!.baseUrl).toBeTruthy();
});
test.each([
  { baseUrl: "https://foreign-provider.example/v1" },
  { api: "anthropic-messages" },
  { contextWindow: undefined },
  { maxTokens: undefined },
])(
  "manual native-provider credentials never leave their trusted native endpoint",
  async (change) => {
    const native = listModels("openai")[0]!;
    await expect(
      createConnectionServices().testModel(
        {
          provider: "openai",
          modelId: "future-manual-model",
          apiKey: "fixture-key",
          baseUrl: native.baseUrl,
          api: native.api,
          contextWindow: 32000,
          maxTokens: 4096,
          ...change,
        },
        AbortSignal.timeout(1000),
      ),
    ).rejects.toMatchObject({ code: "invalid_connection" });
  },
);
test("manual native model with an unusable context budget fails before a probe", async () => {
  const native = listModels("openai")[0]!;
  await expect(
    createConnectionServices().testModel(
      {
        provider: "openai",
        modelId: "future-manual-model",
        apiKey: "fixture-key",
        baseUrl: native.baseUrl,
        api: native.api,
        contextWindow: 8192,
        maxTokens: 4096,
      },
      AbortSignal.timeout(1000),
    ),
  ).rejects.toMatchObject({
    code: "invalid_connection",
    message: "Choose a model with enough context for a bounded PR review.",
  });
});

test("orderPublicAddresses prioritizes IPv4 while retaining all validated addresses", () => {
  expect(
    orderPublicAddresses([
      { address: "2606:4700:4700::1111", family: 6 },
      { address: "1.1.1.1", family: 4 },
      { address: "2606:4700:4700::1001", family: 6 },
      { address: "1.0.0.1", family: 4 },
    ]),
  ).toEqual([
    { address: "1.1.1.1", family: 4 },
    { address: "1.0.0.1", family: 4 },
    { address: "2606:4700:4700::1111", family: 6 },
    { address: "2606:4700:4700::1001", family: 6 },
  ]);
});

test("all 17 native providers expose supported HTTPS endpoints and API protocols", () => {
  const supportedApis = new Set([
    "openai-completions",
    "openai-responses",
    "anthropic-messages",
    "google-generative-ai",
  ]);
  for (const choice of providerChoices.filter(
    (p) => p.id !== "custom" && !localPresetProviders.has(p.id),
  )) {
    const models = listModels(choice.id);
    expect(models.length).toBeGreaterThan(0);
    for (const entry of models) {
      expect(supportedApis.has(entry.api)).toBe(true);
      const parsed = new URL(entry.baseUrl);
      expect(parsed.protocol).toBe("https:");
    }
  }
});

test("local endpoint allowlist permits http/custom ports only for allowlisted hosts and never metadata IPs", async () => {
  await expect(
    publicModelEndpoint("http://127.0.0.1:11434/v1", { STRIVON_ALLOW_PRIVATE_MODEL_HOSTS: "" }),
  ).rejects.toMatchObject({ code: "invalid_connection" });

  const allowed = await publicModelEndpoint("http://127.0.0.1:11434/v1", {
    STRIVON_ALLOW_PRIVATE_MODEL_HOSTS: "127.0.0.1:11434",
  });
  expect(allowed.privateAllowed).toBe(true);
  expect(allowed.url.port).toBe("11434");
  expect(allowed.addresses).toEqual([{ address: "127.0.0.1", family: 4 }]);

  await expect(
    publicModelEndpoint("http://127.0.0.1:11434/v1", {
      STRIVON_ALLOW_PRIVATE_MODEL_HOSTS: "127.0.0.1:8000",
    }),
  ).rejects.toMatchObject({ code: "invalid_connection" });

  await expect(
    publicModelEndpoint("https://169.254.169.254/latest", {
      STRIVON_ALLOW_PRIVATE_MODEL_HOSTS: "169.254.169.254",
    }),
  ).rejects.toMatchObject({ code: "invalid_connection" });
  expect(isMetadataAddress("::ffff:169.254.169.254")).toBe(true);
  expect(allowedLocalAddress("127.0.0.1")).toBe(true);
  expect(allowedLocalAddress("192.168.1.20")).toBe(true);
  expect(allowedLocalAddress("169.254.169.254")).toBe(false);
  expect(allowedLocalAddress("8.8.8.8")).toBe(false);
  expect(
    parsePrivateHostAllowlist({ STRIVON_ALLOW_PRIVATE_MODEL_HOSTS: "localhost:11434, 10.0.0.5" }),
  ).toEqual([{ host: "localhost", port: "11434" }, { host: "10.0.0.5" }]);
});

test("custom CA bundle is loaded only for allowlisted private HTTPS endpoints", async () => {
  const dir = mkdtempSync(join(tmpdir(), "strivon-ca-"));
  const caPath = join(dir, "ca.pem");
  writeFileSync(caPath, "-----BEGIN CERTIFICATE-----\nfixture\n-----END CERTIFICATE-----\n");
  try {
    const endpoint = await publicModelEndpoint("https://127.0.0.1:8443/v1", {
      STRIVON_ALLOW_PRIVATE_MODEL_HOSTS: "127.0.0.1",
      STRIVON_MODEL_CA_BUNDLE_PATH: caPath,
    });
    expect(endpoint.ca?.toString("utf8")).toContain("BEGIN CERTIFICATE");
    const publicEndpoint = await publicModelEndpoint("https://8.8.8.8/v1", {
      STRIVON_MODEL_CA_BUNDLE_PATH: caPath,
    });
    expect(publicEndpoint.ca).toBeUndefined();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Ollama and vLLM presets are exposed with optional allowlisted local API keys", async () => {
  expect(providerChoices).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: "ollama", auth: "optional_api_key" }),
      expect.objectContaining({ id: "vllm", auth: "optional_api_key" }),
    ]),
  );
  expect(listModels("ollama")).toEqual([]);
  expect(listModels("vllm")).toEqual([]);
  const localConfig = {
    provider: "ollama",
    modelId: "llama3.2",
    apiKey: "",
    api: "openai-completions",
    baseUrl: "http://127.0.0.1:11434/v1",
    contextWindow: 32_000,
    maxTokens: 4096,
  };
  expect(typeof createManagedGeneration(localConfig).generate).toBe("function");
  await expect(
    createConnectionServices().testModel(localConfig, AbortSignal.timeout(1000)),
  ).rejects.toMatchObject({ code: "invalid_connection" });
});

test("STRIVON_ALLOW_LOCAL_MODELS permits loopback hosts while still blocking cloud metadata IPs", async () => {
  const local = await publicModelEndpoint("http://127.0.0.1:11434/v1", {
    STRIVON_ALLOW_LOCAL_MODELS: "true",
  });
  expect(local.privateAllowed).toBe(true);
  expect(local.url.hostname).toBe("127.0.0.1");

  expect(parsePrivateHostAllowlist({ STRIVON_ALLOW_LOCAL_MODELS: "true" })).toEqual(
    expect.arrayContaining([
      { host: "localhost" },
      { host: "127.0.0.1" },
      { host: "::1" },
      { host: "host.docker.internal" },
    ]),
  );

  await expect(
    publicModelEndpoint("https://169.254.169.254/latest", {
      STRIVON_ALLOW_LOCAL_MODELS: "true",
    }),
  ).rejects.toMatchObject({ code: "invalid_connection" });

  await expect(
    publicModelEndpoint("http://localhost:11434/v1", {}),
  ).rejects.toThrow(/STRIVON_ALLOW_LOCAL_MODELS=true/);
});

test("managed router accounts each physical failover and context-overflow dispatch separately", async () => {
  const primary = {
    provider: "openai",
    modelId: "gpt-4o-mini",
    apiKey: "key-a",
  };
  const fallback = {
    provider: "openai",
    modelId: "gpt-4o",
    apiKey: "key-b",
  };

  const assistantMsg = (modelId: string) => ({
    role: "assistant" as const,
    api: "openai-completions" as const,
    provider: "openai",
    model: modelId,
    content: [{ type: "text" as const, text: "All clear." }],
    stopReason: "stop" as const,
    timestamp: Date.now(),
    usage: {
      input: 1_000,
      output: 200,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 1_200,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  });

  let failoverCalls = 0;
  const failoverGen = createManagedGeneration(primary, {
    fallbackConnections: [fallback],
    completeFor: async (cfg) => {
      failoverCalls++;
      if (cfg.modelId === "gpt-4o-mini") {
        throw new Error("503 service unavailable");
      }
      return assistantMsg(cfg.modelId);
    },
  });

  const baseSnapshot = {
    headSha: "head",
    baseSha: "base",
    title: "PR",
    body: "",
    state: "open" as const,
    isFork: false,
    draft: false,
    files: [{ path: "src/a.ts", patch: "@@ -1 +1 @@\n+const x = 1;", changedLines: [1] }],
    partial: false,
    trustedInstructions: "",
  };
  const run = {
    id: "r-failover",
    sourceHost: "github.com",
    installationId: 1,
    owner: "acme",
    repository: "repo",
    prNumber: 1,
    command: "ask" as const,
    requestedHead: "head",
    headSha: "head",
    actor: null,
    question: "Explain this change",
    dedupeKey: "k-failover",
    status: "running" as const,
    output: null,
    attempts: 1,
  };

  const journalEvents: Array<{
    callId: string;
    attemptOrdinal?: number;
    routeKey: string;
    status: string;
    failurePhase?: string;
    costMicros: string | null;
  }> = [];
  await failoverGen.generate(
    run,
    {
      ...baseSnapshot,
      usageJournal: {
        onBeforeSend: async () => ({ ok: true, inserted: true, status: "sent" }),
        onSettled: async (ev) => {
          journalEvents.push({
            callId: ev.callId,
            attemptOrdinal: ev.attemptOrdinal,
            routeKey: ev.routeKey,
            status: ev.status,
            failurePhase: ev.failurePhase,
            costMicros: ev.costMicros,
          });
        },
      },
    },
    AbortSignal.timeout(5_000),
  );
  expect(failoverCalls).toBe(2);
  expect(journalEvents).toHaveLength(2);
  expect(journalEvents[0]).toMatchObject({
    attemptOrdinal: 1,
    status: "uncertain",
    failurePhase: "post_send_uncertain",
  });
  expect(journalEvents[1]).toMatchObject({
    attemptOrdinal: 2,
    status: "known",
  });
  expect(journalEvents[0]!.callId).not.toBe(journalEvents[1]!.callId);
  expect(journalEvents[0]!.routeKey).not.toBe(journalEvents[1]!.routeKey);

  const physicalEvents: typeof journalEvents = [];
  const { observeCompletion, TRANSPORTS_OWN_USAGE, observePhysicalAttempt } = await import(
    "../runtime/usage-observer.ts"
  );
  let routerOrdinal = 0;
  const router = async () => {
    const first = {
      id: "gpt-4o-mini",
      name: "gpt-4o-mini",
      provider: "openai",
      api: "openai-completions" as const,
      baseUrl: "https://api.openai.com/v1",
      contextWindow: 128_000,
      maxTokens: 4_096,
      reasoning: false,
      input: ["text" as const],
      cost: { input: 0.15, output: 0.6, cacheRead: 0, cacheWrite: 0 },
    };
    const second = { ...first, id: "gpt-4o", name: "gpt-4o", cost: { input: 2.5, output: 10, cacheRead: 0, cacheWrite: 0 } };
    try {
      return await observePhysicalAttempt(
        async () => {
          throw new Error("400 context_length_exceeded");
        },
        first,
        { systemPrompt: "s", messages: [{ role: "user", content: "q", timestamp: 0 }] },
        { maxTokens: 512 },
        { attemptOrdinal: ++routerOrdinal },
      );
    } catch {
      return observePhysicalAttempt(
        async () => assistantMsg("gpt-4o"),
        second,
        { systemPrompt: "s", messages: [{ role: "user", content: "q", timestamp: 0 }] },
        { maxTokens: 512 },
        { attemptOrdinal: ++routerOrdinal },
      );
    }
  };
  Object.defineProperty(router, TRANSPORTS_OWN_USAGE, { value: true, enumerable: false });
  const observed = observeCompletion(router, {
    onEvent: (ev) => physicalEvents.push({
      callId: ev.callId,
      attemptOrdinal: ev.attemptOrdinal,
      routeKey: ev.routeKey,
      status: ev.status,
      failurePhase: ev.failurePhase,
      costMicros: ev.costMicros,
    }),
  });
  await observed(
    {
      id: "gpt-4o-mini",
      name: "gpt-4o-mini",
      provider: "openai",
      api: "openai-completions",
      baseUrl: "https://api.openai.com/v1",
      contextWindow: 128_000,
      maxTokens: 4_096,
      reasoning: false,
      input: ["text"],
      cost: { input: 0.15, output: 0.6, cacheRead: 0, cacheWrite: 0 },
    },
    { systemPrompt: "s", messages: [{ role: "user", content: "q", timestamp: 0 }] },
    { maxTokens: 512 },
  );
  expect(physicalEvents).toHaveLength(2);
  expect(physicalEvents[0]).toMatchObject({
    attemptOrdinal: 1,
    status: "uncertain",
    failurePhase: "post_send_uncertain",
  });
  expect(physicalEvents[1]).toMatchObject({
    attemptOrdinal: 2,
    status: "known",
    costMicros: "4500",
  });
  expect(physicalEvents[0]!.callId).not.toBe(physicalEvents[1]!.callId);
  expect(physicalEvents[0]!.routeKey).not.toBe(physicalEvents[1]!.routeKey);
});
