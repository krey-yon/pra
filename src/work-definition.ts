import type { WorkKind } from "./work-item.ts";

export type WorkDefinition = { queue: string };

export const workDefinitions: Record<WorkKind, WorkDefinition> = {
  review: { queue: "pra.review" },
  describe: { queue: "pra.describe" },
  ask: { queue: "pra.ask" },
  triage: { queue: "pra.triage" },
  verify: { queue: "pra.verify" },
};
