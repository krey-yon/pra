export type SpecialistName = "correctness" | "security" | "quality" | "tests";
export type SpecialistReport = { specialist: SpecialistName; findings: string[] };
export function runSpecialist(specialist: SpecialistName, findings: readonly string[]): SpecialistReport {
  return { specialist, findings: [...findings] };
}
