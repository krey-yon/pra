import { lookup } from "node:dns/promises";
import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { Readable, Transform } from "node:stream";
import { createPrivateKey } from "node:crypto";
import {
  createModels,
  createProvider,
  type Api,
  type AssistantMessage,
  type Context,
  type Model,
  type SimpleStreamOptions,
} from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { googleGenerativeAIApi } from "@earendil-works/pi-ai/api/google-generative-ai.lazy";
import { mintGithubAppJwt } from "../github/auth/github-app-jwt.ts";
import { resolveGithubApiOrigin } from "../github/api-origin.ts";
import type { GenerationGateway } from "../execution/contracts.ts";
import { AppError } from "../errors/app-error.ts";
import { logError } from "../log/log.ts";
import { createGeneration, type Completion } from "../runtime/generation.ts";
import { reviewBudget } from "../runtime/model-budget.ts";
import { normalizePricing, resolveModelCost } from "../runtime/pricing.ts";
import {
  getTransportUsageHooks,
  observePhysicalAttempt,
  TRANSPORTS_OWN_USAGE,
} from "../runtime/usage-observer.ts";
import type { ModelConfig } from "../runtime/config.ts";
import type { ConnectionServices, GithubConnection, Repository } from "./types.ts";

import { factories, normalizeModelBaseUrl, withModelCompat } from "../runtime/provider-catalog.ts";
const protocols = {
  "openai-completions": openAICompletionsApi,
  "openai-responses": openAIResponsesApi,
  "anthropic-messages": anthropicMessagesApi,
  "google-generative-ai": googleGenerativeAIApi,
};
export const localPresetProviders = new Set(["ollama", "vllm"]);
export const providerChoices = [
  { id: "ollama", name: "Ollama (local)" },
  { id: "vllm", name: "vLLM (local/LAN)" },
  { id: "openai", name: "OpenAI" },
  { id: "anthropic", name: "Anthropic" },
  { id: "google", name: "Google Gemini" },
  { id: "openrouter", name: "OpenRouter" },
  { id: "deepseek", name: "DeepSeek" },
  { id: "groq", name: "Groq" },
  { id: "xai", name: "xAI" },
  { id: "cerebras", name: "Cerebras" },
  { id: "together", name: "Together AI" },
  { id: "fireworks", name: "Fireworks AI" },
  { id: "nvidia", name: "NVIDIA" },
  { id: "huggingface", name: "Hugging Face" },
  { id: "moonshotai", name: "Moonshot AI" },
  { id: "minimax", name: "MiniMax" },
  { id: "zai", name: "Z.AI" },
  { id: "baseten", name: "Baseten" },
  { id: "opencode", name: "OpenCode" },
  { id: "custom", name: "Custom compatible endpoint" },
].map((p) => ({
  ...p,
  auth: localPresetProviders.has(p.id) ? "optional_api_key" : "api_key",
}));
export function listModels(provider: string) {
  if (!Object.hasOwn(factories, provider)) return [];
  return factories[provider as keyof typeof factories]()
    .getModels()
    .filter((m) => {
      try {
        if (!Object.hasOwn(protocols, m.api)) return false;
        reviewBudget(m.contextWindow, m.maxTokens);
        return true;
      } catch {
        return false;
      }
    })
    .map((m) => ({
      id: m.id,
      name: m.name,
      api: m.api,
      baseUrl: m.baseUrl,
      contextWindow: m.contextWindow,
      maxTokens: m.maxTokens,
    }));
}
function model(input: ModelConfig): Model<Api> {
  if (input.pricing !== undefined && normalizePricing(input.pricing) === null) {
    throw invalid("Enter valid non-negative per-million model pricing rates.");
  }
  const presetModels = Object.hasOwn(factories, input.provider)
    ? factories[input.provider as keyof typeof factories]().getModels()
    : [];
  const known = presetModels.find((m) => m.id === input.modelId);
  const normalizedBaseUrl = input.baseUrl
    ? normalizeModelBaseUrl(input.baseUrl, input.api ?? known?.api)
    : undefined;
  if (known) {
    if (
      (normalizedBaseUrl && normalizedBaseUrl !== known.baseUrl) ||
      (input.api && input.api !== known.api)
    )
      throw invalid("Use Custom compatible endpoint to configure another model origin.");
    return withModelCompat({
      ...known,
      cost:
        resolveModelCost(input.provider, input.modelId, known.cost, input.pricing) ?? known.cost,
    });
  }
  if (
    !normalizedBaseUrl ||
    !input.api ||
    !Object.hasOwn(protocols, input.api) ||
    !Number.isSafeInteger(input.contextWindow) ||
    !Number.isSafeInteger(input.maxTokens) ||
    input.contextWindow! <= input.maxTokens! ||
    input.maxTokens! < 1 ||
    input.contextWindow! > 10_000_000
  )
    throw invalid("Choose an available model, or provide a custom endpoint and model limits.");
  if (
    input.provider !== "custom" &&
    !localPresetProviders.has(input.provider) &&
    !presetModels.some((m) => m.api === input.api && m.baseUrl === normalizedBaseUrl)
  ) {
    throw invalid(
      "Manual models must use this provider's trusted endpoint and a supported native protocol. Use Custom compatible endpoint for another origin.",
    );
  }
  return withModelCompat({
    id: input.modelId,
    name: input.modelId,
    provider: input.provider,
    api: input.api as Api,
    baseUrl: normalizedBaseUrl,
    reasoning: false,
    input: ["text"],
    contextWindow: input.contextWindow!,
    maxTokens: input.maxTokens!,
    cost: resolveModelCost(input.provider, input.modelId, undefined, input.pricing) ?? {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    },
  });
}

