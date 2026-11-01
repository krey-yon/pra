import type { SpecialistReport } from "./specialist-report.ts";
export function orchestrateReports(reports: readonly SpecialistReport[]): string[] {
  const seen = new Set<string>();
  const findings: string[] = [];
  for (const report of reports) {
    for (const finding of report.findings) {
      if (seen.has(finding)) continue;
      seen.add(finding);
      findings.push(finding);
    }
  }
  return findings;
}
