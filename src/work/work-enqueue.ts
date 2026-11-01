import { AppError } from "../errors/app-error.ts";
import type { WorkItem, WorkKind } from "./work-item.ts";

export type WorkUnit = {
  insert: (item: WorkItem) => Promise<void>;
  enqueue: (item: WorkItem) => Promise<void>;
  rollback: () => Promise<void>;
};

export async function insertWorkAndEnqueue(unit: WorkUnit, item: WorkItem): Promise<void> {
  validateWorkItem(item);
  await unit.insert(item);
  try {
    await unit.enqueue(item);
  } catch (error: unknown) {
    await unit.rollback();
    throw error;
  }
}

export function validateWorkItem(item: WorkItem): void {
  if (!isWorkKind(item.kind)) {
    throw new AppError("invalid_work_item", "invalid work item");
  }
  if (!isNonEmptyString(item.dedupeKey)) {
    throw new AppError("invalid_work_item", "invalid work item");
  }
  if (!isStringPayload(item.payload)) {
    throw new AppError("invalid_work_item", "invalid work item");
  }
}

function isWorkKind(value: unknown): value is WorkKind {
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

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isStringPayload(value: unknown): value is Record<string, string> {
  if (!isRecord(value)) {
    return false;
  }
  for (const entry of Object.values(value)) {
    if (typeof entry !== "string") {
      return false;
    }
  }
  return true;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
