import { createEvidenceLedger, type EvidenceEntry } from "./evidence-ledger.ts";
import type { SpecialistName } from "./specialist-report.ts";
export function privateLedger(specialist: SpecialistName): { specialist: SpecialistName; add: (entry: EvidenceEntry) => void; entries: () => readonly EvidenceEntry[] } {
  const ledger = createEvidenceLedger();
  return { specialist, add: ledger.add, entries: ledger.entries };
}
