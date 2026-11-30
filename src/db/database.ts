import { Pool } from "pg";
import { logError } from "../log/log.ts";

const maxConnectAttempts = 8;
const connectRetryDelayMs = 200;

type AttemptQuery = () => Promise<unknown>;
type ConnectWait = () => Promise<void>;

export function openDatabasePool(databaseUrl: string): Pool {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 10,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    statement_timeout: 10_000,
    idle_in_transaction_session_timeout: 10_000,
  });
  // Idle socket errors are EventEmitter events, not rejected request promises.
  // Never serialize the pg error: it can retain connection/credential metadata.
  pool.on("error", () => logError("database_pool_connection_failed"));
  return pool;
}

export async function connectDatabase(
  pool: Pool,
  attemptQuery: AttemptQuery = () => pool.query("select 1"),
  wait: ConnectWait = waitBeforeRetry,
): Promise<void> {
  await retryConnect(attemptQuery, wait, 1);
}

async function retryConnect(
  attemptQuery: AttemptQuery,
  wait: ConnectWait,
  attempt: number,
): Promise<void> {
  try {
    await attemptQuery();
  } catch (error: unknown) {
    await retryTransientFailure(error, attemptQuery, wait, attempt);
  }
}

async function retryTransientFailure(
  error: unknown,
  attemptQuery: AttemptQuery,
  wait: ConnectWait,
  attempt: number,
): Promise<void> {
  if (stopRetrying(error, attempt)) {
    throw error;
  }
  await wait();
  await retryConnect(attemptQuery, wait, attempt + 1);
}

function stopRetrying(error: unknown, attempt: number): boolean {
  if (attempt >= maxConnectAttempts) {
    return true;
  }
  return !isTransientConnectError(error);
}

function isTransientConnectError(error: unknown): boolean {
  return isTransientCode(readErrorCode(error));
}

function isTransientCode(code: string | undefined): boolean {
  if (code === "ENOTFOUND") {
    return true;
  }
  if (code === "EAI_AGAIN") {
    return true;
  }
  if (code === "ECONNREFUSED") {
    return true;
  }
  if (code === "ETIMEDOUT") {
    return true;
  }
  return false;
}

function readErrorCode(error: unknown): string | undefined {
  if (!hasStringCode(error)) {
    return undefined;
  }
  return error.code;
}

function hasStringCode(error: unknown): error is { code: string } {
  if (!(error instanceof Object)) {
    return false;
  }
  if (!("code" in error)) {
    return false;
  }
  return typeof error.code === "string";
}

function waitBeforeRetry(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, connectRetryDelayMs);
  });
}
