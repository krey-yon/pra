import { beforeEach, expect, test } from "vitest";
import { clearPublishIntents } from "../lease/publish-intent.ts";
import { runDescriptionExecutor } from "./description-executor.ts";

beforeEach(() => {
  clearPublishIntents();
});

test("adds the description executor", async () => {
  const result = await runDescriptionExecutor({
    mode: "auto",
    workItemId: "d1",
    existingBody: "Author keeps this",
    currentTitle: "old",
    titleRewrite: true,
    diffSummary: "adds describe",
    send: async () => "ok",
  });
  expect(result.status).toBe("published");
  expect(result.body).toContain("Author keeps this");
});

test("author text outside the managed block survives", async () => {
  const first = await runDescriptionExecutor({
    mode: "auto",
    workItemId: "d1",
    existingBody: "Author keeps this",
    currentTitle: "old",
    titleRewrite: false,
    diffSummary: "one",
    send: async () => "ok",
  });
  const second = await runDescriptionExecutor({
    mode: "auto",
    workItemId: "d2",
    existingBody: first.body,
    currentTitle: "old",
    titleRewrite: false,
    diffSummary: "two",
    send: async () => "ok",
  });
  expect(second.body).toContain("Author keeps this");
  expect(second.body).toContain("two");
});
