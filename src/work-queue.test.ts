import { expect, test } from "vitest";
import { startWorkQueue } from "./work-queue.ts";

test("startWorkQueue calls start on the boss", async () => {
  const fake = fakeBoss();
  await startWorkQueue(fake);
  expect(fake.started).toBe(true);
});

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
