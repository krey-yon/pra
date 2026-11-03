export type FindingThread = { id: string; fingerprint: string };

export function linkOrPostFinding(
  open: readonly FindingThread[],
  fingerprint: string,
  nextId: string,
): { action: "link" | "post"; id: string } {
  const existing = open.find((thread) => thread.fingerprint === fingerprint);
  if (existing !== undefined) {
    return { action: "link", id: existing.id };
  }
  return { action: "post", id: nextId };
}
