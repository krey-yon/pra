import { Readable } from "node:stream";
import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Pool } from "pg";
import { expect, test, vi } from "vitest";
import { REMEMBER_SESSION_TTL_SECONDS, SESSION_TTL_SECONDS } from "./auth.ts";
import { ConsoleServer } from "./server.ts";
import type { ConnectionServices } from "./types.ts";

function makeReq(
  method: string,
  url: string,
  headers: Record<string, string> = {},
  body?: unknown,
): IncomingMessage {
  const raw = body !== undefined ? JSON.stringify(body) : "";
  const stream = Readable.from(raw ? [Buffer.from(raw)] : []);
  return Object.assign(stream, {
    method,
    url,
    headers,
    socket: { remoteAddress: "127.0.0.1" },
  }) as unknown as IncomingMessage;
}

function makeRes() {
  let statusCode = 0;
  const headers: Record<string, string | string[]> = {};
  let body = "";
  const object = {
    getHeader(name: string) {
      return headers[name.toLowerCase()];
    },
    setHeader(name: string, value: string | string[]) {
      headers[name.toLowerCase()] = value;
    },
    writeHead(code: number, h: Record<string, string | string[]>) {
      statusCode = code;
      for (const [k, v] of Object.entries(h)) {
        headers[k.toLowerCase()] = v;
      }
      return object;
    },
    end(chunk?: string | Buffer) {
      if (chunk) body += String(chunk);
    },
  } as unknown as ServerResponse;
  return { object, status: () => statusCode, headers: () => headers, body: () => body };
}

const dummyServices: ConnectionServices = {
  github: vi.fn(),
  testModel: vi.fn(),
  models: () => [],
  tree: vi.fn(),
};

test("ConsoleServer refreshes persistent sessions and sets Coolify-compatible HTTPS cookies", async () => {
  const token = randomBytes(32).toString("hex");
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("FROM strivon.instance_network")) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes("JOIN strivon.console_user")) {
      return {
        rows: [{ id: "u1", org_id: "o1", email: "owner@example.com" }],
        rowCount: 1,
      };
    }
    if (sql.includes("UPDATE strivon.console_session")) {
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes("FROM strivon.console_user LIMIT 1")) {
      return { rows: [{ "?column?": 1 }], rowCount: 1 };
    }
    if (sql.includes("FROM strivon.app_configuration")) {
      return {
        rows: [
          {
            org_id: "o1",
            version: 1,
            github_ciphertext: null,
            model_ciphertext: null,
            github_tested_at: null,
            model_tested_at: null,
            completed_at: null,
          },
        ],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  });

  const server = new ConsoleServer(
    {
      pool: { query } as unknown as Pool,
      encryptionKey: randomBytes(32).toString("hex"),
      bootstrapToken: randomBytes(32).toString("hex"),
      webhookSecret: "whsec",
      publicBaseUrl: "https://strivon.coolify.example.com",
    },
    dummyServices,
  );

  const res = makeRes();
  await server.handle(
    makeReq("GET", "/api/session", {
      host: "strivon.coolify.example.com",
      cookie: `strivon_session=${token}`,
    }),
    res.object,
  );

  expect(res.status()).toBe(200);
  expect(JSON.parse(res.body()).authenticated).toBe(true);
  const setCookie = String(res.headers()["set-cookie"] ?? "");
  expect(setCookie).toContain(`strivon_session=${token}`);
  expect(setCookie).toContain(`Max-Age=${REMEMBER_SESSION_TTL_SECONDS}`);
  expect(setCookie).toContain("HttpOnly");
  expect(setCookie).toContain("SameSite=Lax");
  expect(setCookie).toContain("Secure");
});

test("ConsoleServer rejects non-boolean remember payloads on login", async () => {
  const query = vi.fn(async () => ({ rows: [], rowCount: 0 }));
  const server = new ConsoleServer(
    {
      pool: { query } as unknown as Pool,
      encryptionKey: randomBytes(32).toString("hex"),
      bootstrapToken: randomBytes(32).toString("hex"),
      webhookSecret: "whsec",
    },
    dummyServices,
  );

  const res = makeRes();
  await server.handle(
    makeReq(
      "POST",
      "/api/login",
      {
        host: "127.0.0.1:7224",
        origin: "http://127.0.0.1:7224",
        "content-type": "application/json",
      },
      { email: "owner@example.com", password: "fixture-password-123", remember: "yes" },
    ),
    res.object,
  );

  expect(res.status()).toBe(400);
  expect(SESSION_TTL_SECONDS).toBe(12 * 3600);
});
