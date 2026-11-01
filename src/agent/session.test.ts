import type { Model } from "@earendil-works/pi-ai";
import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { openPiSession } from "./session.ts";

test("opens one session without calling the stream", () => {
  let calls = 0;
  const agent = openPiSession("session-1", localModel(), () => {
    calls += 1;
    throw new Error("stream");
  });
  expect(agent.sessionId).toBe("session-1");
  expect(agent.state.model.id).toBe("local-chat");
  expect(calls).toBe(0);
});

test("rejects an empty session id", () => {
  expect(() => {
    openPiSession("", localModel(), () => {
      throw new Error("stream");
    });
  }).toThrow(AppError);
});

function localModel(): Model<string> {
  return {
    id: "local-chat",
    name: "Local chat",
    api: "openai-completions",
    provider: "local",
    baseUrl: "http://127.0.0.1:11434/v1",
    reasoning: false,
    input: ["text"],
    contextWindow: 8192,
    maxTokens: 2048,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
}
