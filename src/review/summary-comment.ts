export function claimSummaryComment(existingId: number | null, nextId: number): { id: number; created: boolean } {
  if (existingId !== null) return { id: existingId, created: false };
  return { id: nextId, created: true };
}
