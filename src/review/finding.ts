export type ReviewFinding = { path: string; line: number; body: string; severity: "low" | "medium" | "high" };
export function defineFinding(input: ReviewFinding): ReviewFinding {
  if (input.path.length === 0 || input.line < 1 || input.body.trim().length === 0) throw new Error("invalid finding");
  return { ...input };
}
