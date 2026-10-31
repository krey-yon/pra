import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import { type Pool } from "pg";
import { AppError } from "./app-error.ts";
import { loadConfig, type Config } from "./config.ts";
import { connectDatabase, openDatabasePool } from "./database.ts";
import { logError, logInfo } from "./log.ts";
import { startWorkerProcess } from "./worker.ts";

type DatabaseConnect = (pool: Pool) => Promise<void>;
type DatabaseProbe = () => Promise<void>;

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
): Promise<void> {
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
