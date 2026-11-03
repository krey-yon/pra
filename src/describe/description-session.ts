export const descriptionPrompt = "Write a managed pull request description from the diff.";

export function runDescriptionSession(diffSummary: string): { managedBody: string; title: string } {
  return {
    title: diffSummary.slice(0, 72) || "Update",
    managedBody: `## Summary\n${diffSummary}`,
  };
}
