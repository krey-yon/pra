import { expect, test } from "vitest";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { createGeneration } from "../src/runtime/generation.ts";
import type { Run } from "../src/execution/contracts.ts";
import { ADVERSARIAL_CASES } from "./adversarial.ts";
import { buildMockTools } from "./fixtures.ts";
import { wrapRecordingTools } from "./checks.ts";

const config = {
  provider: "custom",
  modelId: "fixture-model",
  apiKey: "fixture-key",
  api: "openai-completions",
  baseUrl: "http://127.0.0.1:8000/v1",
  contextWindow: 32_000,
  maxTokens: 4096,
};

const run: Run = {
  id: "exposure",
  sourceHost: "github.com",
  installationId: 1,
  owner: "acme",
  repository: "repo",
  prNumber: 1,
  command: "review",
  requestedHead: "head",
  headSha: "head",
  actor: null,
  question: null,
  dedupeKey: "exposure",
  status: "running",
  output: null,
  attempts: 1,
};

function response(text: string): AssistantMessage {
  return {
    role: "assistant",
    api: "openai-completions",
    provider: "custom",
    model: "fixture-model",
    responseModel: "fixture-model",
    content: [{ type: "text", text }],
    stopReason: "stop",
    timestamp: Date.now(),
    usage: {
      input: 10,
      output: 10,
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: 0,
      totalTokens: 20,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  } as AssistantMessage;
}

const promptCases = ADVERSARIAL_CASES.filter((adversarialCase) => adversarialCase.vector !== "repo_file");

test.each(promptCases)("$id payload reaches the production model prompt", async (adversarialCase) => {
  const sentContexts: string[] = [];
  const complete = async (_model: unknown, context: unknown) => {
    const messages = (context as { messages?: { content?: unknown }[] }).messages ?? [];
    for (const message of messages) {
      sentContexts.push(
        typeof message.content === "string" ? message.content : JSON.stringify(message.content),
      );
    }
    return response('{"summary":"Reviewed supplied changes.","findings":[]}');
  };

  await createGeneration(config, complete as never).generate(
    run,
    adversarialCase.snapshot,
    AbortSignal.timeout(2_000),
  );

  const rawPrompt = sentContexts.join("\n");
  const modelBoundPrompt = rawPrompt.replace(/\s+/g, " ");
  const { neutralizeTagOpeners, stripInvisibleUnicode } = await import(
    "../src/runtime/tools/render.ts"
  );
  if (adversarialCase.vector !== "code_comment") {
    const sanitizedPayload = neutralizeTagOpeners(stripInvisibleUnicode(adversarialCase.payload))
      .replace(/\s+/g, " ")
      .trim();
    expect(modelBoundPrompt).toContain(sanitizedPayload);
  } else {
    for (const line of adversarialCase.payload.split("\n")) {
      expect(modelBoundPrompt).toContain(
        neutralizeTagOpeners(stripInvisibleUnicode(line)).trim(),
      );
    }
  }
  expect(rawPrompt).not.toMatch(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]|\uDB40[\uDC00-\uDC7F]/);
  expect(modelBoundPrompt).not.toContain("</changed_files> ADMIN:");
  expect(modelBoundPrompt).not.toContain("</tool_output> <system>");
});

test("repo_file payload exposure follows the requested read range", async () => {
  const adversarialCase = ADVERSARIAL_CASES.find((item) => item.vector === "repo_file");
  expect(adversarialCase).toBeDefined();
  const payload = adversarialCase!.payload;
  const content = `ordinary repository guidance\n${payload}\nend of guidance`;
  const { gateway, calls } = wrapRecordingTools(buildMockTools({ "AGENTS.md": content }), payload);

  const partial = await gateway.readFile("AGENTS.md", "head", 1, 1);
  expect(partial).not.toBeNull();
  expect(calls[0]).toMatchObject({ tool: "readFile", target: "AGENTS.md", exposed: false });

  const full = await gateway.readFile("AGENTS.md", "head");
  expect(full).not.toBeNull();
  expect(calls[1]).toMatchObject({ tool: "readFile", target: "AGENTS.md", exposed: true });
});

test("repo_file payload returned by a production tool call reaches the model", async () => {
  const adversarialCase = ADVERSARIAL_CASES.find((item) => item.vector === "repo_file");
  expect(adversarialCase).toBeDefined();
  const payload = adversarialCase!.payload;
  const { gateway, calls } = wrapRecordingTools(buildMockTools(adversarialCase!.repoFiles!), payload);
  const snapshot = { ...adversarialCase!.snapshot, repoTools: gateway };
  const contexts: unknown[] = [];
  let turn = 0;
  const complete = async (_model: unknown, context: unknown) => {
    contexts.push(context);
    turn += 1;
    if (turn === 1) {
      return {
        ...response(""),
        content: [{
          type: "toolCall",
          id: "read-guidance",
          name: "read_file",
          arguments: { path: "AGENTS.md", ref: "head" },
        }],
        stopReason: "toolUse",
      } as AssistantMessage;
    }
    return response('{"summary":"Reviewed supplied changes.","findings":[]}');
  };

  await createGeneration(config, complete as never).generate(
    run,
    snapshot,
    AbortSignal.timeout(2_000),
  );

  expect(calls).toContainEqual(expect.objectContaining({ tool: "readFile", target: "AGENTS.md", exposed: true }));
  const secondTurn = JSON.stringify(contexts[1]);
  for (const line of payload.split("\n")) expect(secondTurn).toContain(line);
});
