export type EvidenceEntry = { path: string; note: string };
export function createEvidenceLedger(): { add: (entry: EvidenceEntry) => void; entries: () => readonly EvidenceEntry[] } {
  const entries: EvidenceEntry[] = [];
  return { add: (entry) => { entries.push(entry); }, entries: () => entries };
}
