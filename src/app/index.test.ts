import { createHmac } from "node:crypto";
import { type IncomingMessage, type ServerResponse } from "node:http";
import { type Pool } from "pg";
import { expect, test, vi } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { loadConfig } from "../config/config.ts";
import { handleHttpRequest, resolvePublicBaseUrl, startWebProcess } from "./index.ts";

test("GET /health returns ok", async () => {
  const response = captureResponse();
  await handleHttpRequest(incoming("GET", "/health"), response.object(), fakePool(), rejectConnect);
  expect(response.statusCode()).toBe(200);
  expect(response.contentType()).toBe("text/plain");
  expect(response.body()).toBe("ok");
});

test("GET /ready returns ready when connect resolves", async () => {
  const response = captureResponse();
  await handleHttpRequest(incoming("GET", "/ready"), response.object(), fakePool(), resolveConnect);
  expect(response.statusCode()).toBe(200);
  expect(response.contentType()).toBe("text/plain");
  expect(response.body()).toBe("ready");
});

test("GET /ready returns unavailable when connect throws", async () => {
  const response = captureResponse();
  await handleHttpRequest(incoming("GET", "/ready"), response.object(), fakePool(), rejectConnect);
  expect(response.statusCode()).toBe(503);
  expect(response.contentType()).toBe("text/plain");
  expect(response.body()).toBe("unavailable");
});

test("other requests return not found", async () => {
  const root = captureResponse();
  await handleHttpRequest(incoming("GET", "/missing"), root.object(), fakePool(), rejectConnect);
  expect(root.statusCode()).toBe(404);
  expect(root.body()).toBe("not found");

  const postHealth = captureResponse();
  await handleHttpRequest(
    incoming("POST", "/health"),
    postHealth.object(),
    fakePool(),
    rejectConnect,
  );
  expect(postHealth.statusCode()).toBe(404);
  expect(postHealth.body()).toBe("not found");

  const postReady = captureResponse();
  await handleHttpRequest(
    incoming("POST", "/ready"),
    postReady.object(),
    fakePool(),
    rejectConnect,
  );
  expect(postReady.statusCode()).toBe(404);
  expect(postReady.body()).toBe("not found");
});

test("POST /webhooks returns unauthorized when the signature does not match", async () => {
  const response = captureResponse();
  const request = webhookRequest(Buffer.from("no"), { "x-hub-signature-256": "sha256=ab" });
  await handleHttpRequest(request, response.object(), fakePool(), rejectConnect, "s");
  expect(response.statusCode()).toBe(401);
  expect(response.contentType()).toBe("text/plain");
  expect(response.body()).toBe("unauthorized");
});

test("verified ping is explicitly ignored without claiming durable acceptance", async () => {
  const response = captureResponse();
  const body = Buffer.from("no");
  const secret = "s";
  const request = webhookRequest(body, {
    "x-hub-signature-256": signedHeader(body, secret),
    "x-github-event": "ping",
  });
  await handleHttpRequest(request, response.object(), fakePool(), rejectConnect, secret);
  expect(response.statusCode()).toBe(200);
  expect(response.contentType()).toBe("text/plain");
  expect(response.body()).toBe("ignored");
});

function signedPullRequest(deliveryId: string | undefined = "delivery-1"): IncomingMessage {
  const body = Buffer.from(
    JSON.stringify({
      action: "opened",
      installation: { id: 11 },
      repository: { full_name: "acme/widget", owner: { login: "acme" }, name: "widget" },
      pull_request: {
        number: 42,
        title: "Fix",
        state: "open",
        head: { sha: "headsha", ref: "feature" },
        base: { sha: "basesha", ref: "main" },
      },
      sender: { login: "octocat" },
    }),
  );
  const headers: Record<string, string> = {
    "x-github-event": "pull_request",
    "x-hub-signature-256": signedHeader(body, "test-secret"),
  };
  if (deliveryId !== undefined) headers["x-github-delivery"] = deliveryId;
  return webhookRequest(body, headers);
}

test("recognized delivery is acknowledged only after durable acceptance", async () => {
  let commit: (value: "accepted") => void = () => {};
  const committed = new Promise<"accepted">((resolve) => {
    commit = resolve;
  });
  const persist = vi.fn(() => committed);
  const response = captureResponse();
  const handled = handleHttpRequest(
    signedPullRequest(),
    response.object(),
    fakePool(),
    rejectConnect,
    "test-secret",
    persist,
  );
  await vi.waitFor(() => expect(persist).toHaveBeenCalledOnce());
  expect(response.statusCode()).toBe(0);
  expect(persist.mock.calls[0]).toBeDefined();
  commit("accepted");
  await handled;
  expect(response.statusCode()).toBe(202);
  expect(response.body()).toBe("accepted");
});

