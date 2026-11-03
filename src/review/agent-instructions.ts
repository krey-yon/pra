const trustedNames = new Set(["AGENTS.md", "CLAUDE.md", "AGENT.md"]);

export function loadTrustedAgentInstructions(
  files: readonly { path: string; body: string }[],
): string[] {
  return files.filter((file) => trustedNames.has(file.path)).map((file) => file.body);
}
