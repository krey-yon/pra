export function sharedPromptPrefix(): string {
  return [
    "You review one pull request at a time.",
    "Ground every claim in a file you have read.",
    "Do not invent a line that is not in the diff.",
  ].join("\n");
}
