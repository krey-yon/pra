export type CheckFact = {
  name: string;
  conclusion: "success" | "failure" | "neutral" | "pending";
  isAppOwnCheck: boolean;
};

export type HeadCiState = {
  headSha: string;
  checks: readonly CheckFact[];
};

export function storeHeadCiState(headSha: string, checks: readonly CheckFact[]): HeadCiState {
  return { headSha, checks: [...checks] };
}

export function projectCiCell(state: HeadCiState): {
  failures: string[];
  pending: string[];
  ok: string[];
} {
  const failures: string[] = [];
  const pending: string[] = [];
  const ok: string[] = [];
  for (const check of state.checks) {
    if (check.isAppOwnCheck) {
      continue;
    }
    if (check.conclusion === "failure") {
      failures.push(check.name);
    } else if (check.conclusion === "pending") {
      pending.push(check.name);
    } else if (check.conclusion === "success") {
      ok.push(check.name);
    }
  }
  return { failures, pending, ok };
}

export function renderCiWithoutModel(state: HeadCiState): string {
  const cell = projectCiCell(state);
  if (cell.failures.length > 0) {
    return `CI failing: ${cell.failures.join(", ")}`;
  }
  if (cell.pending.length > 0) {
    return `CI pending: ${cell.pending.join(", ")}`;
  }
  return "CI passing";
}
