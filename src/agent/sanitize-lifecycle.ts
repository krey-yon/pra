const secretPattern = /\b(?:ghp_|github_pat_|ghs_)[A-Za-z0-9_]+\b/g;

export function sanitizeLifecycleText(text: string): string {
  return text.replace(secretPattern, "redacted");
}
