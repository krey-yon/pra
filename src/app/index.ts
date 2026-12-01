import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import { type Pool } from "pg";
import { AppError } from "../errors/app-error.ts";
import { loadConfig, type Config } from "../config/config.ts";
import { connectDatabase, openDatabasePool } from "../db/database.ts";
import { assertSchemaReady, runMigrations } from "../db/migrations.ts";
import { acceptWebhookDelivery } from "../db/webhook-inbox.ts";
import { recordWebhookDelivery } from "../github/webhook/webhook-delivery.ts";
import { dispatchWebhook } from "../github/webhook/dispatch-webhook.ts";
import { logError, logInfo } from "../log/log.ts";
import { keepRawBody, readRawBody } from "../github/webhook/raw-body.ts";
import { startWorkerProcess } from "./worker.ts";
import { ConsoleServer } from "../console/server.ts";
import { resolveHostSecret } from "../config/host-secret.ts";

type DatabaseConnect = (pool: Pool) => Promise<void>;
type DatabaseProbe = () => Promise<void>;
type WebhookRequest = {
  event: string | undefined;
  signatureHeader: string | undefined;
  rawBody: Buffer;
  secret: string;
};

export type WebhookPersistence = typeof acceptWebhookDelivery;
export type HttpOptions = {
  webhookSecret: string;
  persistWebhook?: WebhookPersistence;
  console?: ConsoleServer;
};

