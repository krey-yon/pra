export type Verdict = { workItemId: string; conclusion: string };

let stored: Verdict | null = null;

export function keepFirstVerdict(next: Verdict): Verdict {
  if (stored === null) {
    stored = next;
    return stored;
  }
  return stored;
}

export function clearVerdict(): void {
  stored = null;
}
