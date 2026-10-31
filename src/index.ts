import { createServer, type Server, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import { type Pool } from "pg";
import { loadConfig, type Config } from "./config.ts";
import { openDatabasePool } from "./database.ts";
import { startWorkerProcess } from "./worker.ts";

export function createHttpServer(): Server {
  return createServer((_request, response) => {
    respondWithOk(response);
  });
}

export function startHttpServer(port: number): Server {
  const server = createHttpServer();
  listenOnPort(server, port);
  return server;
}

function respondWithOk(response: ServerResponse): void {
  response.writeHead(200, { "content-type": "text/plain" });
  response.end("ok");
}

function listenOnPort(server: Server, port: number): void {
  server.listen(port, () => {
    process.stdout.write(`listening on ${port}\n`);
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
  startHttpServer(config.port);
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
  process.stderr.write("unknown role\n");
  process.exit(1);
}

if (isProcessEntryPoint()) {
  startSelectedRole(loadConfig());
}
