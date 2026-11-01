export type Severity = "low" | "medium" | "high";
export type JudgedFinding = { body: string; severity: Severity };
export function judgeFinding(body: string, severity: Severity): JudgedFinding { return { body, severity }; }