export type PrivateHostEntry = { host: string; port?: string };

const LOCAL_MODEL_HOSTS: readonly PrivateHostEntry[] = [
  { host: "localhost" },
  { host: "127.0.0.1" },
  { host: "::1" },
  { host: "host.docker.internal" },
];

/** Hosts explicitly allowlisted by the operator via STRIVON_ALLOW_PRIVATE_MODEL_HOSTS or STRIVON_ALLOW_LOCAL_MODELS. */
export function parsePrivateHostAllowlist(
  env: NodeJS.ProcessEnv = process.env,
): PrivateHostEntry[] {
  const entries: PrivateHostEntry[] = [];
  const allowLocalRaw = (env.STRIVON_ALLOW_LOCAL_MODELS ?? "").trim().toLowerCase();
  if (allowLocalRaw === "true" || allowLocalRaw === "1") {
    entries.push(...LOCAL_MODEL_HOSTS);
  }
  const raw = env.STRIVON_ALLOW_PRIVATE_MODEL_HOSTS ?? "";
  for (const token of raw.split(/[,\s]+/)) {
    const cleaned = token.trim().toLowerCase();
    if (!cleaned) continue;
    const match = /^(\[[0-9a-f:]+\]|[^:]+)(?::(\d{1,5}))?$/.exec(cleaned);
    if (!match) continue;
    const host = match[1]!.replace(/^\[|\]$/g, "");
    const port = match[2];
    if (!host || host.includes("/") || host.includes("@")) continue;
    entries.push({ host, ...(port ? { port } : {}) });
    if (entries.length >= 50) break;
  }
  return entries;
}

function hostAllowlisted(
  allowlist: readonly PrivateHostEntry[],
  host: string,
  port: string,
  protocol: string,
): boolean {
  const effectivePort = port || (protocol === "https:" ? "443" : "80");
  return allowlist.some((entry) => {
    if (entry.port && entry.port !== effectivePort) return false;
    if (entry.host === host) return true;
    if (entry.host.startsWith("*.")) {
      const suffix = entry.host.slice(1);
      return host.endsWith(suffix) && host.length > suffix.length;
    }
    return false;
  });
}

function mappedIpv4(address: string): string | null {
  const match = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  return match ? match[1]! : null;
}

export function isMetadataAddress(address: string): boolean {
  const ip = mappedIpv4(address) ?? address;
  if (isIP(ip) === 4) {
    const p = ip.split(".").map(Number);
    return p[0] === 169 && p[1] === 254;
  }
  const lower = ip.toLowerCase();
  return lower === "fe80::1" || lower.startsWith("fe80:") || lower === "::";
}

