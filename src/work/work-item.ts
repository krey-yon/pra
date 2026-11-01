import { randomUUID } from "node:crypto";
import { AppError } from "../errors/app-error.ts";

export type WorkKind = "review" | "describe" | "ask" | "triage" | "verify";

export type WorkItem = {
  id: string;
  kind: WorkKind;
  dedupeKey: string;
  payload: Record<string, string>;
};

export function createWorkItem(input: {
  kind: string;
  dedupeKey: string;
  payload: Record<string, string>;
}): WorkItem {
  if (!isWorkKind(input.kind) || input.dedupeKey.length === 0) {
    throw new AppError("invalid_work_item", "invalid work item");
  }
  return {
    id: randomUUID(),
    kind: input.kind,
    dedupeKey: input.dedupeKey,
    payload: copyPayload(input.payload),
  };
}

function isWorkKind(value: string): value is WorkKind {
  if (value === "review") {
    return true;
  }
  if (value === "describe") {
    return true;
  }
  if (value === "ask") {
    return true;
  }
  if (value === "triage") {
    return true;
  }
  if (value === "verify") {
    return true;
  }
  return false;
}

function copyPayload(payload: Record<string, string>): Record<string, string> {
  const copy: Record<string, string> = {};
  for (const key of Object.keys(payload)) {
    const value = payload[key];
    if (typeof value !== "string") {
      throw new AppError("invalid_work_item", "invalid work item");
    }
    copy[key] = value;
  }
  return copy;
}
