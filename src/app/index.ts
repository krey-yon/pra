import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import { type Pool } from "pg";
import { AppError } from "../errors/app-error.ts";
import { loadConfig, type Config } from "../config/config.ts";
import { connectDatabase, openDatabasePool } from "../db/database.ts";
import { dispatchWebhook, type WebhookDispatch } from "../github/webhook/dispatch-webhook.ts";
import { logError, logInfo } from "../log/log.ts";
import { keepRawBody, readRawBody } from "../github/webhook/raw-body.ts";
import { startWorkerProcess } from "./worker.ts";

type DatabaseConnect = (pool: Pool) => Promise<void>;
type DatabaseProbe = () => Promise<void>;
type WebhookRequest = {
  event: string | undefined;
  signatureHeader: string | undefined;
  rawBody: Buffer;
  secret: string;
};

export function createHttpServer(pool: Pool, connect: DatabaseConnect): Server {
  return createServer((request, response) => {
    void handleHttpRequest(request, response, pool, connect);
  });
}

export async function handleHttpRequest(
  request: IncomingMessage,
  response: ServerResponse,
  pool: Pool,
  connect: DatabaseConnect,
  webhookSecret: string = process.env.WEBHOOK_SECRET ?? "",
): Promise<void> {
  if (isWebhookPath(request.method, request.url)) {
    await respondToWebhook(request, response, webhookSecret);
    return;
  }
  await respondForPath(response, request.method, request.url, probeDatabase(pool, connect));
}

export function startHttpServer(port: number, pool: Pool, connect: DatabaseConnect): Server {
  const server = createHttpServer(pool, connect);
  listenOnPort(server, port);
  return server;
}

async function respondForPath(
  response: ServerResponse,
  method: string | undefined,
  url: string | undefined,
  probe: DatabaseProbe,
): Promise<void> {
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
): Promise<void> {
  try {
    await acceptWebhook(request, response, secret);
  } catch (error: unknown) {
    writeWebhookError(response, error);
  }
}

async function acceptWebhook(
  request: IncomingMessage,
  response: ServerResponse,
  secret: string,
): Promise<void> {
  const body = await readRawBody(request);
  keepRawBody(request, body);
  writeWebhookStatus(response, dispatchWebhook(webhookInput(request, body, secret)));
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

function writeWebhookStatus(response: ServerResponse, result: WebhookDispatch): void {
  if (result.kind === "unmatched") {
    writePlain(response, 401, "unauthorized");
    return;
  }
  writePlain(response, 202, "accepted");
}

function writeWebhookError(response: ServerResponse, error: unknown): void {
  if (isAppError(error, "payload_too_large")) {
    writePlain(response, 413, "payload too large");
    return;
  }
  if (isAppError(error, "invalid_payload")) {
    writePlain(response, 400, "invalid payload");
    return;
  }
  throw error;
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

function startSelectedRole(config: Config): void {
  if (isUnknownRole(process.env.ROLE)) {
    exitUnknownRole();
    return;
  }
  startKnownRole(config);
}

function startKnownRole(config: Config): void {
  if (config.role === "web") {
    startWebProcess(config);
    return;
  }
  startWorkerProcess(config.databaseUrl);
}

function startWebProcess(config: Config): void {
  const pool = openDatabasePool(config.databaseUrl);
  startHttpServer(config.port, pool, connectDatabase);
  exitWebOn("SIGINT", pool);
  exitWebOn("SIGTERM", pool);
}

function exitWebOn(signal: NodeJS.Signals, pool: Pool): void {
  process.once(signal, () => {
    void closePoolThenExit(pool);
  });
}

async function closePoolThenExit(pool: Pool): Promise<void> {
  await pool.end();
  process.exit(0);
}

function isUnknownRole(role: string | undefined): boolean {
  if (role === undefined || role === "web" || role === "worker") {
    return false;
  }
  return true;
}

function exitUnknownRole(): void {
  const error = new AppError("unknown_role", "unknown role");
  logError(error.message);
  process.exit(1);
}

if (isProcessEntryPoint()) {
  startSelectedRole(loadConfig());
}
