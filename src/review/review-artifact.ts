import { AppError } from "../errors/app-error.ts";
export type ReviewArtifact = { path: string; body: string };
export function storeReviewArtifact(path: string, body: string): ReviewArtifact {
  if (path.length === 0 || body.trim().length === 0) throw new AppError("invalid_artifact", "invalid artifact");
  return { path, body };
}
