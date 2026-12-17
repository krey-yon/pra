/**
 * Sandbox seam for the deferred "verify a suggested fix by running tests" tier.
 *
 * The contract is intentionally small and the only shipped implementation is
 * deny-by-default: the POC never executes repository code. A later tier can add
 * a container-backed implementation without changing callers.
 */

export type SandboxCommand = {
  command: string;
  args?: string[];
  cwd: string;
  timeoutMs?: number;
  /** The POC contract only permits network-less execution. */
  network?: false;
  env?: Record<string, string>;
};

export type SandboxResult = {
  status: "completed" | "denied" | "unsupported";
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
};

export interface Sandbox {
  readonly kind: "deny-all" | "local-process" | "container";
  run(command: SandboxCommand): Promise<SandboxResult>;
  dispose(): Promise<void>;
}

/** Default implementation: every command is refused, nothing is executed. */
export function createDenyByDefaultSandbox(): Sandbox {
  return {
    kind: "deny-all",
    async run(command) {
      return {
        status: "denied",
        exitCode: null,
        stdout: "",
        stderr: `sandbox execution is disabled in this tier (requested: ${command.command})`,
        timedOut: false,
      };
    },
    async dispose() {
      // Nothing was started.
    },
  };
}
