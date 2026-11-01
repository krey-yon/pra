import { AppError } from "../errors/app-error.ts";
import { createWorkItem, type WorkItem } from "./work-item.ts";

export type StubKind = "describe" | "ask" | "triage" | "verify";

export function createStubWork(kind: StubKind, dedupeKey: string): WorkItem {
  return createWorkItem({
    kind,
    dedupeKey,
    payload: { stub: "true" },
  });
}

export function runStubWork(_item: WorkItem): never {
  void _item;
  throw new AppError("stub_work", "stub work");
}
