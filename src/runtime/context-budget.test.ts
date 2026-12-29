import type { Message } from "@earendil-works/pi-ai";
import { expect, test } from "vitest";
import { enforceContextBudget, measureContextBytes } from "./context-budget.ts";

const OPEN = '<tool_output trust="untrusted">';

function envelopeFor(lines: string[]): string {
  return `${OPEN}\n${JSON.stringify({ tool: "read_file", payload: { lines } })}\n</tool_output>`;
}

function user(text: string): Message {
  return { role: "user", content: text, timestamp: 1 };
}

function assistantCalls(ids: string[]): Message {
  return {
    role: "assistant",
    api: "openai-completions",
    provider: "custom",
    model: "fixture",
    content: ids.map((id) => ({ type: "toolCall" as const, id, name: "read_file", arguments: {} })),
    stopReason: "toolUse",
    timestamp: 2,
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  } as Message;
}

function toolResult(id: string, text: string): Message {
  return {
    role: "toolResult",
    toolCallId: id,
    toolName: "read_file",
    content: [{ type: "text", text }],
    isError: false,
    timestamp: 3,
  };
}

test("contexts already within the ceiling are unchanged", () => {
  const messages = [user("task")];
  const result = enforceContextBudget({ systemPrompt: "sys", messages, maxInputBytes: 10_000 });
  expect(result).toEqual({ messages, summarized: 0, dropped: 0 });
});

test("a huge recent tool result is summarized rather than kept whole", () => {
  const huge = envelopeFor(Array.from({ length: 500 }, (_, i) => `${i} ${"x".repeat(80)}`));
  const messages = [user("task"), assistantCalls(["a"]), toolResult("a", huge), user("answer now")];
  const before = measureContextBytes({ systemPrompt: "sys", messages });
  const max = Math.floor(before / 3);
  const result = enforceContextBudget({ systemPrompt: "sys", messages, maxInputBytes: max });
  expect(measureContextBytes({ systemPrompt: "sys", messages: result.messages })).toBeLessThanOrEqual(
    max,
  );
  expect(result.summarized).toBeGreaterThan(0);
  const summarized = result.messages[2] as { content: Array<{ text: string }> };
  expect(summarized.content[0]!.text).toContain('"compacted":true');
});

test("many small messages drop whole oldest groups and never orphan a tool result", () => {
  const messages: Message[] = [user("task")];
  for (let index = 0; index < 200; index++) {
    messages.push(assistantCalls([`id-${index}`]));
    messages.push(toolResult(`id-${index}`, envelopeFor([`line ${index}`])));
    messages.push(user(`note ${index} ${"y".repeat(200)}`));
  }
  messages.push(user("answer now"));
  const max = measureContextBytes({ systemPrompt: "sys", messages }) / 4;
  const result = enforceContextBudget({ systemPrompt: "sys", messages, maxInputBytes: max });

  expect(measureContextBytes({ systemPrompt: "sys", messages: result.messages })).toBeLessThanOrEqual(
    max,
  );
  expect(result.dropped).toBeGreaterThan(0);
  expect(result.messages[0]).toEqual(messages[0]);
  expect(result.messages[result.messages.length - 1]).toEqual(messages[messages.length - 1]);
  const pending = new Set<string>();
  for (const message of result.messages) {
    if (message.role === "assistant") {
      for (const content of message.content) {
        if (content.type === "toolCall") pending.add(content.id);
      }
    } else if (message.role === "toolResult") {
      expect(pending.delete(message.toolCallId)).toBe(true);
    }
  }
  expect([...pending]).toEqual([]);
});

test("an oversized mandatory input raises model_context_limit", () => {
  const messages = [user("z".repeat(20_000))];
  expect(() =>
    enforceContextBudget({ systemPrompt: "sys", messages, maxInputBytes: 1_000 }),
  ).toThrowError(expect.objectContaining({ code: "model_context_limit" }));
});

test("tool schema overhead counts toward the ceiling", () => {
  const messages = [user("task")];
  const tools = [{ name: "read_file", parameters: { type: "object" } }];
  const withTools = measureContextBytes({ systemPrompt: "sys", messages, tools });
  const withoutTools = measureContextBytes({ systemPrompt: "sys", messages });
  expect(withTools).toBeGreaterThan(withoutTools);
});

test("byte measurement is UTF-8, not character count", () => {
  const bytes = measureContextBytes({ systemPrompt: "𝄞", messages: [] });
  expect(bytes).toBeGreaterThan(Buffer.byteLength('"', "utf8"));
  expect(bytes).toBe(
    Buffer.byteLength(JSON.stringify({ systemPrompt: "𝄞", messages: [] }), "utf8"),
  );
});
