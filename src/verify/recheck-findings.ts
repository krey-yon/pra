export type OpenFinding = { id: string; fingerprint: string; stillPresent: boolean };

export function recheckOpenFindings(findings: readonly OpenFinding[]): {
  resolved: string[];
  remaining: string[];
} {
  const resolved: string[] = [];
  const remaining: string[] = [];
  for (const finding of findings) {
    if (finding.stillPresent) {
      remaining.push(finding.id);
    } else {
      resolved.push(finding.id);
    }
  }
  return { resolved, remaining };
}

export function resolveFixedQuietly(resolvedIds: readonly string[]): readonly string[] {
  return resolvedIds;
}

export function skipVerificationWhenEmpty(openCount: number): boolean {
  return openCount === 0;
}
