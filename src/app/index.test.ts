import { createHmac } from "node:crypto";
import { type IncomingMessage, type ServerResponse } from "node:http";
import { type Pool } from "pg";
import { expect, test } from "vitest";
import { handleHttpRequest } from "./index.ts";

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
  await handleHttpRequest(incoming("GET", "/"), root.object(), fakePool(), rejectConnect);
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

test("POST /webhooks returns accepted when the signature matches", async () => {
  const response = captureResponse();
  const body = Buffer.from("no");
  const secret = "s";
  const request = webhookRequest(body, {
    "x-hub-signature-256": signedHeader(body, secret),
    "x-github-event": "ping",
  });
  await handleHttpRequest(request, response.object(), fakePool(), rejectConnect, secret);
  expect(response.statusCode()).toBe(202);
  expect(response.contentType()).toBe("text/plain");
  expect(response.body()).toBe("accepted");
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
