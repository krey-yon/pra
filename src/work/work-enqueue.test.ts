import { expect, test } from "vitest";
import { AppError } from "../errors/app-error.ts";
import { insertWorkAndEnqueue, type WorkUnit } from "./work-enqueue.ts";
import { createWorkItem } from "./work-item.ts";
import type { WorkItem } from "./work-item.ts";

test("both succeed calls insert and enqueue once and does not call rollback", async () => {
  const item = sampleItem();
  const calls = trackCalls();
  await insertWorkAndEnqueue(unitFrom(calls, item), item);
  expect(calls.insert).toBe(1);
  expect(calls.enqueue).toBe(1);
  expect(calls.rollback).toBe(0);
});

test("enqueue reject calls rollback once and rejects the original error", async () => {
  const item = sampleItem();
  const calls = trackCalls();
  const failure = new Error("enqueue failed");
  const unit = unitFrom(calls, item, {
    enqueue: () => Promise.reject(failure),
  });
  await expect(insertWorkAndEnqueue(unit, item)).rejects.toBe(failure);
  expect(calls.rollback).toBe(1);
  expect(calls.enqueue).toBe(1);
});

test("insert reject does not call enqueue or rollback", async () => {
  const item = sampleItem();
  const calls = trackCalls();
  const failure = new Error("insert failed");
  const unit = unitFrom(calls, item, {
    insert: () => Promise.reject(failure),
  });
  await expect(insertWorkAndEnqueue(unit, item)).rejects.toBe(failure);
  expect(calls.enqueue).toBe(0);
  expect(calls.rollback).toBe(0);
});

test("non-string payload rejects invalid work item and does not call insert enqueue or rollback", async () => {
  const item = createWorkItem({
    kind: "review",
    dedupeKey: "repo#1",
    payload: { headSha: "abc" },
  });
  const forged = { ...item, payload: { n: 1 } } as unknown as WorkItem;
  const calls = trackCalls();
  await expect(insertWorkAndEnqueue(unitFrom(calls, forged), forged)).rejects.toMatchObject({
    name: "AppError",
    code: "invalid_work_item",
    message: "invalid work item",
  });
  expect(calls.insert).toBe(0);
  expect(calls.enqueue).toBe(0);
  expect(calls.rollback).toBe(0);
  await expect(insertWorkAndEnqueue(unitFrom(calls, forged), forged)).rejects.toBeInstanceOf(
    AppError,
  );
});

type Calls = {
  insert: number;
  enqueue: number;
  rollback: number;
};

function sampleItem(): WorkItem {
  return createWorkItem({
    kind: "review",
    dedupeKey: "repo#1",
    payload: { headSha: "abc" },
  });
}

function trackCalls(): Calls {
  return { insert: 0, enqueue: 0, rollback: 0 };
}

function unitFrom(
  calls: Calls,
  item: WorkItem,
  overrides: Partial<{
    insert: (received: WorkItem) => Promise<void>;
    enqueue: (received: WorkItem) => Promise<void>;
  }> = {},
): WorkUnit {
  return {
    insert: async (received) => {
      calls.insert += 1;
      expect(received).toBe(item);
      if (overrides.insert !== undefined) {
        await overrides.insert(received);
      }
    },
    enqueue: async (received) => {
      calls.enqueue += 1;
      expect(received).toBe(item);
      if (overrides.enqueue !== undefined) {
        await overrides.enqueue(received);
      }
    },
    rollback: async () => {
      calls.rollback += 1;
    },
  };
}
