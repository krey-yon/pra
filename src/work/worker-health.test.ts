import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { workerHealth } from "./worker-health.ts";

test("started with 2 queued and 1 running is ok", () => {
  expect(workerHealth({ queueStarted: true, queued: 2, running: 1 })).toEqual({
    status: "ok",
    queued: 2,
    running: 1,
  });
});

test("not started is down with those counts", () => {
  expect(workerHealth({ queueStarted: false, queued: 2, running: 1 })).toEqual({
    status: "down",
    queued: 2,
    running: 1,
  });
});

test("queued -1 throws invalid health", () => {
  const error = errorFromHealth({ queueStarted: true, queued: -1, running: 1 });
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({
    name: "AppError",
    code: "invalid_health",
    message: "invalid health",
  });
});

function errorFromHealth(input: {
  queueStarted: boolean;
  queued: number;
  running: number;
}): unknown {
  try {
    workerHealth(input);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}
