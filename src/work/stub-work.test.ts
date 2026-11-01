import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { createStubWork, runStubWork } from "./stub-work.ts";
import { type WorkItem } from "./work-item.ts";

test("kind triage with dedupeKey k returns payload stub true", () => {
  const item = createStubWork("triage", "k");
  expect(item.kind).toBe("triage");
  expect(item.payload).toEqual({ stub: "true" });
});

test("run stub work throws stub work", () => {
  const item = createStubWork("triage", "k");
  const error = errorFromRun(item);
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "stub_work",
    message: "stub work",
  });
});

function errorFromRun(item: WorkItem): unknown {
  try {
    runStubWork(item);
  } catch (error: unknown) {
    return error;
  }
}
