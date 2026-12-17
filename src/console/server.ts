import { systemStatus, systemDiagnostics } from "./system.ts";
import { profileAvatars } from "./avatars.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { isIP } from "node:net";
import { NetworkStore } from "./network.ts";
import { createPoolTriggerEnqueue, handlePublicActionRoute } from "./action-routes.ts";
import { timingSafeEqual } from "node:crypto";
import { AppError } from "../errors/app-error.ts";
import { readRawBody } from "../github/webhook/raw-body.ts";
import type { ModelConfig } from "../runtime/config.ts";
import { AuthService } from "./auth.ts";
import { ConsoleStore } from "./store.ts";
import { ConsoleQueries } from "./queries.ts";
import { ExecutionStore } from "../execution/store.ts";
import { createConnectionServices, providerChoices } from "./connections.ts";
import { consolePage } from "./view.ts";
import type {
  ConnectionServices,
  ConsoleOptions,
  ConsoleSession,
  SavedConfiguration,
  LoginResult,
} from "./types.ts";

const sessionCookie = "strivon_session",
  claimCookie = "strivon_bootstrap";
const assetFiles = {
  "/assets/console.js": ["./assets/console.js", "text/javascript; charset=utf-8"],
  "/assets/console.css": ["./assets/console.css", "text/css; charset=utf-8"],
  "/assets/logo-owl.webp": ["./assets/logo-owl.webp", "image/webp"],
  "/assets/Gauge.webp": ["./assets/Gauge.webp", "image/webp"],
  "/assets/GitBranch.webp": ["./assets/GitBranch.webp", "image/webp"],
  "/assets/GitPullRequest.webp": ["./assets/GitPullRequest.webp", "image/webp"],
  "/assets/ShieldCheck.webp": ["./assets/ShieldCheck.webp", "image/webp"],
  "/assets/Terminal.webp": ["./assets/Terminal.webp", "image/webp"],
  "/assets/KeyRound.webp": ["./assets/KeyRound.webp", "image/webp"],
  "/assets/geist-sans.woff2": ["./assets/geist-sans.woff2", "font/woff2"],
  "/assets/geist-mono.woff2": ["./assets/geist-mono.woff2", "font/woff2"],
} as const;
const avatarAssets = new Map(
  profileAvatars.map((name) => [
    `/assets/avatars/${name}.png`,
    [`./assets/avatars/${name}.png`, "image/png"] as const,
  ]),
);
const uiPaths = new Set([
  "/",
  "/login",
  "/admin",
  "/setup",
  "/dashboard",
  "/repositories",
  "/reviews",
  "/findings",
  "/activity",
  "/settings",
]);
const securityHeaders = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self' data:; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