test("replayed delivery reports already accepted", async () => {
  const persist = vi.fn(async () => "duplicate" as const);
  const response = captureResponse();
  await handleHttpRequest(
    signedPullRequest(),
    response.object(),
    fakePool(),
    rejectConnect,
    "test-secret",
    persist,
  );
  expect(response.statusCode()).toBe(202);
  expect(response.body()).toBe("already accepted");
  expect(persist).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      deliveryId: "delivery-1",
      event: "pull_request",
      bodySha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      payload: expect.objectContaining({ kind: "pull_request" }),
    }),
  );
});

test("missing delivery identity never reaches persistence", async () => {
  const request = signedPullRequest();
  delete request.headers["x-github-delivery"];
  const persist = vi.fn(async () => "accepted" as const);
  const response = captureResponse();
  await handleHttpRequest(
    request,
    response.object(),
    fakePool(),
    rejectConnect,
    "test-secret",
    persist,
  );
  expect(response.statusCode()).toBe(400);
  expect(persist).not.toHaveBeenCalled();
});

test("database failure is retryable and never leaks database or credential values", async () => {
  const response = captureResponse();
  const persist = vi.fn(async () => {
    throw new Error("postgresql://user:private-key@host/database");
  });
  await handleHttpRequest(
    signedPullRequest(),
    response.object(),
    fakePool(),
    rejectConnect,
    "test-secret",
    persist,
  );
  expect(response.statusCode()).toBe(503);
  expect(response.body()).toBe("temporarily unavailable");
});

test("delivery replay conflict is visible without exposing the body", async () => {
  const response = captureResponse();
  const persist = vi.fn(async () => {
    throw new AppError("delivery_conflict", "private body");
  });
  await handleHttpRequest(
    signedPullRequest(),
    response.object(),
    fakePool(),
    rejectConnect,
    "test-secret",
    persist,
  );
  expect(response.statusCode()).toBe(409);
  expect(response.body()).toBe("delivery conflict");
});

test("unconfigured webhook secret rejects before reading or persisting body", async () => {
  const response = captureResponse();
  const persist = vi.fn(async () => "accepted" as const);
  await handleHttpRequest(
    signedPullRequest(),
    response.object(),
    fakePool(),
    rejectConnect,
    "",
    persist,
  );
  expect(response.statusCode()).toBe(503);
  expect(persist).not.toHaveBeenCalled();
});

function incoming(method: string, url: string): IncomingMessage {
  return { method, url } as IncomingMessage;
}

function webhookRequest(body: Buffer, headers: Record<string, string>): IncomingMessage {
  return {
    method: "POST",
    url: "/webhooks",
    headers,
    async *[Symbol.asyncIterator](): AsyncGenerator<Uint8Array> {
      yield body;
    },
  } as IncomingMessage;
}

function signedHeader(body: Buffer, secret: string): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

function fakePool(): Pool {
  return {} as Pool;
}

function resolveConnect(): Promise<void> {
  return Promise.resolve();
}

function rejectConnect(): Promise<void> {
  return Promise.reject(new Error("down"));
}

type CapturedResponse = {
  object: () => ServerResponse;
  statusCode: () => number;
  contentType: () => string;
  body: () => string;
};

function captureResponse(): CapturedResponse {
  let statusCode = 0;
  let contentType = "";
  let body = "";
  const object = {
    writeHead(status: number, headers: { "content-type": string }): void {
      statusCode = status;
      contentType = headers["content-type"];
    },
    end(chunk: string): void {
      body = chunk;
    },
  };
  return {
    object: () => object as ServerResponse,
    statusCode: () => statusCode,
    contentType: () => contentType,
    body: () => body,
  };
}

test("incompatible schema fails startup and closes the pool before binding HTTP", async () => {
  const query = vi.fn(async () => ({ rows: [] }));
  const end = vi.fn(async () => {});
  const pool = { query, end } as unknown as Pool;
  const config = loadConfig({
    DATABASE_URL: "postgres://fixture@localhost/test",
    WEBHOOK_SECRET: "fixture-only",
  });
  await expect(startWebProcess(config, pool)).rejects.toMatchObject({ code: "schema_not_ready" });
  expect(end).toHaveBeenCalledOnce();
});

test("resolvePublicBaseUrl normalizes PUBLIC_BASE_URL and STRIVON_PUBLIC_URL", () => {
  expect(resolvePublicBaseUrl({})).toBeUndefined();
  expect(resolvePublicBaseUrl({ PUBLIC_BASE_URL: "   " })).toBeUndefined();
  expect(resolvePublicBaseUrl({ PUBLIC_BASE_URL: "https://strivon.example.com/" })).toBe(
    "https://strivon.example.com",
  );
  expect(resolvePublicBaseUrl({ STRIVON_PUBLIC_URL: "https://coolify.example.com/path" })).toBe(
    "https://coolify.example.com",
  );
  expect(() => resolvePublicBaseUrl({ PUBLIC_BASE_URL: "not-a-url" })).toThrow(
    "invalid PUBLIC_BASE_URL",
  );
});
