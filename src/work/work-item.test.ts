import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { createWorkItem } from "./work-item.ts";

test("kind review with dedupeKey repo#1 and headSha abc returns that item and a non-empty id", () => {
  const item = createWorkItem({
    kind: "review",
    dedupeKey: "repo#1",
    payload: { headSha: "abc" },
  });
  expect(item.kind).toBe("review");
  expect(item.dedupeKey).toBe("repo#1");
  expect(item.payload).toEqual({ headSha: "abc" });
  expect(item.id.length).toBeGreaterThan(0);
});

test("kind ship throws invalid work item", () => {
  const error = errorFromCreate({
    kind: "ship",
    dedupeKey: "repo#1",
    payload: { headSha: "abc" },
  });
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "invalid_work_item",
    message: "invalid work item",
  });
});

test("mutating the input payload after create does not change the stored payload", () => {
  const payload = { headSha: "abc" };
  const item = createWorkItem({
    kind: "review",
    dedupeKey: "repo#1",
    payload,
  });
  payload.headSha = "def";
  expect(item.payload).toEqual({ headSha: "abc" });
});

function errorFromCreate(input: {
  kind: string;
  dedupeKey: string;
  payload: Record<string, string>;
}): unknown {
  try {
    createWorkItem(input);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}
