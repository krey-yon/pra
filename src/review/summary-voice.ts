export function voiceSummary(body: string): string {
  const trimmed = body.trim();
  if (trimmed.length === 0) {
    return "No findings.";
  }
  return trimmed.endsWith(".") ? trimmed : `${trimmed}.`;
}
