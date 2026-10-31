import { type IncomingMessage, type ServerResponse } from "node:http";
import { expect, test } from "vitest";
import { handleHttpRequest } from "./index.ts";

test("GET /health returns ok", () => {
  const response = captureResponse();
  handleHttpRequest(incoming("GET", "/health"), response.object());
  expect(response.statusCode()).toBe(200);
  expect(response.contentType()).toBe("text/plain");
  expect(response.body()).toBe("ok");
});

test("other requests return not found", () => {
  const root = captureResponse();
  handleHttpRequest(incoming("GET", "/"), root.object());
  expect(root.statusCode()).toBe(404);
  expect(root.body()).toBe("not found");

  const postHealth = captureResponse();
  handleHttpRequest(incoming("POST", "/health"), postHealth.object());
  expect(postHealth.statusCode()).toBe(404);
  expect(postHealth.body()).toBe("not found");
});

function incoming(method: string, url: string): IncomingMessage {
  return { method, url } as IncomingMessage;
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
