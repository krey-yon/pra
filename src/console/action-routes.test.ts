import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import { expect, test, vi } from "vitest";
import { signTriggerToken } from "../runtime/triggers/token.ts";
import { handlePublicActionRoute } from "./action-routes.ts";

function fakeReq(method: string, url: string, body = ""): IncomingMessage {
  const stream = Readable.from(body ? [Buffer.from(body)] : []);
  return Object.assign(stream, { method, url, headers: {} }) as unknown as IncomingMessage;
}

function fakeRes() {
  let statusCode = 0;
  let headers: Record<string, string> = {};
  let body = "";
  const object = {
    writeHead(code: number, h: Record<string, string>) {
      statusCode = code;
      headers = h;
      return object;
    },
    end(chunk?: string | Buffer) {
      if (chunk) body += String(chunk);
    },
  } as unknown as ServerResponse;
  return { object, status: () => statusCode, headers: () => headers, body: () => body };
}

test("action-routes serves SVG badges and verdict cards with safe headers", async () => {
  const resBadge = fakeRes();
  const handled = await handlePublicActionRoute({
    req: fakeReq("GET", "/assets/badges/fix-claude.svg?theme=dark"),
    res: resBadge.object,
    triggerSecret: "sec",
    enqueueTrigger: vi.fn(),
  });
  expect(handled).toBe(true);
  expect(resBadge.status()).toBe(200);
  expect(resBadge.headers()["content-type"]).toContain("image/svg+xml");
  expect(resBadge.body()).toContain("Fix in Claude");

  const resCard = fakeRes();
  await handlePublicActionRoute({
    req: fakeReq("GET", "/visuals/verdict.svg?score=90&grade=A-&verdict=Ready&theme=light"),
    res: resCard.object,
    triggerSecret: "sec",
    enqueueTrigger: vi.fn(),
  });
  expect(resCard.status()).toBe(200);
  expect(resCard.body()).toContain("90/100");
});

test("action-routes requires GET confirm proof before POST enqueues trigger", async () => {
  const secret = "secret-key";
  const token = signTriggerToken(
    {
      installationId: 7,
      owner: "acme",
      repository: "widget",
      prNumber: 12,
      headSha: "abcdef1",
      action: "diagram",
    },
    secret,
  );
  const enqueue = vi.fn(async () => "accepted" as const);

  const getRes = fakeRes();
  await handlePublicActionRoute({
    req: fakeReq("GET", `/actions/trigger?token=${encodeURIComponent(token)}`),
    res: getRes.object,
    triggerSecret: secret,
    enqueueTrigger: enqueue,
  });
  expect(getRes.status()).toBe(200);
  expect(enqueue).not.toHaveBeenCalled();

  const proofMatch = /name="proof"\s+value="([^"]+)"/.exec(getRes.body());
  expect(proofMatch?.[1]).toBeTruthy();

  const postBody = new URLSearchParams({ token, proof: proofMatch![1]! }).toString();
  const postRes = fakeRes();
  await handlePublicActionRoute({
    req: fakeReq("POST", "/actions/trigger", postBody),
    res: postRes.object,
    triggerSecret: secret,
    enqueueTrigger: enqueue,
  });
  expect(postRes.status()).toBe(202);
  expect(enqueue).toHaveBeenCalledTimes(1);
});
