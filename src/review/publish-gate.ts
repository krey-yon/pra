import { AppError } from "../errors/app-error.ts";
import type { EvidenceEntry } from "./evidence-ledger.ts";
export function requireLedgerEvidence(entries: readonly EvidenceEntry[], path: string): void {
  if (!entries.some((entry) => entry.path === path)) throw new AppError("missing_evidence", "missing evidence");
}
