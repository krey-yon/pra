import { TOOL_LIMITS } from "./limits.ts";

export type MonotonicClock = () => number;

export type ScopedSignal = {
  signal: AbortSignal;
  dispose(): void;
};

/**
 * One run-scoped budget: an absolute monotonic deadline, scoped timers that
 * combine caller cancellation with the remaining deadline, and the shared
 * outbound HTTP attempt counter. Create once per run and pass explicitly; no
 * module-global mutable state.
 */
export type RunBudget = {
  readonly startedAt: number;
  readonly deadlineAt: number;
  remainingMs(): number;
  expired(): boolean;
  /** Signal bounded by min(localTimeoutMs, remaining time), linked to parent. */
  scoped(localTimeoutMs: number, parent?: AbortSignal): ScopedSignal;
  /** Reserves one outbound HTTP attempt synchronously; false when depleted. */
  reserveHttpAttempt(): boolean;
  httpAttemptsUsed(): number;
  dispose(): void;
};

const defaultClock: MonotonicClock = () =>
  typeof performance !== "undefined" ? performance.now() : Date.now();

export function createRunBudget(options: {
  deadlineMs: number;
  maxHttpAttempts?: number;
  now?: MonotonicClock;
}): RunBudget {
  const now = options.now ?? defaultClock;
  const startedAt = now();
  const deadlineAt = startedAt + Math.max(0, options.deadlineMs);
  const maxAttempts = options.maxHttpAttempts ?? TOOL_LIMITS.maxHttpAttemptsPerRun;
  let attempts = 0;
  let disposed = false;
  const activeScopes = new Set<{ abort(): void; dispose(): void }>();

  const remainingMs = (): number => Math.max(0, deadlineAt - now());

  function scoped(localTimeoutMs: number, parent?: AbortSignal): ScopedSignal {
    const controller = new AbortController();
    const timeoutMs = Math.max(0, Math.min(localTimeoutMs, remainingMs()));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onParentAbort = () => controller.abort(parent?.reason);
    let released = false;
    const dispose = () => {
      if (released) return;
      released = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      parent?.removeEventListener("abort", onParentAbort);
      activeScopes.delete(scope);
    };
    const scope = {
      abort: () => controller.abort(new DOMException("Budget disposed", "AbortError")),
      dispose,
    };

    if (parent?.aborted) {
      controller.abort(parent.reason);
      return { signal: controller.signal, dispose };
    }
    if (disposed || timeoutMs === 0) {
      controller.abort(new DOMException("Deadline exceeded", "TimeoutError"));
      return { signal: controller.signal, dispose };
    }

    parent?.addEventListener("abort", onParentAbort, { once: true });
    timer = setTimeout(
      () => controller.abort(new DOMException("Deadline exceeded", "TimeoutError")),
      timeoutMs,
    );
    activeScopes.add(scope);
    return { signal: controller.signal, dispose };
  }

  return {
    startedAt,
    deadlineAt,
    remainingMs,
    expired: () => remainingMs() <= 0,
    scoped,
    reserveHttpAttempt: () => {
      if (attempts >= maxAttempts) return false;
      attempts++;
      return true;
    },
    httpAttemptsUsed: () => attempts,
    dispose: () => {
      disposed = true;
      for (const scope of Array.from(activeScopes)) {
        scope.abort();
        scope.dispose();
      }
    },
  };
}

const DEADLINE_EXCEEDED = Symbol("deadline-exceeded");

/**
 * Settles with the task result or the deadline marker, whichever comes first.
 * The task keeps running if the deadline wins; its late success or rejection is
 * observed and discarded so it can never become evidence.
 */
export function raceDeadline<T>(
  task: Promise<T>,
  signal: AbortSignal,
): Promise<T | typeof DEADLINE_EXCEEDED> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      resolve(DEADLINE_EXCEEDED);
    };
    if (signal.aborted) {
      onAbort();
      task.catch(() => {});
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    task.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        if (settled) return;
        settled = true;
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        if (settled) return;
        settled = true;
        reject(error);
      },
    );
  });
}

export { DEADLINE_EXCEEDED };

/**
 * Runs `worker` over `items` with at most `limit` in flight, preserving the
 * original item order in the result. No new item is started once `shouldStop`
 * returns true; items already running are awaited and still counted.
 */
export async function runWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
  shouldStop: () => boolean = () => false,
): Promise<Array<R | undefined>> {
  const results: Array<R | undefined> = items.map(() => undefined);
  const slots = Math.max(1, Math.min(limit, items.length || 1));
  let next = 0;

  async function lane(): Promise<void> {
    while (true) {
      if (shouldStop()) return;
      const index = next++;
      if (index >= items.length) return;
      results[index] = await worker(items[index]!, index);
    }
  }

  await Promise.all(Array.from({ length: slots }, () => lane()));
  return results;
}