/** Loopback/RFC1918/ULA addresses are only allowed when the operator allowlisted the host. */
export function allowedLocalAddress(address: string): boolean {
  if (isMetadataAddress(address)) return false;
  const ip = mappedIpv4(address) ?? address;
  if (isIP(ip) === 4) {
    const p = ip.split(".").map(Number);
    const a = p[0]!,
      b = p[1]!;
    if (a === 127) return true;
    if (a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    return false;
  }
  if (isIP(ip) === 6) {
    const lower = ip.toLowerCase();
    if (lower === "::1") return true;
    if (lower.startsWith("fc") || lower.startsWith("fd")) return true;
    return false;
  }
  return false;
}

function allowedAllowlistedAddress(address: string): boolean {
  return !isMetadataAddress(address) && (publicAddress(address) || allowedLocalAddress(address));
}

/** Pinned public DNS resolution plus strict origin/redirect rules prevent browser-driven SSRF. */
export async function publicModelEndpoint(
  baseUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{
  url: URL;
  addresses: { address: string; family: number }[];
  privateAllowed: boolean;
  ca?: Buffer;
}> {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw invalid("Enter a valid HTTPS model endpoint.");
  }
  if (url.username || url.password || url.hash || url.search)
    throw invalid("Model endpoints must use public HTTPS without embedded credentials.");
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "metadata.google.internal" || isMetadataAddress(host))
    throw invalid("Cloud metadata model endpoints are blocked.");
  const allowlist = parsePrivateHostAllowlist(env);
  const privateAllowed = hostAllowlisted(allowlist, host, url.port, url.protocol);
  if (!privateAllowed) {
    if (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host === "host.docker.internal" ||
      allowedLocalAddress(host)
    )
      throw invalid(
        "Private model endpoints are not enabled by this host. Set STRIVON_ALLOW_LOCAL_MODELS=true (or add the host to STRIVON_ALLOW_PRIVATE_MODEL_HOSTS) and restart.",
      );
    if (url.protocol !== "https:" || (url.port && url.port !== "443"))
      throw invalid("Model endpoints must use public HTTPS without embedded credentials.");
  } else if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw invalid("Allowlisted private model endpoints must use HTTP or HTTPS.");
  }
  const addresses = isIP(host)
    ? [{ address: host, family: isIP(host) }]
    : await lookup(host, { all: true, verbatim: true }).catch(() => {
        throw invalid("The model endpoint could not be resolved.");
      });
  if (
    !addresses.length ||
    addresses.some((a) =>
      privateAllowed ? !allowedAllowlistedAddress(a.address) : !publicAddress(a.address),
    )
  )
    throw invalid(
      "Private model endpoints are not enabled by this host. Set STRIVON_ALLOW_LOCAL_MODELS=true (or add the host to STRIVON_ALLOW_PRIVATE_MODEL_HOSTS) and restart.",
    );
  let ca: Buffer | undefined;
  if (privateAllowed && url.protocol === "https:") {
    const caPath = env.STRIVON_MODEL_CA_BUNDLE_PATH?.trim();
    if (caPath) {
      try {
        const data = readFileSync(caPath);
        if (data.length === 0 || data.length > 1_048_576) throw new Error("bundle size");
        ca = data;
      } catch {
        throw invalid("Model CA bundle could not be read.");
      }
    }
  }
  return { url, addresses, privateAllowed, ...(ca ? { ca } : {}) };
}
export function publicAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const p = address.split(".").map(Number),
      a = p[0]!,
      b = p[1]!,
      c = p[2]!;
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 192 && b === 0) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  return isIP(address) === 6 && /^[23]/i.test(address) && !/^2001:db8:/i.test(address);
}
export function orderPublicAddresses(
  addresses: readonly { address: string; family: number }[],
): { address: string; family: number }[] {
  return [...addresses.filter((a) => a.family === 4), ...addresses.filter((a) => a.family !== 4)];
}

function pinnedFetch(endpoint: Awaited<ReturnType<typeof publicModelEndpoint>>): typeof fetch {
  const ordered = orderPublicAddresses(endpoint.addresses);
  return async (input, init) => {
    const reqInput = input instanceof Request ? input : null;
    const url = new URL(reqInput ? reqInput.url : String(input));
    if (url.origin !== endpoint.url.origin || url.username || url.password)
      throw invalid("Provider requests cannot leave the configured origin.");
    const mergedHeaders = new Headers(reqInput?.headers);
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => mergedHeaders.set(key, value));
    }
    const headers = Object.fromEntries(mergedHeaders.entries());
    headers["accept-encoding"] = "identity";
    const body =
      init?.body !== undefined
        ? init.body
        : reqInput && reqInput.body !== null
          ? Buffer.from(await reqInput.arrayBuffer())
          : undefined;
    if (
      body !== undefined &&
      body !== null &&
      typeof body !== "string" &&
      !Buffer.isBuffer(body) &&
      !(body instanceof Uint8Array)
    )
      throw invalid("Unsupported provider request body.");
    return new Promise<Response>((resolve, reject) => {
      const onResponse = (res: import("node:http").IncomingMessage) => {
        const status = res.statusCode ?? 502;
        if (status >= 300 && status < 400) {
          res.destroy();
          reject(invalid("Redirected model endpoints are not permitted."));
          return;
        }
        const h = new Headers();
        for (const [key, value] of Object.entries(res.headers))
          if (value !== undefined) h.set(key, Array.isArray(value) ? value.join(", ") : value);
        let bytes = 0;
        const limited = new Transform({
          transform(chunk: Buffer, _encoding, callback) {
            bytes += chunk.length;
            if (bytes > 2_097_152) callback(new Error("provider response limit"));
            else callback(null, chunk);
          },
        });
        res.once("error", (error) => limited.destroy(error));
        res.pipe(limited);
        const stream = Readable.toWeb(limited) as ReadableStream<Uint8Array>;
        resolve(new Response(stream, { status, headers: h }));
      };
      const options = {
        method: init?.method ?? reqInput?.method ?? "GET",
        headers,
        signal: init?.signal ?? reqInput?.signal ?? undefined,
        lookup: (
          _host: string,
          lookupOptions: unknown,
          callback: (
            error: NodeJS.ErrnoException | null,
            address: string | { address: string; family: number }[],
            family?: number,
          ) => void,
        ) => {
          if (
            typeof lookupOptions === "object" &&
            lookupOptions !== null &&
            "all" in lookupOptions
          ) {
            callback(null, ordered);
          } else {
            const primary = ordered[0]!;
            callback(null, primary.address, primary.family);
          }
        },
      };
      const req =
        url.protocol === "http:"
          ? httpRequest(url, options, onResponse)
          : httpsRequest(
              url,
              { ...options, ...(endpoint.ca ? { ca: endpoint.ca } : {}) },
              onResponse,
            );
      req.once("error", reject);
      req.setTimeout(60_000, () => req.destroy(new Error("provider timeout")));
      if (body !== undefined && body !== null) req.write(body);
      req.end();
    });
  };
}

