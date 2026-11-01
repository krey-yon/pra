import { createHash } from "node:crypto";

export type TurnTrace = {
  sessionId: string;
  promptSha256: string;
};

export function traceSessionTurn(sessionId: string, prompt: string): TurnTrace {
  return {
    sessionId,
    promptSha256: createHash("sha256").update(prompt).digest("hex"),
  };
}
