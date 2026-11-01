export type MaintainerApproval = { pullNumber: number; login: string };
export function recordMaintainerApproval(pullNumber: number, login: string, state: string): MaintainerApproval | null {
  if (state !== "approved" || login.length === 0) return null;
  return { pullNumber, login };
}