export class ConsoleServer {
  private readonly options: ConsoleOptions;
  private readonly auth: AuthService;
  private readonly store: ConsoleStore;
  private readonly queries: ConsoleQueries;
  private readonly execution: ExecutionStore;
  private readonly services: ConnectionServices;
  private readonly assets = new Map<string, Promise<Buffer>>();
  private readonly network: NetworkStore;
  constructor(options: ConsoleOptions, services: ConnectionServices = createConnectionServices()) {
    this.options = options;
    this.network = new NetworkStore(options.pool);
    this.auth = new AuthService(options.pool, {
      bootstrapToken: options.bootstrapToken,
      encryptionKey: options.encryptionKey,
    });
    this.store = new ConsoleStore(options.pool, options.encryptionKey);
    this.queries = new ConsoleQueries(options.pool);
    this.execution = new ExecutionStore(options.pool);
    this.services = services;
  }
  async webhookSecret(): Promise<string> {
    return (
      (await this.store.runtimeConfiguration())?.github?.webhookSecret ?? this.options.webhookSecret
    );
  }
  async handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const path = (req.url ?? "/").split("?")[0]!;
    const asset =
      avatarAssets.get(path) ??
      (Object.hasOwn(assetFiles, path) ? assetFiles[path as keyof typeof assetFiles] : undefined);
    const isPublicAction =
      path.startsWith("/assets/badges/") ||
      path === "/visuals/verdict.svg" ||
      path === "/actions/trigger";
    if (
      !isPublicAction &&
      !path.startsWith("/api/") &&
      path !== "/internal/tls/allow" &&
      !asset &&
      !uiPaths.has(path)
    )
      return false;
    try {
      if (path === "/internal/tls/allow") {
        const domain = new URL(req.url ?? "/", "http://localhost").searchParams.get("domain");
        const settings = await this.network.get();
        const configured = this.options.publicBaseUrl
          ? new URL(this.options.publicBaseUrl).hostname
          : null;
        res.writeHead(
          req.method === "GET" &&
            domain &&
            (settings.domains.includes(domain) || domain === configured)
            ? 200
            : 403,
          { "cache-control": "no-store" },
        );
        res.end();
        return true;
      }
      const origin = await this.assertHost(req);
      if (
        isPublicAction &&
        (await handlePublicActionRoute({
          req,
          res,
          triggerSecret: this.options.encryptionKey,
          enqueueTrigger: createPoolTriggerEnqueue(this.options.pool),
        }))
      ) {
        return true;
      }
      if (req.method === "GET" && asset) {
        const [file, type] = asset;
        let value = this.assets.get(path);
        if (!value) {
          value = readFile(new URL(file, import.meta.url));
          this.assets.set(path, value);
        }
        res.writeHead(200, { ...securityHeaders, "content-type": type });
        res.end(await value);
        return true;
      }
      if (req.method === "GET" && uiPaths.has(path)) {
        res.writeHead(200, { ...securityHeaders, "content-type": "text/html; charset=utf-8" });
        res.end(consolePage());
        return true;
      }
      if (!path.startsWith("/api/")) {
        this.json(res, 405, {
          error: { code: "method_not_allowed", message: "Method not allowed." },
        });
        return true;
      }
      await this.api(req, res, new URL(req.url ?? "/", "http://localhost"), origin);
      return true;
    } catch (error) {
      const code = error instanceof AppError ? error.code : "service_unavailable";
      const status = [
        "unauthorized",
        "invalid_session",
        "invalid_credentials",
        "invalid_login",
        "bootstrap_required",
        "invalid_bootstrap",
        "bootstrap_invalid",
      ].includes(code)
        ? 401
        : ["forbidden", "invalid_origin", "invalid_host", "invalid_csrf", "csrf_failed"].includes(
              code,
            )
          ? 403
          : [
                "already_registered",
                "owner_exists",
                "registration_closed",
                "configuration_conflict",
                "setup_complete",
                "bootstrap_closed",
              ].includes(code)
            ? 409
            : ["rate_limited", "too_many_attempts", "auth_rate_limited", "auth_busy"].includes(code)
              ? 429
              : code === "payload_too_large"
                ? 413
                : code === "service_unavailable"
                  ? 503
                  : 400;
      const messages: Record<string, string> = {
        service_unavailable: "The service is temporarily unavailable. Try again.",
        unauthorized: "Sign in to continue.",
        invalid_credentials: "Email or password is incorrect.",
        invalid_login: "Email or password is incorrect.",
        invalid_invite: "This invitation is invalid or expired.",
        invalid_role: "Choose admin or member.",
        invalid_account: "Enter a valid email and a password of at least 12 characters.",
        registration_closed: "An owner account already exists. Sign in instead.",
        configuration_conflict:
          "Configuration changed in another tab. Refresh and test the connection again.",
        invalid_csrf: "Your session changed. Reload and try again.",
        invalid_origin: "This request origin is not permitted.",
        invalid_host: "Open this instance through its configured URL.",
        bootstrap_required: "Open the setup link printed by your installer.",
        invalid_bootstrap: "The setup link is invalid or expired.",
        bootstrap_invalid: "The setup link is invalid or expired.",
        invalid_reset: "Check your email address and bootstrap token and try again.",
        owner_exists: "An owner account already exists. Sign in instead.",
        already_registered: "An owner account already exists. Sign in instead.",
        rate_limited: "Too many attempts. Wait before trying again.",
        auth_rate_limited: "Too many attempts. Wait before trying again.",
      };
      // Only allow messages generated by our own boundary validation/connection layer.
      const safe =
        error instanceof AppError &&
        (code === "invalid_connection" ||
          code === "provider_test_failed" ||
          code.startsWith("github_"))
          ? error.message
          : (messages[code] ?? friendly(code));
      this.json(res, status, { error: { code, message: safe } });
      return true;
    }
  }
  private async api(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
    origin: string,
  ): Promise<void> {
    const method = req.method ?? "GET",
      path = url.pathname;
    const cookie = cookies(req.headers.cookie);
    if (method === "GET" && path === "/api/session") {
      const token = cookie[sessionCookie] ?? "";
      const session = await this.auth.authenticate(token);
      if (session) {
        const refreshedMaxAge = await this.auth.refreshPersistentSession(token);
        if (refreshedMaxAge !== null) {
          this.cookie(res, sessionCookie, token, refreshedMaxAge, origin);
        }
      }
      this.json(res, 200, await this.sessionState(session, cookie[claimCookie]));
      return;
    }
    if (method === "POST") this.assertOrigin(req, origin);
    if (method === "POST" && path === "/api/bootstrap/claim") {
      const data = await body(req),
        token = field(data, "token", 256);
      const claim = await this.auth.claimBootstrap(token, req.socket?.remoteAddress ?? "unknown");
      this.cookie(res, claimCookie, claim, 600, origin);
      this.json(res, 200, { claimed: true });
      return;
    }
    if (method === "POST" && (path === "/api/register" || path === "/api/login")) {
      const data = await body(req),
        email = field(data, "email", 254),
        password = field(data, "password", 1024),
        remember = optionalBoolean(data.remember, true);
      const ip = req.socket?.remoteAddress ?? "unknown";
      if (path === "/api/register" && (await this.auth.hasOwner()))
        throw new AppError("registration_closed", "registration closed");
      const result: LoginResult =
        path === "/api/register"
          ? await this.auth.register({
              email,
              password,
              claim: cookie[claimCookie] ?? "",
              remember,
              ip,
            })
          : await this.auth.login({ email, password, remember, ip });
      this.cookie(res, sessionCookie, result.sessionToken, result.sessionMaxAge, origin);
      if (path === "/api/register") this.cookie(res, claimCookie, "", 0, origin, true);
      this.json(res, 200, await this.sessionState(result));
      return;
    }
    if (method === "POST" && path === "/api/invite/accept") {
      const data = await body(req);
      const result = await this.auth.acceptInvite(
        field(data, "token", 64),
        field(data, "password", 1024),
        optionalBoolean(data.remember, true),
        req.socket?.remoteAddress ?? "unknown",
      );
      this.cookie(res, sessionCookie, result.sessionToken, result.sessionMaxAge, origin);
      this.json(res, 200, await this.sessionState(result));
      return;
    }
    if (method === "POST" && path === "/api/password/reset") {
      const data = await body(req),
        email = field(data, "email", 254),
        bootstrapToken = field(data, "bootstrapToken", 256),
        newPassword = field(data, "newPassword", 1024);
      const ip = req.socket?.remoteAddress ?? "unknown";
      await this.auth.resetPassword({ email, bootstrapToken, newPassword, ip });
      this.cookie(res, sessionCookie, "", 0, origin);
      this.json(res, 200, { reset: true });
      return;
    }
    const session = await this.auth.authenticate(cookie[sessionCookie] ?? "");
    if (!session) throw new AppError("unauthorized", "sign in required");
    if (method === "POST") this.assertCsrf(req, session);
    const org = session.user.orgId;
    if (method === "POST" && path === "/api/logout") {
      await this.auth.logout(cookie[sessionCookie]!);
      this.cookie(res, sessionCookie, "", 0, origin);
      this.json(res, 200, { ok: true });
      return;
    }
    if (method === "POST" && path === "/api/account/password") {
      const data = await body(req),
        currentPassword = field(data, "currentPassword", 1024),
        newPassword = field(data, "newPassword", 1024);
      const ip = req.socket?.remoteAddress ?? "unknown";
      await this.auth.changePassword({
        userId: session.user.id,
        currentPassword,
        newPassword,
        ip,
      });
      this.json(res, 200, { updated: true });
      return;
    }
    if (method === "GET" && path === "/api/system/status") {
      this.json(res, 200, await systemStatus(this.options.pool));
      return;
    }
    if (session.user.role !== "admin" && session.user.role !== "owner") {
      const read =
        method === "GET" &&
        ([
          "/api/dashboard",
          "/api/findings",
          "/api/reviews",
          "/api/activity",
          "/api/repositories",
        ].includes(path) ||
          /^\/api\/reviews\/[a-f0-9-]{36}\/timeline$/i.test(path));
      const approve =
        method === "POST" && /^\/api\/reviews\/[a-f0-9-]{36}\/(approve|decline)$/i.test(path);
      if (!read && !approve) throw new AppError("forbidden", "Administrator required");
    }
    if (method === "GET" && path === "/api/system/diagnostics") {
      this.json(res, 200, await systemDiagnostics(this.options));
      return;
    }
    if (method === "POST" && path === "/api/team/invites") {
      const data = await body(req);
      this.json(
        res,
        200,
        await this.auth.invite(session.user, field(data, "email", 254), field(data, "role", 12)),
      );
      return;
    }
    if (method === "GET" && path === "/api/team/audit") {
      const result = await this.options.pool.query(
        `SELECT id,actor,action,target,created_at AS "createdAt" FROM strivon.admin_audit_log WHERE org_id=$1 ORDER BY id DESC LIMIT 200`,
        [org],
      );
      this.json(res, 200, { events: result.rows });
      return;
    }
    const store = new ConsoleStore(
      this.options.pool,
      this.options.encryptionKey,
      session.user.email,
    );
    if (method === "GET" && path === "/api/setup") {
      const c = await store.configuration(org);
      this.json(res, 200, {
        setup: setup(c),
        github: c.github
          ? {
              appId: c.github.appId,
              installationId: c.github.installationId,
              hasPrivateKey: true,
              configured: Boolean(c.githubTestedAt),
              testedAt: c.githubTestedAt,
            }
          : null,
        provider: c.model
          ? {
              provider: c.model.provider,
              modelId: c.model.modelId,
              baseUrl: c.model.baseUrl,
              api: c.model.api,
              contextWindow: c.model.contextWindow,
              maxTokens: c.model.maxTokens,
              hasApiKey: true,
              configured: Boolean(c.modelTestedAt),
              testedAt: c.modelTestedAt,
            }
          : null,
        providers: providerChoices,
        connections: (await store.connections(org)).map((row) => ({
          id: row.id,
          ...modelSummary(row.model, row.testedAt),
          active:
            row.model.provider === c.model?.provider &&
            row.model.modelId === c.model?.modelId &&
            (row.model.baseUrl ?? "") === (c.model?.baseUrl ?? ""),
          cooldownUntil: row.cooldownUntil,
          consecutiveFailures: row.consecutiveFailures,
        })),
        fallbackChain: {
          connectionIds: c.fallbackConnectionIds ?? [],
          contextFallbackConnectionId: c.contextFallbackConnectionId ?? null,
        },
        utilityConnectionId: c.utilityConnectionId ?? null,
        budget: await store.budget(org),
        network: {
          ...(await this.network.get()),
          environmentUrl: this.options.publicBaseUrl ?? null,
          managedHttps: Boolean(this.options.managedHttps),
        },
      });
      return;
    }
    if (method === "POST" && path === "/api/settings/budget") {
      const data = await body(req);
      const monthlyBudgetUsd = optionalString(data.monthlyBudgetUsd, 40);
      const parsedBudget = monthlyBudgetUsd === undefined ? null : Number(monthlyBudgetUsd);
      if (parsedBudget !== null && (!Number.isFinite(parsedBudget) || parsedBudget < 0))
        throw invalid("Enter a valid non-negative monthly budget in USD.");
      const policy = optionalString(data.budgetPolicy, 20);
      if (policy !== undefined && policy !== "hold" && policy !== "fallback")
        throw invalid("Choose hold or fallback budget policy.");
      await store.saveBudget(org, {
        monthlyBudgetUsd: parsedBudget,
        ...(policy ? { budgetPolicy: policy } : {}),
      });
      this.json(res, 200, { budget: await store.budget(org) });
      return;
    }
    if (method === "POST" && path === "/api/repositories/approval-mode") {
      const data = await body(req);
      const githubId = field(data, "githubId", 30);
      const approvalMode = field(data, "approvalMode", 20);
      if (!/^[0-9]{1,30}$/.test(githubId)) throw invalid("Select a valid repository.");
      if (approvalMode !== "forks" && approvalMode !== "none" && approvalMode !== "all")
        throw invalid("Choose forks, none, or all approval mode.");
      await store.saveRepositoryApprovalMode(org, githubId, approvalMode);
      this.json(res, 200, { repositories: await store.repositories(org) });
      return;
    }
    if (method === "POST" && path === "/api/repositories/budget") {
      const data = await body(req);
      const githubId = field(data, "githubId", 30);
      if (!/^[0-9]{1,30}$/.test(githubId)) throw invalid("Select a valid repository.");
      const monthlyBudgetUsdRaw = optionalString(data.monthlyBudgetUsd, 40);
      const parsedBudget = monthlyBudgetUsdRaw === undefined ? null : Number(monthlyBudgetUsdRaw);
      if (parsedBudget !== null && (!Number.isFinite(parsedBudget) || parsedBudget < 0))
        throw invalid("Enter a valid non-negative monthly budget in USD.");
      const policy = optionalString(data.budgetPolicy, 20);
      if (policy !== undefined && policy !== "hold" && policy !== "fallback")
        throw invalid("Choose hold or fallback budget policy.");
      await store.saveRepositoryBudget(org, githubId, {
        monthlyBudgetUsd: parsedBudget,
        ...(policy ? { budgetPolicy: policy } : {}),
      });
      const spends = await this.queries.repositorySpend(org);
      this.json(res, 200, {
        repositories: (await store.repositories(org)).map((repo) => ({
          ...repo,
          ...spendFor(
            spends.find((spend) => spend.owner === repo.owner && spend.name === repo.name),
          ),
        })),
      });
      return;
    }
    if (method === "POST" && path === "/api/settings/network") {
      this.json(res, 200, { network: await this.network.save(await body(req), session.user) });
      return;
    }
    if (method === "POST" && path === "/api/settings/dns") {
      const data = await body(req);
      this.json(
        res,
        200,
        await this.network.dns(field(data, "domain", 253), field(data, "serverIp", 100)),
      );
      return;
    }
    if (
      method === "POST" &&
      ["/api/connections/activate", "/api/connections/remove"].includes(path)
    ) {
      const data = await body(req),
        id = field(data, "id", 36);
      if (!/^[a-f0-9-]{36}$/i.test(id)) throw invalid("Select a saved model connection.");
      if (path.endsWith("activate")) await store.activateConnection(org, id);
      else await store.removeConnection(org, id);
      this.json(res, 200, { ok: true });
      return;
    }
    if (method === "POST" && path === "/api/connections/utility") {
      const data = await body(req);
      const rawId = data.id;
      if (rawId !== undefined && rawId !== null && typeof rawId !== "string") {
        throw invalid("Choose a saved utility connection.");
      }
      const id = typeof rawId === "string" && rawId ? rawId : null;
      await store.saveUtilityConnection(org, id);
      this.json(res, 200, { utilityConnectionId: id });
      return;
    }
    if (method === "POST" && path === "/api/connections/fallback") {
      const data = await body(req);
      if (
        !Array.isArray(data.fallbackConnectionIds) ||
        data.fallbackConnectionIds.length > 3 ||
        data.fallbackConnectionIds.some((id) => typeof id !== "string")
      ) {
        throw invalid("Choose up to 3 saved connections for the fallback chain.");
      }
      const contextFallback = data.contextFallbackConnectionId;
      if (
        contextFallback !== undefined &&
        contextFallback !== null &&
        typeof contextFallback !== "string"
      ) {
        throw invalid("Choose a valid context fallback connection.");
      }
      const fallbackConnectionIds = data.fallbackConnectionIds as string[];
      const contextFallbackConnectionId =
        typeof contextFallback === "string" && contextFallback ? contextFallback : null;
      await store.saveFallbackConnections(org, {
        fallbackConnectionIds,
        contextFallbackConnectionId,
      });
      const c = await store.configuration(org);
      this.json(res, 200, {
        fallbackChain: {
          connectionIds: c.fallbackConnectionIds ?? [],
          contextFallbackConnectionId: c.contextFallbackConnectionId ?? null,
        },
        utilityConnectionId: c.utilityConnectionId ?? null,
      });
      return;
    }
    if (method === "GET" && path === "/api/models") {
      const provider = url.searchParams.get("provider") ?? "";
      this.json(res, 200, { models: this.services.models(provider) });
      return;
    }
    if (method === "POST" && path === "/api/setup/webhook-secret") {
      const c = await store.configuration(org);
      this.json(res, 200, { secret: c.github?.webhookSecret ?? this.options.webhookSecret });
      return;
    }
    if (method === "POST" && path === "/api/setup/github") {
      const data = await body(req),
        old = (await store.configuration(org)).github;
      const appId = field(data, "appId", 100);
      const privateKey =
        optionalString(data.privateKey, 16_384) || (old?.appId === appId ? old.privateKey : "");
      if (!privateKey) throw invalid("GitHub App private key is required.");
      const installationId = optionalInteger(data.installationId);
      const result = await this.services.github(
        { appId, privateKey, installationId },
        AbortSignal.timeout(30_000),
      );
      const savedVersion = await store.saveGithub(
        org,
        {
          appId,
          privateKey,
          installationId: result.installationId,
          webhookSecret:
            optionalString(data.webhookSecret, 16_384) ??
            old?.webhookSecret ??
            this.options.webhookSecret,
        },
        result.installationId > 0 && result.repositories.length > 0,
      );
      await store.syncRepositories(org, result.repositories, savedVersion);
      this.json(res, 200, {
        ...result,
        repositories: await store.repositories(org),
        setup: setup(await store.configuration(org)),
      });
      return;
    }
    if (method === "POST" && path === "/api/setup/provider") {
      const data = await body(req);
      const connectionId = optionalString(data.connectionId, 36);
      const old = connectionId
        ? (await store.connections(org)).find((c) => c.id === connectionId)?.model
        : (await store.configuration(org)).model;
      const provider = field(data, "provider", 100),
        modelId = field(data, "modelId", 300);
      if (!providerChoices.some((p) => p.id === provider))
        throw invalid("Select a supported provider.");
      const baseUrl = optionalString(data.baseUrl, 2000),
        api = optionalString(data.api, 100);
      const sameOrigin = old?.provider === provider && (old.baseUrl ?? "") === (baseUrl ?? "");
      const apiKey = optionalString(data.apiKey, 16_384) || (sameOrigin ? (old?.apiKey ?? "") : "");
      if (!apiKey && !["custom", "ollama", "vllm"].includes(provider))
        throw invalid("Enter the API key for this provider connection.");
      const input: ModelConfig = {
        provider,
        modelId,
        apiKey,
        baseUrl,
        api,
        contextWindow: optionalInteger(data.contextWindow),
        maxTokens: optionalInteger(data.maxTokens),
      };
      await this.services.testModel(input, AbortSignal.timeout(20_000));
      await store.saveModel(org, input, true);
      this.json(res, 200, { tested: true, setup: setup(await store.configuration(org)) });
      return;
    }
    if (method === "GET" && path === "/api/repositories") {
      const spends = await this.queries.repositorySpend(org);
      this.json(res, 200, {
        repositories: (await store.repositories(org)).map((repo) => ({
          ...repo,
          ...spendFor(
            spends.find((spend) => spend.owner === repo.owner && spend.name === repo.name),
          ),
        })),
      });
      return;
    }
    if (method === "POST" && path === "/api/repositories") {
      const data = await body(req);
      if (
        !Array.isArray(data.ids) ||
        data.ids.length > 500 ||
        data.ids.some((id) => typeof id !== "string" || !/^[0-9]{1,30}$/.test(id))
      )
        throw invalid("Select valid repositories from your installation.");
      await store.selectRepositories(org, data.ids as string[]);
      const spends = await this.queries.repositorySpend(org);
      this.json(res, 200, {
        repositories: (await store.repositories(org)).map((repo) => ({
          ...repo,
          ...spendFor(
            spends.find((spend) => spend.owner === repo.owner && spend.name === repo.name),
          ),
        })),
      });
      return;
    }
    if (method === "POST" && path === "/api/setup/complete") {
      await store.completeSetup(org);
      this.json(res, 200, { setup: setup(await store.configuration(org)) });
      return;
    }
    if (method === "GET" && path === "/api/dashboard") {
      const days = url.searchParams.get("days") === "30" ? 30 : 7;
      this.json(res, 200, await this.queries.dashboard(org, days));
      return;
    }
    if (method === "GET" && path === "/api/reviews") {
      this.json(res, 200, { reviews: await this.queries.reviews(org) });
      return;
    }
    if (method === "GET" && path === "/api/findings") {
      this.json(res, 200, { findings: await this.queries.findings(org) });
      return;
    }
    if (method === "GET" && path === "/api/activity") {
      this.json(res, 200, { activity: await this.queries.activity(org) });
      return;
    }
    const timeline = /^\/api\/reviews\/([a-f0-9-]{36})\/timeline$/i.exec(path);
    if (method === "GET" && timeline) {
      const runId = timeline[1]!.toLowerCase();
      this.json(res, 200, { runId, events: await this.queries.runTimeline(org, runId) });
      return;
    }
    const approve = /^\/api\/reviews\/([a-f0-9-]{36})\/(approve|decline)$/i.exec(path);
    if (method === "POST" && approve) {
      const runId = approve[1]!.toLowerCase();
      const result =
        approve[2]!.toLowerCase() === "approve"
          ? await this.execution.approveHeldRun(org, runId, session.user.email)
          : await this.execution.declineHeldRun(org, runId, session.user.email);
      this.json(res, 200, result);
      return;
    }
    const replay = /^\/api\/reviews\/([a-f0-9-]{36})\/replay$/i.exec(path);
    if (method === "POST" && replay) {
      const result = await this.execution.replayRun(org, replay[1]!.toLowerCase());
      this.json(res, 200, result);
      return;
    }
    if (
      method === "POST" &&
      (path === "/api/reviews/replay" || path === "/api/reviews/bulk-replay")
    ) {
      const data = await body(req);
      if (
        !Array.isArray(data.ids) ||
        data.ids.length > 50 ||
        data.ids.some((id) => typeof id !== "string" || !/^[a-f0-9-]{36}$/i.test(id))
      ) {
        throw invalid("Choose up to 50 review runs to replay.");
      }
      const replayed: string[] = [];
      const skipped: { id: string; code: string }[] = [];
      for (const id of data.ids as string[]) {
        try {
          await this.execution.replayRun(org, id.toLowerCase());
          replayed.push(id.toLowerCase());
        } catch (error) {
          if (
            error instanceof AppError &&
            ["run_not_found", "run_not_replayable"].includes(error.code)
          ) {
            skipped.push({ id, code: error.code });
          } else {
            throw error;
          }
        }
      }
      this.json(res, 200, { replayed, skipped });
      return;
    }
    if (method === "GET" && path === "/api/system/outbox-failed") {
      this.json(res, 200, { failedOutbox: await this.queries.failedOutbox() });
      return;
    }
    const tree = /^\/api\/repositories\/([0-9]{1,30})\/tree$/.exec(path);
    if (method === "GET" && tree) {
      const repo = (await store.repositories(org)).find((r) => r.githubId === tree[1]);
      const c = await store.configuration(org);
      if (!repo || !c.github || repo.installationId !== c.github.installationId)
        throw new AppError("forbidden", "repository unavailable");
      this.json(
        res,
        200,
        await this.services.tree(
          c.github,
          repo,
          url.searchParams.get("path") ?? "",
          AbortSignal.timeout(20_000),
        ),
      );
      return;
    }
    this.json(res, 404, { error: { code: "not_found", message: "Not found." } });
  }
  private async sessionState(session: ConsoleSession | null, claim?: string) {
    return {
      hasOwner: await this.auth.hasOwner(),
      authenticated: Boolean(session),
      user: session?.user ?? null,
      csrfToken: session?.csrfToken ?? null,
      setup: session
        ? setup(await this.store.configuration(session.user.orgId))
        : { githubConfigured: false, providerConfigured: false, complete: false },
      bootstrapClaimed: claim ? await this.auth.validBootstrapClaim(claim) : false,
    };
  }
  private cookie(
    res: ServerResponse,
    name: string,
    value: string,
    maxAge: number,
    origin: string,
    append = false,
  ) {
    const sameSite = name === sessionCookie ? "Lax" : "Strict";
    const cookie = `${name}=${value}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${maxAge}${origin.startsWith("https://") ? "; Secure" : ""}`;
    const old = append ? res.getHeader("set-cookie") : undefined;
    res.setHeader(
      "set-cookie",
      old ? [...(Array.isArray(old) ? old.map(String) : [String(old)]), cookie] : cookie,
    );
  }
  private json(res: ServerResponse, status: number, value: unknown) {
    res.writeHead(status, {
      ...securityHeaders,
      "content-type": "application/json; charset=utf-8",
    });
    res.end(JSON.stringify(value));
  }
  private async assertHost(req: IncomingMessage): Promise<string> {
    let actual: URL;
    try {
      const host = req.headers.host ?? "";
      actual = new URL(`http://${host}`);
      if (
        actual.host !== host.toLowerCase() ||
        actual.username ||
        actual.password ||
        actual.pathname !== "/"
      )
        throw new Error();
    } catch {
      throw new AppError("invalid_host", "invalid host");
    }
    const settings = await this.network.get();
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(actual.hostname);
    const ip = isIP(actual.hostname.replace(/^\[|\]$/g, ""));
    if (this.options.publicBaseUrl && actual.host === new URL(this.options.publicBaseUrl).host)
      return new URL(this.options.publicBaseUrl).origin;
    if (local || ip) return actual.origin;
    if (!actual.port && settings.domains.includes(actual.hostname))
      return `https://${actual.hostname}`;
    throw new AppError("invalid_host", "invalid host");
  }
  private assertOrigin(req: IncomingMessage, expected: string) {
    const raw = req.headers.origin;
    if (typeof raw !== "string" || raw !== expected)
      throw new AppError("invalid_origin", "invalid origin");
  }
  private assertCsrf(req: IncomingMessage, session: ConsoleSession) {
    const value = req.headers["x-csrf-token"];
    if (typeof value !== "string" || !same(value, session.csrfToken))
      throw new AppError("invalid_csrf", "invalid csrf");
  }
}
function cookies(value: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  for (const part of (value ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0) {
      const name = part.slice(0, at).trim(),
        v = part.slice(at + 1).trim();
      if ((name === sessionCookie || name === claimCookie) && /^[a-f0-9]{64}$/.test(v))
        result[name] = v;
    }
  }
  return result;
}
function spendFor(
  spend:
    | {
        monthlyBudgetUsd: number | null;
        budgetPolicy: "hold" | "fallback";
        monthlySpendUsd: number | null;
      }
    | undefined,
) {
  return spend
    ? {
        monthlyBudgetUsd: spend.monthlyBudgetUsd,
        budgetPolicy: spend.budgetPolicy,
        monthlySpendUsd: spend.monthlySpendUsd,
      }
    : { monthlyBudgetUsd: null, budgetPolicy: "hold" as const, monthlySpendUsd: null };
}
function setup(c: SavedConfiguration) {
  return {
    githubConfigured: Boolean(c.githubTestedAt && c.github?.installationId),
    providerConfigured: Boolean(c.modelTestedAt && c.model),
    complete: Boolean(c.completedAt),
  };
}
async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  const raw = await readRawBody(req, 65_536);
  try {
    const data = JSON.parse(raw.toString("utf8"));
    if (typeof data !== "object" || data === null || Array.isArray(data)) throw new Error();
    return data;
  } catch {
    throw invalid("Enter valid form data.");
  }
}
function field(data: Record<string, unknown>, name: string, max: number): string {
  const value = data[name];
  if (
    typeof value !== "string" ||
    !value.trim() ||
    Buffer.byteLength(value) > max ||
    value.includes("\0")
  )
    throw invalid(`Enter a valid ${name}.`);
  return name === "password" ? value : value.trim();
}
function optionalString(value: unknown, max: number): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || Buffer.byteLength(value) > max || value.includes("\0"))
    throw invalid("Invalid configuration field.");
  return value.trim() || undefined;
}
function optionalInteger(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const n = typeof value === "string" && /^[1-9]\d*$/.test(value) ? Number(value) : value;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 1)
    throw invalid("Enter a valid positive number.");
  return n;
}
function optionalBoolean(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "boolean") throw invalid("Enter valid form data.");
  return value;
}
function same(a: string, b: string): boolean {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
function invalid(message: string): AppError {
  return new AppError("invalid_connection", message);
}
function friendly(code: string): string {
  if (code.includes("password")) return "Use a password of at least 12 characters.";
  if (code.includes("email")) return "Enter a valid email address.";
  if (code.includes("setup") || code.includes("repository"))
    return "Complete the connection tests and select at least one repository.";
  if (code.includes("bootstrap")) return "Open the fresh setup link printed by your installer.";
  if (code.includes("rate")) return "Too many attempts. Wait before trying again.";
  return "The request could not be completed. Check the fields and try again.";
}

function modelSummary(model: ModelConfig, testedAt: string) {
  return {
    provider: model.provider,
    modelId: model.modelId,
    baseUrl: model.baseUrl,
    api: model.api,
    contextWindow: model.contextWindow,
    maxTokens: model.maxTokens,
    hasApiKey: true,
    configured: true,
    testedAt,
  };
}
