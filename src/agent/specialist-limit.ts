import { AppError } from "../errors/app-error.ts";

const specialistExecuteLimit = 2;

export function admitSpecialistExecute(used: number): number {
  if (used >= specialistExecuteLimit) {
    throw new AppError("specialist_limit", "specialist limit");
  }
  return used + 1;
}
