export type FindingRecord = { id: string; path: string; line: number };
export function addFindingHistory(history: readonly FindingRecord[], finding: FindingRecord): FindingRecord[] { return [...history, finding]; }
