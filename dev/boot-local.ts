import { type ChildProcess, spawn } from "node:child_process";
import { fillMissingLocalAppKey } from "../src/config/local-app-key.ts";

fillMissingLocalAppKey(process.env);
const child = spawnLocalServer();
forwardStopSignals(child);
exitWithChildCode(child);

function spawnLocalServer(): ChildProcess {
  return spawn(process.execPath, ["src/app/index.ts"], {
    stdio: "inherit",
    env: process.env,
  });
}

function forwardStopSignals(child: ChildProcess): void {
  forwardSignal(child, "SIGINT");
  forwardSignal(child, "SIGTERM");
}

function forwardSignal(child: ChildProcess, signal: NodeJS.Signals): void {
  process.on(signal, () => {
    signalChild(child, signal);
  });
}

function signalChild(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.exitCode !== null) {
    return;
  }
  try {
    child.kill(signal);
  } catch {
    return;
  }
}

function exitWithChildCode(child: ChildProcess): void {
  child.on("exit", (code) => {
    process.exit(code ?? 1);
  });
}