export function createHttpServer(
  pool: Pool,
  connect: DatabaseConnect,
  options: HttpOptions = { webhookSecret: "" },
): Server {
  const server = createServer((request, response) => {
    void handleHttpRequest(
      request,
      response,
      pool,
      connect,
      options.webhookSecret,
      options.persistWebhook,
      options.console,
    ).catch(() => {
      logError("http_request_failed");
      if (!response.headersSent) writePlain(response, 500, "internal error");
      else response.end();
    });
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5_000;
  return server;
}

export async function handleHttpRequest(
  request: IncomingMessage,
  response: ServerResponse,
  pool: Pool,
  connect: DatabaseConnect,
  webhookSecret: string = "",
  persistWebhook: WebhookPersistence = acceptWebhookDelivery,
  console?: ConsoleServer,
): Promise<void> {
  if (isWebhookPath(request.method, request.url)) {
    let secret = webhookSecret;
    try {
      if (console) secret = await console.webhookSecret();
    } catch {
      writePlain(response, 503, "temporarily unavailable");
      return;
    }
    await respondToWebhook(request, response, secret, pool, persistWebhook);
    return;
  }
  if (console && (await console.handle(request, response))) return;
  await respondForPath(response, request.method, request.url, probeDatabase(pool, connect));
}

export function startHttpServer(
  port: number,
  pool: Pool,
  connect: DatabaseConnect,
  options?: HttpOptions,
): Server {
  const server = createHttpServer(pool, connect, options);
  listenOnPort(server, port);
  return server;
}

async function respondForPath(
  response: ServerResponse,
  method: string | undefined,
  url: string | undefined,
  probe: DatabaseProbe,
): Promise<void> {
  if (method === "GET" && url === "/") {
    writePlain(response, 503, "console unavailable");
    return;
  }
  if (isHealthPath(method, url)) {
    respondWithOk(response);
    return;
  }
  if (isReadyPath(method, url)) {
    await respondWithReady(response, probe);
    return;
  }
  respondNotFound(response);
}

function isWebhookPath(method: string | undefined, url: string | undefined): boolean {
  return method === "POST" && url === "/webhooks";
}

async function respondToWebhook(
  request: IncomingMessage,
  response: ServerResponse,
  secret: string,
  pool: Pool,
  persistWebhook: WebhookPersistence,
): Promise<void> {
  try {
    await acceptWebhook(request, response, secret, pool, persistWebhook);
  } catch (error: unknown) {
    writeWebhookError(response, error);
  }
}

async function acceptWebhook(
  request: IncomingMessage,
  response: ServerResponse,
  secret: string,
  pool: Pool,
  persistWebhook: WebhookPersistence,
): Promise<void> {
  if (secret.length === 0) {
    writePlain(response, 503, "webhook unavailable");
    return;
  }
  const body = await readRawBody(request);
  keepRawBody(request, body);
  const result = dispatchWebhook(webhookInput(request, body, secret));
  if (result.kind === "unmatched") {
    logError(`webhook_unauthorized:${firstHeader(request.headers["x-github-event"]) ?? "unknown"}`);
    writePlain(response, 401, "unauthorized");
    return;
  }
  const event = firstHeader(request.headers["x-github-event"]);
  if (!event || !/^[a-z_]{1,100}$/.test(event)) {
    throw new AppError("invalid_delivery", "invalid delivery");
  }
  if (result.kind === "ignored") {
    logInfo(`webhook_ignored:${event}`);
    writePlain(response, 200, "ignored");
    return;
  }
  const deliveryId = firstHeader(request.headers["x-github-delivery"]);
  if (!deliveryId || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(deliveryId)) {
    throw new AppError("invalid_delivery", "invalid delivery");
  }
  const delivery = recordWebhookDelivery({ deliveryId, event, rawBody: body });
  const outcome = await persistWebhook(pool, { ...delivery, payload: result });
  logInfo(`webhook_accepted:${event}:${deliveryId}:${outcome}`);
  writePlain(response, 202, outcome === "duplicate" ? "already accepted" : "accepted");
}

function webhookInput(request: IncomingMessage, body: Buffer, secret: string): WebhookRequest {
  return {
    event: firstHeader(request.headers["x-github-event"]),
    signatureHeader: firstHeader(request.headers["x-hub-signature-256"]),
    rawBody: body,
    secret,
  };
}

function firstHeader(value: string | string[] | undefined): string | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (value === undefined) {
    return undefined;
  }
  return value[0];
}

function writeWebhookError(response: ServerResponse, error: unknown): void {
  if (isAppError(error, "payload_too_large")) {
    writePlain(response, 413, "payload too large");
    return;
  }
  if (isAppError(error, "invalid_payload") || isAppError(error, "invalid_delivery")) {
    writePlain(response, 400, "invalid payload");
    return;
  }
  if (isAppError(error, "delivery_conflict")) {
    writePlain(response, 409, "delivery conflict");
    return;
  }
  logError("webhook_persistence_failed");
  writePlain(response, 503, "temporarily unavailable");
}

function isAppError(error: unknown, code: string): error is AppError {
  return error instanceof AppError && error.code === code;
}

function isHealthPath(method: string | undefined, url: string | undefined): boolean {
  return method === "GET" && url === "/health";
}

function isReadyPath(method: string | undefined, url: string | undefined): boolean {
  return method === "GET" && url === "/ready";
}

function probeDatabase(pool: Pool, connect: DatabaseConnect): DatabaseProbe {
  return () => connect(pool);
}

function respondWithOk(response: ServerResponse): void {
  writePlain(response, 200, "ok");
}

async function respondWithReady(response: ServerResponse, probe: DatabaseProbe): Promise<void> {
  if (await connectSucceeded(probe)) {
    respondReady(response);
    return;
  }
  respondUnavailable(response);
}

async function connectSucceeded(probe: DatabaseProbe): Promise<boolean> {
  try {
    await probe();
    return true;
  } catch {
    return false;
  }
}

function respondReady(response: ServerResponse): void {
  writePlain(response, 200, "ready");
}

function respondUnavailable(response: ServerResponse): void {
  writePlain(response, 503, "unavailable");
}

function respondNotFound(response: ServerResponse): void {
  writePlain(response, 404, "not found");
}

function writePlain(response: ServerResponse, statusCode: number, body: string): void {
  response.writeHead(statusCode, { "content-type": "text/plain" });
  response.end(body);
}

function listenOnPort(server: Server, port: number): void {
  server.listen(port, () => {
    logInfo(`listening on ${port}`);
  });
}

function isProcessEntryPoint(): boolean {
  const entryScript = process.argv[1];
  if (entryScript === undefined) {
    return false;
  }
  return import.meta.url === pathToFileURL(entryScript).href;
}

export type WebProcessHandle = {
  stop: () => Promise<void>;
};

export function resolvePublicBaseUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const raw = (env.PUBLIC_BASE_URL || env.STRIVON_PUBLIC_URL || "").trim();
  if (raw.length === 0) {
    return undefined;
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new AppError("invalid_config", "invalid PUBLIC_BASE_URL");
  }
  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || parsed.username || parsed.password) {
    throw new AppError("invalid_config", "invalid PUBLIC_BASE_URL");
  }
  return parsed.origin;
}

