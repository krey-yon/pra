import { createServer, type Server, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";

const defaultListenPort = 7224;
const workerHoldMs = 2 ** 30;

export function createHttpServer(): Server {
  return createServer((_request, response) => {
    respondWithOk(response);
  });
}

export function startHttpServer(): Server {
  const server = createHttpServer();
  listenOnPort(server, readListenPort());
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

function readListenPort(): number {
  const portText = process.env.PORT;
  if (portText === undefined) {
    return defaultListenPort;
  }
  return parseListenPort(portText);
}

function parseListenPort(portText: string): number {
  if (isPositiveIntegerText(portText)) {
    return Number(portText);
  }
  return defaultListenPort;
}

function isPositiveIntegerText(portText: string): boolean {
  return /^[1-9]\d*$/.test(portText) && Number.isSafeInteger(Number(portText));
}

function isProcessEntryPoint(): boolean {
  const entryScript = process.argv[1];
  if (entryScript === undefined) {
    return false;
  }
  return import.meta.url === pathToFileURL(entryScript).href;
}

function startSelectedRole(): void {
  const role = readRole();
  if (role === "web") {
    startHttpServer();
    return;
  }
  if (role === "worker") {
    startWorker();
    return;
  }
  exitUnknownRole();
}

function readRole(): string {
  const role = process.env.ROLE;
  if (role === undefined) {
    return "web";
  }
  return role;
}

function startWorker(): void {
  process.stdout.write("worker ready\n");
  stayAliveUntilStop();
}

function stayAliveUntilStop(): void {
  const hold = setInterval(keepWorkerScheduled, workerHoldMs);
  exitWorkerOn("SIGINT", hold);
  exitWorkerOn("SIGTERM", hold);
}

function keepWorkerScheduled(): void {
  return;
}

function exitWorkerOn(signal: NodeJS.Signals, hold: ReturnType<typeof setInterval>): void {
  process.once(signal, () => {
    clearInterval(hold);
    process.exit(0);
  });
}

function exitUnknownRole(): void {
  process.stderr.write("unknown role\n");
  process.exit(1);
}

if (isProcessEntryPoint()) {
  startSelectedRole();
}
