import { Agent, type StreamFn } from "@earendil-works/pi-agent-core";
import type { Model } from "@earendil-works/pi-ai";
import { AppError } from "../errors/app-error.ts";

export function openPiSession(sessionId: string, model: Model<string>, streamFn: StreamFn): Agent {
  if (sessionId.length === 0) {
    throw new AppError("invalid_session", "invalid session");
  }
  return new Agent({
    sessionId,
    streamFn,
    initialState: { model },
    identity: { attribution: null, userAgent: { custom: "pra" } },
  });
}
