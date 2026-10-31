import { expect, test } from "vitest";
import { drainWorkQueue, startWorkQueue } from "./work-queue.ts";

test("startWorkQueue calls start on the boss", async () => {
  const fake = fakeBoss();
  await startWorkQueue(fake);
  expect(fake.started).toBe(true);
});

test("drainWorkQueue calls stop on the boss", async () => {
  const fake = fakeStopBoss();
  await drainWorkQueue(fake);
  expect(fake.stopped).toBe(true);
});

function fakeStopBoss(): { stop: () => Promise<void>; stopped: boolean } {
  const boss = {
    stopped: false,
    stop: (): Promise<void> => {
      boss.stopped = true;
      return Promise.resolve();
    },
  };
  return boss;
}

function fakeBoss(): { start: () => Promise<void>; started: boolean } {
  const boss = {
    started: false,
    start: (): Promise<void> => {
      boss.started = true;
      return Promise.resolve();
    },
  };
  return boss;
}