async function runStartupMigrations(databaseUrl: string): Promise<void> {
  const pool = openDatabasePool(databaseUrl);
  try {
    await connectDatabase(pool);
    await runMigrations(pool);
    logInfo("database_migrations_applied");
  } finally {
    await pool.end();
  }
}

async function startSelectedRole(config: Config): Promise<void> {
  if (config.autoMigrate) {
    await runStartupMigrations(config.databaseUrl);
  }
  if (config.role === "web") {
    await startWebProcess(config);
    return;
  }
  if (config.role === "worker") {
    await startWorkerProcess(config);
    return;
  }
  await startAllProcess(config);
}

async function startAllProcess(config: Config): Promise<void> {
  const controller = new AbortController();
  const web = await startWebProcess(config, undefined, { manageSignals: false });
  let worker: Awaited<ReturnType<typeof startWorkerProcess>> | undefined;
  let stopping: Promise<void> | undefined;
  const stopAll = () => {
    if (stopping) return stopping;
    controller.abort();
    stopping = Promise.allSettled([web.stop(), worker ? worker.stop() : Promise.resolve()]).then(
      (results) => {
        const rejected = results.some((result) => result.status === "rejected");
        process.exit(rejected ? 1 : 0);
      },
    );
    return stopping;
  };
  const onSignal = () => {
    void stopAll();
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  try {
    worker = await startWorkerProcess(config, process.env, {
      manageSignals: false,
      signal: controller.signal,
    });
  } catch (error) {
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
    await web.stop().catch(() => {});
    throw error;
  }
}

export async function startWebProcess(
  config: Config,
  pool: Pool = openDatabasePool(config.databaseUrl),
  options: { manageSignals?: boolean } = {},
): Promise<WebProcessHandle> {
  let console: ConsoleServer;
  try {
    await connectDatabase(pool);
    await assertSchemaReady(pool);
    console = new ConsoleServer({
      pool,
      encryptionKey: resolveHostSecret(process.env, "ENCRYPTION_KEY", true)!,
      bootstrapToken: resolveHostSecret(process.env, "BOOTSTRAP_TOKEN", true)!,
      webhookSecret: config.webhookSecret ?? "",
      publicBaseUrl: resolvePublicBaseUrl(process.env),
      managedHttps: process.env.STRIVON_MANAGED_HTTPS === "true",
    });
  } catch (error) {
    await pool.end();
    throw error;
  }
  const server = startHttpServer(
    config.port,
    pool,
    async (database) => {
      await connectDatabase(database);
      await assertSchemaReady(database);
    },
    {
      webhookSecret: config.webhookSecret ?? "",
      console,
    },
  );
  const stop = () => stopHttpServer(pool, server);
  if (options.manageSignals !== false) {
    exitWebOn("SIGINT", stop);
    exitWebOn("SIGTERM", stop);
  }
  return { stop };
}

function stopHttpServer(pool: Pool, server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    const forceTimer = setTimeout(() => {
      server.closeAllConnections();
      reject(new Error("web shutdown timed out"));
    }, 15_000);
    forceTimer.unref();
    server.close(() => {
      clearTimeout(forceTimer);
      void pool.end().then(resolve, reject);
    });
    server.closeIdleConnections();
  });
}

function exitWebOn(signal: NodeJS.Signals, stop: () => Promise<void>): void {
  process.once(signal, () => {
    void stop().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  });
}

if (isProcessEntryPoint()) {
  void (async () => startSelectedRole(loadConfig()))().catch((error: unknown) => {
    logError(error instanceof AppError ? error.code : "startup_failed");
    process.exitCode = 1;
  });
}