export function createConnectionServices(
  fetcher: typeof fetch = globalThis.fetch,
): ConnectionServices {
  const githubApiOrigin = resolveGithubApiOrigin();
  async function githubJson(
    path: string,
    token: string,
    signal: AbortSignal,
    method = "GET",
    body?: unknown,
  ): Promise<unknown> {
    let response: Response;
    try {
      response = await fetcher(`${githubApiOrigin}${path}`, {
        method,
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
          "content-type": "application/json",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new AppError(
        "github_connection_failed",
        "GitHub could not be reached. Check the App configuration and try again.",
      );
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new AppError(
        "github_connection_failed",
        "GitHub rejected this request. Check App credentials, installation and permissions.",
      );
    }
    const raw = await boundedText(response, 1_500_000);
    try {
      return JSON.parse(raw);
    } catch {
      throw new AppError("github_response_invalid", "GitHub returned an invalid response.");
    }
  }
  function jwt(input: { appId: string; privateKey: string }) {
    try {
      const key = createPrivateKey(input.privateKey);
      if (
        key.asymmetricKeyType !== "rsa" ||
        (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048 ||
        !/^[1-9]\d*$/.test(input.appId)
      )
        throw new Error();
      return mintGithubAppJwt(input.appId, input.privateKey, Math.floor(Date.now() / 1000));
    } catch {
      throw invalid("Enter a valid GitHub App ID and RSA private key.");
    }
  }
  async function installationToken(
    input: { appId: string; privateKey: string; installationId: number },
    signal: AbortSignal,
    repositories?: string[],
  ) {
    const raw = object(
      await githubJson(
        `/app/installations/${input.installationId}/access_tokens`,
        jwt(input),
        signal,
        "POST",
        repositories ? { repositories } : {},
      ),
    );
    return string(raw.token);
  }
  return {
    models: listModels,
    async github(input, signal) {
      const auth = jwt(input),
        app = object(await githubJson("/app", auth, signal));
      if (
        String(app.id) !== input.appId ||
        typeof app.slug !== "string" ||
        !/^[a-zA-Z0-9_-]+$/.test(app.slug)
      )
        throw invalid("GitHub App identity does not match the supplied App ID.");
      const installations: { id: number; account: string }[] = [];
      const installationDetails = new Map<number, Record<string, unknown>>();
      for (let page = 1; page <= 5; page++) {
        const rows = await githubJson(`/app/installations?per_page=100&page=${page}`, auth, signal);
        if (!Array.isArray(rows)) throw invalid("GitHub installations could not be read.");
        for (const row of rows) {
          const i = object(row),
            account = object(i.account);
          installations.push({ id: integer(i.id), account: string(account.login) });
          installationDetails.set(integer(i.id), i);
        }
        if (rows.length < 100) break;
        if (page === 5)
          throw invalid(
            "This App has more installations than the current sync limit. Use an App dedicated to the intended repositories.",
          );
      }
      const selected = input.installationId ?? installations[0]?.id ?? 0;
      if (selected && !installations.some((i) => i.id === selected))
        throw invalid("Select an installation belonging to this GitHub App.");
      const repositories: Repository[] = [];
      if (selected) {
        requireGithubCapabilities(installationDetails.get(selected));
        const token = await installationToken({ ...input, installationId: selected }, signal);
        for (let page = 1; page <= 5; page++) {
          const data = object(
            await githubJson(`/installation/repositories?per_page=100&page=${page}`, token, signal),
          );
          if (!Array.isArray(data.repositories))
            throw invalid("GitHub repositories could not be read.");
          for (const raw of data.repositories) {
            const r = object(raw),
              owner = object(r.owner);
            repositories.push({
              githubId: String(integer(r.id)),
              installationId: selected,
              owner: string(owner.login),
              name: string(r.name),
              url: githubRepoUrl(r.html_url),
              private: r.private === true,
              defaultBranch: string(r.default_branch),
              description: typeof r.description === "string" ? r.description : null,
              enabled: false,
            });
          }
          if (data.repositories.length < 100) break;
          if (page === 5 && Number(data.total_count) > repositories.length)
            throw invalid(
              "This installation exceeds the current 500-repository sync limit. Restrict App access to the repositories you want reviewed.",
            );
        }
      }
      return {
        appId: input.appId,
        installationId: selected,
        repositories,
        installations,
        installUrl: `https://github.com/apps/${app.slug}/installations/new`,
      };
    },
    async testModel(input, signal) {
      const isLocalPreset = localPresetProviders.has(input.provider);
      if (
        (!input.apiKey && !isLocalPreset && input.provider !== "custom") ||
        input.apiKey.length > 16_384 ||
        !input.modelId ||
        input.modelId.length > 300
      )
        throw invalid("Enter the model credentials and exact model ID.");
      const selected = model(input);
      try {
        reviewBudget(selected.contextWindow, selected.maxTokens);
      } catch {
        throw invalid("Choose a model with enough context for a bounded PR review.");
      }
      if (!Object.hasOwn(protocols, selected.api))
        throw invalid("This model protocol is not supported.");
      const endpoint = await publicModelEndpoint(selected.baseUrl);
      if (!input.apiKey && !endpoint.privateAllowed)
        throw invalid(
          "Enter a model API key, or allowlist this local endpoint via the host environment.",
        );
      const authKey = input.apiKey || "local-model";
      const models = createModels();
      models.setProvider(
        createProvider({
          id: input.provider,
          models: [selected],
          baseUrl: selected.baseUrl,
          auth: {
            apiKey: {
              name: "Instance credential",
              resolve: async () => ({ auth: { apiKey: authKey } }),
            },
          },
          api: protocols[selected.api as keyof typeof protocols](),
        }),
      );
      try {
        // Google Generative AI (@google/genai) rejects custom fetch wrappers in pi-ai;
        // publicModelEndpoint() above already verified HTTPS and public DNS resolution.
        const usePinnedFetch = selected.api !== "google-generative-ai";
        const result = await models.completeSimple(
          selected,
          {
            systemPrompt: "Connection test. Reply with OK only.",
            messages: [{ role: "user", content: "Reply OK.", timestamp: Date.now() }],
          },
          {
            signal: AbortSignal.any([signal, AbortSignal.timeout(18_000)]),
            maxTokens: Math.min(512, selected.maxTokens),
            maxRetries: 0,
            timeoutMs: 18_000,
            ...(usePinnedFetch ? { fetch: pinnedFetch(endpoint) } : {}),
          },
        );
        if (
          result.stopReason !== "stop" ||
          !result.content.some((c) => c.type === "text" && c.text.trim())
        ) {
          throw new Error(result.errorMessage || `stopReason:${result.stopReason}`);
        }
      } catch (error: unknown) {
        const detail = error instanceof Error ? error.message : "";
        logError(
          `provider_test_failed:${input.provider}:${selected.api}${detail ? `:${detail.replace(/\s+/g, " ").trim().slice(0, 180)}` : ""}`,
        );
        if (
          /\b(401|403)\b|invalid[_ ]?api[_ ]?key|authentication|unauthorized|permission[_ ]?denied/i.test(
            detail,
          )
        ) {
          throw new AppError(
            "provider_test_failed",
            "Authentication failed. Check that your API key is valid and has access to this model.",
          );
        }
        if (/\b404\b|model[_ ]?not[_ ]?found|does not exist/i.test(detail)) {
          throw new AppError(
            "provider_test_failed",
            "Model ID was not found on this provider. Check the exact model ID or pick another model.",
          );
        }
        if (
          /\b(429|502|503|504)\b|UNAVAILABLE|overloaded|high demand|rate[_ ]?limit/i.test(detail)
        ) {
          throw new AppError(
            "provider_test_failed",
            "The provider is temporarily unavailable or rate-limited. Retry shortly or pick another model.",
          );
        }
        if (/\b400\b|invalid[_ ]?request/i.test(detail)) {
          throw new AppError(
            "provider_test_failed",
            "The provider rejected the request parameters or endpoint URL. Check the model ID and API base URL.",
          );
        }
        throw new AppError(
          "provider_test_failed",
          "The provider did not complete the connection test. Check the key, model access and endpoint.",
        );
      }
    },
    async tree(input: GithubConnection, repo, path, signal) {
      validatePath(path);
      const base = `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`;
      const token = await installationToken(input, signal, [repo.name]);
      const commit = object(
        await githubJson(
          `${base}/commits/${encodeURIComponent(repo.defaultBranch)}`,
          token,
          signal,
        ),
      );
      const sha = string(commit.sha);
      if (!/^[a-f0-9]{40,64}$/.test(sha))
        throw invalid("GitHub returned an invalid repository revision.");
      const raw = await githubJson(
        `${base}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${sha}`,
        token,
        signal,
      );
      if (Array.isArray(raw))
        return {
          path,
          kind: "directory",
          entries: raw.slice(0, 1000).map((value) => {
            const e = object(value);
            return {
              name: string(e.name),
              path: string(e.path),
              kind: e.type === "dir" ? "directory" : e.type === "file" ? "file" : "unsupported",
            };
          }),
        };
      const file = object(raw);
      if (
        file.type !== "file" ||
        file.encoding !== "base64" ||
        typeof file.size !== "number" ||
        file.size > 1_048_576
      )
        throw invalid(
          "This file cannot be displayed. Binary, linked or large files are not supported.",
        );
      const content = Buffer.from(string(file.content), "base64");
      if (content.length > 1_048_576 || content.includes(0))
        throw invalid("This file cannot be displayed as source text.");
      return {
        path,
        kind: "file",
        content: new TextDecoder("utf-8", { fatal: true }).decode(content),
      };
    },
  };
}
export function validatePath(path: string): void {
  if (
    path.length > 1000 ||
    path.startsWith("/") ||
    path.includes("\\") ||
    path.split("/").some((s) => s === ".." || s === ".") ||
    [...path].some((c) => c.charCodeAt(0) < 32)
  )
    throw invalid("Choose a valid path inside this repository.");
}
async function boundedText(response: Response, limit: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) throw invalid("The connection returned an empty response.");
  const parts: Uint8Array[] = [];
  let n = 0;
  try {
    while (true) {
      const r = await reader.read();
      if (r.done) break;
      n += r.value.byteLength;
      if (n > limit) {
        await reader.cancel();
        throw invalid("The connection response was too large.");
      }
      parts.push(r.value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(parts).toString("utf8");
}
function invalid(message = "Invalid connection configuration."): AppError {
  return new AppError("invalid_connection", message);
}
function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw invalid("The connection returned an invalid response.");
  return value as Record<string, unknown>;
}
function string(value: unknown): string {
  if (typeof value !== "string" || !value)
    throw invalid("The connection returned an invalid response.");
  return value;
}
function integer(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) < 1)
    throw invalid("The connection returned an invalid response.");
  return Number(value);
}
function githubRepoUrl(value: unknown): string {
  const url = string(value);
  if (!url.startsWith("https://github.com/"))
    throw invalid("GitHub returned an invalid repository URL.");
  return url;
}

export type ManagedGenerationOptions = {
  fallbackConnections?: ModelConfig[];
  contextFallbackConnection?: ModelConfig;
  utilityModel?: ModelConfig;
  judgeModel?: ModelConfig;
  initialCooldowns?: Record<string, number>;
  onConnectionFailure?: (connection: ModelConfig, error: unknown) => void | Promise<void>;
  onConnectionSuccess?: (connection: ModelConfig) => void | Promise<void>;
  now?: () => number;
  completeFor?: (
    config: ModelConfig,
    model: Model<Api>,
    context: Context,
    options: SimpleStreamOptions,
  ) => Promise<AssistantMessage>;
};

export function connectionKey(config: ModelConfig): string {
  return `${config.provider}:${config.modelId}:${config.baseUrl ?? ""}`;
}

function providerErrorText(error: unknown): string {
  return error instanceof Error ? error.message : typeof error === "string" ? error : "";
}

/** Auth/permission failures must never trigger silent failover to another provider. */
export function isTransientProviderError(error: unknown): boolean {
  const message = providerErrorText(error);
  if (
    /\b(401|403)\b|invalid[_ ]?api[_ ]?key|authentication|unauthorized|permission[_ ]?denied|forbidden/i.test(
      message,
    )
  ) {
    return false;
  }
  return /\b(408|409|429|500|502|503|504)\b|rate[_ ]?limit|quota|RESOURCE_EXHAUSTED|too many requests|overloaded|high demand|UNAVAILABLE|timeout|timed out|ETIMEDOUT|ECONNREFUSED|ENOTFOUND|ECONNRESET|socket hang up|network/i.test(
    message,
  );
}

export function isContextOverflowError(error: unknown): boolean {
  if (error instanceof AppError && error.code === "model_context_limit") return true;
  const message = providerErrorText(error);
  return /context[_ ]?(length|window)?[_ ]?(exceeded|limit)|maximum context length|too many tokens|prompt is too long|exceeds (the )?(model'?s )?context|reduce the length of the messages|input token count/i.test(
    message,
  );
}

function buildManagedConnection(config: ModelConfig) {
  const selected = model(config);
  if (!Object.hasOwn(protocols, selected.api))
    throw invalid("This model protocol is not supported.");
  const authKey = config.apiKey || (localPresetProviders.has(config.provider) ? "local-model" : "");
  const models = createModels();
  models.setProvider(
    createProvider({
      id: config.provider,
      models: [selected],
      baseUrl: selected.baseUrl,
      auth: {
        apiKey: {
          name: "Instance credential",
          resolve: async () => ({ auth: { apiKey: authKey } }),
        },
      },
      api: protocols[selected.api as keyof typeof protocols](),
    }),
  );
  const usePinnedFetch = selected.api !== "google-generative-ai";
  return {
    config,
    model: selected,
    async complete(
      m: Model<Api>,
      context: Context,
      options: SimpleStreamOptions,
    ): Promise<AssistantMessage> {
      const endpoint = await publicModelEndpoint(selected.baseUrl);
      return models.completeSimple(m, context, {
        ...options,
        ...(usePinnedFetch ? { fetch: pinnedFetch(endpoint) } : {}),
      });
    },
  };
}

/** Browser-managed endpoint policy also applies to every worker request, not only its setup probe. */
export function createManagedGeneration(
  input: ModelConfig,
  options: ManagedGenerationOptions = {},
): GenerationGateway {
  const connectionCache = new Map<string, ReturnType<typeof buildManagedConnection>>();
  function getConnection(config: ModelConfig) {
    const key = connectionKey(config);
    const existing = connectionCache.get(key);
    if (existing) return existing;
    const built = buildManagedConnection(config);
    connectionCache.set(key, built);
    return built;
  }
  const contextFallback = options.contextFallbackConnection
    ? getConnection(options.contextFallbackConnection)
    : undefined;
  const now = options.now ?? (() => Date.now());
  const cooldownUntil = new Map<string, number>();
  for (const [key, until] of Object.entries(options.initialCooldowns ?? {})) {
    if (typeof until === "number" && Number.isFinite(until) && until > now()) {
      cooldownUntil.set(key, until);
    }
  }
  const failures = new Map<string, number>();

  function connectionList(
    primaryConfig: ModelConfig,
    fallbackConfigs: readonly ModelConfig[],
  ): ReturnType<typeof buildManagedConnection>[] {
    const seenKeys = new Set<string>();
    const connections: ReturnType<typeof buildManagedConnection>[] = [];
    for (const config of [primaryConfig, ...fallbackConfigs.slice(0, 3)]) {
      const key = connectionKey(config);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      connections.push(getConnection(config));
    }
    return connections;
  }

  function recordFailure(connection: ReturnType<typeof buildManagedConnection>, error: unknown) {
    const key = connectionKey(connection.config);
    const count = (failures.get(key) ?? 0) + 1;
    failures.set(key, count);
    const cooldownMs = Math.min(300_000, 15_000 * 2 ** Math.min(count - 1, 5));
    cooldownUntil.set(key, now() + cooldownMs);
    void Promise.resolve(options.onConnectionFailure?.(connection.config, error)).catch(() => {});
  }

  function recordSuccess(connection: ReturnType<typeof buildManagedConnection>) {
    const key = connectionKey(connection.config);
    failures.delete(key);
    cooldownUntil.delete(key);
    void Promise.resolve(options.onConnectionSuccess?.(connection.config)).catch(() => {});
  }

  async function invoke(
    connection: ReturnType<typeof buildManagedConnection>,
    context: Context,
    streamOptions: SimpleStreamOptions,
    attemptOrdinal: number,
  ): Promise<AssistantMessage> {
    const rawDispatch = (
      model: Model<Api>,
      ctx: Context,
      opts: SimpleStreamOptions,
    ): Promise<AssistantMessage> =>
      options.completeFor
        ? options.completeFor(connection.config, model, ctx, opts)
        : connection.complete(model, ctx, opts);
    const hooks = getTransportUsageHooks();
    if (!hooks) {
      return rawDispatch(connection.model, context, streamOptions);
    }
    return observePhysicalAttempt(rawDispatch, connection.model, context, streamOptions, {
      attemptOrdinal,
      hooks,
    });
  }

  async function attempt(
    connection: ReturnType<typeof buildManagedConnection>,
    context: Context,
    streamOptions: SimpleStreamOptions,
    allowContextFallback: boolean,
    fallbackOnContext: ReturnType<typeof buildManagedConnection> | undefined,
    nextOrdinal: () => number,
  ): Promise<AssistantMessage> {
    const key = connectionKey(connection.config);
    try {
      const result = await invoke(connection, context, streamOptions, nextOrdinal());
      recordSuccess(connection);
      return result;
    } catch (error) {
      if (isContextOverflowError(error)) {
        if (allowContextFallback && fallbackOnContext) {
          const contextKey = connectionKey(fallbackOnContext.config);
          if (contextKey !== key && (cooldownUntil.get(contextKey) ?? 0) <= now()) {
            return attempt(fallbackOnContext, context, streamOptions, false, undefined, nextOrdinal);
          }
        }
        throw error;
      }
      if (isTransientProviderError(error)) {
        recordFailure(connection, error);
        throw error;
      }
      throw error;
    }
  }

  function makeRouter(
    primaryConfig: ModelConfig,
    fallbackConfigs: readonly ModelConfig[],
    fallbackOnContext: ReturnType<typeof buildManagedConnection> | undefined,
  ): Completion {
    const list = connectionList(primaryConfig, fallbackConfigs);
    const router: Completion = async (_m, context, streamOptions) => {
      const available = list.filter(
        (connection) => (cooldownUntil.get(connectionKey(connection.config)) ?? 0) <= now(),
      );
      if (available.length === 0) {
        throw new AppError(
          "model_unavailable",
          "all configured model connections are cooling down",
        );
      }
      let ordinal = 0;
      const nextOrdinal = () => ++ordinal;
      let lastError: unknown;
      for (const connection of available) {
        try {
          return await attempt(
            connection,
            context,
            streamOptions,
            true,
            fallbackOnContext,
            nextOrdinal,
          );
        } catch (error) {
          if (isTransientProviderError(error)) {
            lastError = error;
            continue;
          }
          throw error;
        }
      }
      throw lastError ?? new AppError("model_request_failed", "model request failed");
    };
    Object.defineProperty(router, TRANSPORTS_OWN_USAGE, { value: true, enumerable: false });
    return router;
  }

  const primaryCompletion = makeRouter(input, options.fallbackConnections ?? [], contextFallback);
  const utilityCompletion = options.utilityModel
    ? makeRouter(options.utilityModel, options.fallbackConnections ?? [], undefined)
    : undefined;
  const judgeConnection = options.judgeModel ? getConnection(options.judgeModel) : undefined;
  const generationOptions: {
    utilityModelConfig?: ModelConfig;
    utilityComplete?: Completion;
    judgeModelConfig?: ModelConfig;
    judgeComplete?: Completion;
  } = {};
  if (options.utilityModel && utilityCompletion) {
    generationOptions.utilityModelConfig = options.utilityModel;
    generationOptions.utilityComplete = utilityCompletion;
  }
  if (judgeConnection) {
    const judgeComplete: Completion = (_m, ctx, opts) => invoke(judgeConnection, ctx, opts, 1);
    Object.defineProperty(judgeComplete, TRANSPORTS_OWN_USAGE, { value: true, enumerable: false });
    generationOptions.judgeModelConfig = judgeConnection.config;
    generationOptions.judgeComplete = judgeComplete;
  }
  return createGeneration(input, primaryCompletion, generationOptions);
}

export function requireGithubCapabilities(value: unknown): void {
  const installation = object(value),
    permissions =
      typeof installation.permissions === "object" && installation.permissions !== null
        ? (installation.permissions as Record<string, unknown>)
        : {};
  const events = Array.isArray(installation.events) ? installation.events : [];
  const missing: string[] = [];
  if (!["read", "write"].includes(String(permissions.contents))) missing.push("Contents: Read");
  if (permissions.pull_requests !== "write") missing.push("Pull requests: Write");
  if (permissions.issues !== "write") missing.push("Issues: Write");
  if (!events.includes("pull_request")) missing.push("Pull request events");
  if (!events.includes("issue_comment")) missing.push("Issue comment events");
  if (installation.suspended_at) missing.push("an active, non-suspended installation");
  if (missing.length)
    throw invalid(
      "Update the GitHub App and reauthorize its installation. Required: " +
        missing.join(", ") +
        ".",
    );
}
