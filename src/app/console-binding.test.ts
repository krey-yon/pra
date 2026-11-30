import { createHmac } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Pool } from "pg";
import { expect, test } from "vitest";
import { handleHttpRequest } from "./index.ts";
import type { ConsoleServer } from "../console/server.ts";
import { consolePage } from "../console/view.ts";
function response() {
  let status = 0,
    body = "";
  const res = {
    writeHead(code: number) {
      status = code;
    },
    end(text: string) {
      body = text;
    },
  } as unknown as ServerResponse;
  return { res, status: () => status, body: () => body };
}
test("main entry delegates the first-run UI instead of serving a status placeholder", async () => {
  const captured = response();
  const console = {
    handle: async (_req: IncomingMessage, res: ServerResponse) => {
      res.writeHead(200);
      res.end(consolePage());
      return true;
    },
  } as unknown as ConsoleServer;
  await handleHttpRequest(
    { method: "GET", url: "/" } as IncomingMessage,
    captured.res,
    {} as Pool,
    async () => {},
    "fixture",
    undefined,
    console,
  );
  expect(captured.status()).toBe(200);
  expect(captured.body()).toContain("/assets/console.js");
  expect(captured.body()).not.toContain(
    "Browser account creation, the setup wizard, and the dashboard are still being built",
  );
});
test("webhook verification uses the saved browser configuration secret", async () => {
  const captured = response(),
    body = Buffer.from("ping");
  const secret = "saved-secret-fixture";
  const request = {
    method: "POST",
    url: "/webhooks",
    headers: {
      "x-github-event": "ping",
      "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
    },
    async *[Symbol.asyncIterator]() {
      yield body;
    },
  } as unknown as IncomingMessage;
  const console = { webhookSecret: async () => secret } as unknown as ConsoleServer;
  await handleHttpRequest(
    request,
    captured.res,
    {} as Pool,
    async () => {},
    "old-host-secret",
    undefined,
    console,
  );
  expect(captured.status()).toBe(200);
  expect(captured.body()).toBe("ignored");
});
test("missing console configuration fails closed rather than showing a pretend setup", async () => {
  const captured = response();
  await handleHttpRequest(
    { method: "GET", url: "/" } as IncomingMessage,
    captured.res,
    {} as Pool,
    async () => {},
  );
  expect(captured.status()).toBe(503);
});
