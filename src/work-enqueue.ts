import type { WorkItem } from "./work-item.ts";

export type WorkUnit = {
  insert: (item: WorkItem) => Promise<void>;
  enqueue: (item: WorkItem) => Promise<void>;
  rollback: () => Promise<void>;
};

export async function insertWorkAndEnqueue(unit: WorkUnit, item: WorkItem): Promise<void> {
  await unit.insert(item);
  try {
    await unit.enqueue(item);
  } catch (error: unknown) {
    await unit.rollback();
    throw error;
  }
}
