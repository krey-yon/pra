import { AppError } from "../errors/app-error.ts";
import type { WorkKind } from "../work/work-item.ts";

export function slashRunKey(input: {
  repository: string;
  pullNumber: number;
  command: WorkKind;
}): string {
  return `${input.repository}#${input.pullNumber}#${input.command}`;
}

export function createSlashRunGate(): {
  admit: (key: string) => boolean;
  finish: (key: string) => void;
} {
  const active = new Set<string>();
  return {
    admit(key: string): boolean {
      if (key.length === 0) {
        throw new AppError("invalid_slash_run", "invalid slash run");
      }
      if (active.has(key)) {
        return false;
      }
      active.add(key);
      return true;
    },
    finish(key: string): void {
      active.delete(key);
    },
  };
}
