import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DEADLINE_EXCEEDED, createRunBudget, raceDeadline } from "./budget.ts";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(0));
});

afterEach(() => {
  vi.useRealTimers();
});

const clockNow = () => Date.now();

test("remaining time counts down to an absolute deadline", () => {
  const budget = createRunBudget({ deadlineMs: 1_000, now: clockNow });
  expect(budget.remainingMs()).toBe(1_000);
  expect(budget.expired()).toBe(false);
  vi.advanceTimersByTime(400);
  expect(budget.remainingMs()).toBe(600);
  vi.advanceTimersByTime(600);
  expect(budget.remainingMs()).toBe(0);
  expect(budget.expired()).toBe(true);
});

test("scoped signals use the smaller of local timeout and remaining time", () => {
  const budget = createRunBudget({ deadlineMs: 500, now: clockNow });
  const localWins = budget.scoped(100);
  const deadlineWins = budget.scoped(10_000);

  vi.advanceTimersByTime(100);
  expect(localWins.signal.aborted).toBe(true);
  expect(deadlineWins.signal.aborted).toBe(false);

  vi.advanceTimersByTime(400);
  expect(deadlineWins.signal.aborted).toBe(true);
  expect(deadlineWins.signal.reason).toMatchObject({ name: "TimeoutError" });

  localWins.dispose();
  deadlineWins.dispose();
});

test("parent cancellation propagates and dispose detaches the listener", () => {
  const budget = createRunBudget({ deadlineMs: 10_000, now: clockNow });
  const parent = new AbortController();
  const scope = budget.scoped(5_000, parent.signal);
  parent.abort(new Error("caller cancelled"));
  expect(scope.signal.aborted).toBe(true);
  scope.dispose();

  const second = budget.scoped(5_000, parent.signal);
  expect(second.signal.aborted).toBe(true);
  second.dispose();

  const third = budget.scoped(5_000);
  third.dispose();
  vi.advanceTimersByTime(6_000);
  expect(third.signal.aborted).toBe(false);
});

test("an already-expired budget aborts immediately", () => {
  const budget = createRunBudget({ deadlineMs: 0, now: clockNow });
  const scope = budget.scoped(5_000);
  expect(scope.signal.aborted).toBe(true);
  scope.dispose();
});

test("HTTP attempts are reserved synchronously and stop at the cap", () => {
  const budget = createRunBudget({ deadlineMs: 1_000, maxHttpAttempts: 2, now: clockNow });
  expect(budget.reserveHttpAttempt()).toBe(true);
  expect(budget.reserveHttpAttempt()).toBe(true);
  expect(budget.reserveHttpAttempt()).toBe(false);
  expect(budget.httpAttemptsUsed()).toBe(2);
});

test("dispose aborts every active scope", () => {
  const budget = createRunBudget({ deadlineMs: 10_000, now: clockNow });
  const first = budget.scoped(5_000);
  const second = budget.scoped(5_000);
  budget.dispose();
  expect(first.signal.aborted).toBe(true);
  expect(second.signal.aborted).toBe(true);
});

test("raceDeadline settles on the deadline and discards late success", async () => {
  const budget = createRunBudget({ deadlineMs: 50, now: clockNow });
  const scope = budget.scoped(50);
  let resolveTask: (value: string) => void = () => {};
  const task = new Promise<string>((resolve) => {
    resolveTask = resolve;
  });

  const raced = raceDeadline(task, scope.signal);
  await vi.advanceTimersByTimeAsync(50);
  await expect(raced).resolves.toBe(DEADLINE_EXCEEDED);

  // Late success is observed and has no effect on the settled result.
  resolveTask("late");
  await vi.advanceTimersByTimeAsync(0);
  scope.dispose();
});

test("raceDeadline forwards a task rejection only when it wins", async () => {
  const controller = new AbortController();
  const failing = raceDeadline(Promise.reject(new Error("gateway failed")), controller.signal);
  await expect(failing).rejects.toThrow("gateway failed");

  const scope = new AbortController();
  const late = raceDeadline(
    new Promise<string>((_resolve, reject) => {
      setTimeout(() => reject(new Error("late rejection")), 10);
    }),
    scope.signal,
  );
  scope.abort();
  await expect(late).resolves.toBe(DEADLINE_EXCEEDED);
  await vi.advanceTimersByTimeAsync(20);
});

test("runWithConcurrency keeps three slots, original order and stops dequeueing", async () => {
  const { runWithConcurrency } = await import("./budget.ts");
  let inFlight = 0;
  let peak = 0;
  const finished: number[] = [];
  const results = await runWithConcurrency(
    [10, 20, 30, 40, 50],
    3,
    async (item) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await Promise.resolve();
      inFlight--;
      finished.push(item);
      return item * 2;
    },
  );
  expect(peak).toBe(3);
  expect(results).toEqual([20, 40, 60, 80, 100]);

  let started = 0;
  const stopped = await runWithConcurrency(
    [1, 2, 3, 4, 5, 6],
    2,
    async (item) => {
      started++;
      return item;
    },
    () => started >= 2,
  );
  expect(started).toBe(2);
  expect(stopped.slice(0, 2)).toEqual([1, 2]);
  expect(stopped.slice(2)).toEqual([undefined, undefined, undefined, undefined]);
});
