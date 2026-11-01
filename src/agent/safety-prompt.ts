export function toolSafetyPrompt(): string {
  return [
    "Read a file before you cite it.",
    "Do not run a command that writes outside the checkout.",
    "Do not print secrets.",
  ].join("\n");
}
