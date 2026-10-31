const workerHoldMs = 2 ** 30;

export function startWorkerProcess(): void {
  process.stdout.write("worker ready\n");
  stayAliveUntilStop();
}

function stayAliveUntilStop(): void {
  const hold = setInterval(keepWorkerScheduled, workerHoldMs);
  exitWorkerOn("SIGINT", hold);
  exitWorkerOn("SIGTERM", hold);
}

function keepWorkerScheduled(): void {
  return;
}

function exitWorkerOn(signal: NodeJS.Signals, hold: ReturnType<typeof setInterval>): void {
  process.once(signal, () => {
    clearInterval(hold);
    process.exit(0);
  });
}
